// Tasks: one-off work in the workspace's connected apps, now or at a set time. Reading runs at once; anything that
// changes something in an app waits in Needs you until the person approves. Every run leaves a receipt in Activity.
import { Hono } from "hono"
import { actionInputSchema, type AppAction } from "viasocket-apps"
import { db } from "@/server/db"
import { person, ws } from "@/server/workspace"
import { tool } from "@/server/tools"
import { viasocket, workspace, workspaceId } from "@/server/viasocket"
import { versionsWith } from "@/server/catalog"
import { allLive, allPrompts, allTools, liveBlock } from "@/server/registry"
import type { AiTool } from "viasocket-apps"
import type { Feature, NeedAnswer, Requester } from "@/server/feature"
import { PUBLIC_URL } from "@/server/env"
import { askAI, blocked, type AiDeps } from "@/server/ai"
import { RUN_HEADER } from "@/server/runs"
import * as Connections from "@/features/connections/server"
import { accessFor, accountNamed, accountsFor, connected, linkFor, scriptFor } from "@/features/connections/server"
import { historyOf, receipt } from "@/features/activity/server"
import { closeNeed, openNeed, reopenNeed } from "@/features/needs/server"
import { notify } from "@/features/push/server"
import { chiefPrompt, MODEL, SERVICE } from "@/features/chief/prompt"
import { toolboxFor } from "@/features/chief/server/toolbox" // Captain's toolbox: viaSocket takes 20 tools a call (Captain step 4)
import { emptyNote, isEmpty, listsThings, pageOf, withDefaults } from "./large"
import { clearerDescription, tipsFor } from "./tips"
import { HOLD_SECONDS } from "./hold"
import { agentWritesAlone, approveLabel, BULK_MAX, bulkOf, forwardsOutside, isForward, unattendedWhy, asksFirst, changeOf, linkIn, forAi, messageOf, plainText, timeIn, TZ, whyAsks, onlyTo, recipientsOf } from "./rules"
import { CHIEF } from "@/lib/product"

const BY = `${CHIEF}`
/**
 * Who is asking and what they may use: Chief (every connected app), or an agent (`owner`, the Agents feature's id)
 * scoped to its own apps. The scope lives on our server, set when the Agents feature builds the agent's tools.
 */
type Ctx = { by: Requester; owner: string | null; apps: string[] | null; /** D300: what the person asked this AI agent to get their OK before, though D268 lets it act alone ("sends" to them, "changes" in their own apps) */ askBefore?: string[] }
const CHIEF_CTX: Ctx = { by: { name: BY, kind: "chief" }, owner: null, apps: null }
// shortcut: scopes live in memory, set by actionTools() each time an agent's call is built (always before its tools run); a store if agents ever run from elsewhere.
const scopes = new Map<string, Ctx>()
// A8: per run (the run header `agent-run-<id>`), whether the person started it, and how many changes of each action it made so far.
// A scope is per agent, so a Run now beside a schedule wake must not change what the wake's run is (in memory: a restart ends the run).
const runs = new Map<string, { unattended: boolean; counts: Map<string, number>; at: number }>() // keyed `${workspace}:${run}`: run ids repeat across workspaces (readerKey)
const RUNS_KEEP_MS = 24 * 3_600_000
const outOfScope = (ctx: Ctx, app: string) => (ctx.apps && !ctx.apps.includes(app) ? { error: `${ctx.by.name} may not use ${app}. It can use: ${ctx.apps.join(", ") || "no apps"}.` } : null)
/** The app's script_id; when we know none, Connections syncs from viaSocket once first (a fresh database knows nothing yet). */
// Settings (autonomy D170, credits D198), found by path: without it every change asks and nothing is charged.
type SettingsMod = {
  actKindOf?: (key: string, o?: { toSelf?: boolean }) => string
  actsAlone?: (owner: string, kind: string) => boolean
  charge?: (c: { by: Requester; what: string; action: "read" | "change"; app?: string }) => number
  workspaceTz?: () => string
}
let settings: Promise<SettingsMod | null> | undefined, loaded: SettingsMod | null = null
const settingsOf = () => (settings ??= (async () => { try { const path = "../settings/server"; return (loaded = (await import(/* @vite-ignore */ path)) as SettingsMod) } catch { return null } })())
void settingsOf() // loaded once at start, so the zone is there for the timer and Chief's prompt
/** For tests: a stand-in for Settings, or null for none. */
export const settingsForTest = (m: SettingsMod | null) => { settings = Promise.resolve(m); loaded = m }
/** The workspace's time zone: Settings' (read each time, so a change applies at once), else the fallback. */
export const zone = () => { try { return loaded?.workspaceTz?.() || TZ } catch { return TZ } }

/** The person's own accounts, lowercased: Connections' ownAccounts() (every working connection's account), else read from its labels. */
async function ownAccounts(): Promise<Set<string>> {
  const lent = (Connections as { ownAccounts?: () => string[] }).ownAccounts
  if (lent) { try { return new Set(lent().map(a => a.toLowerCase())) } catch { /* fall back */ } }
  return new Set((await connected().catch(() => [])).flatMap(c => c.label.toLowerCase().match(/[^\s,;<>"·]+@[^\s,;<>"·]+/g) ?? []))
}
/** Whether every recipient an action's inputs reach is one of the person's own connected accounts (P87: every field that
 *  reaches someone, at any depth, never a separate `to` the model wrote). A plain string is read as the inputs' `to`.
 *  Unsure counts as not, so it asks. */
async function toSelf(input: Record<string, unknown> | string | null, from?: { app: string; owner?: string | null; link?: number | null }): Promise<boolean> {
  const recipients = recipientsOf(typeof input === "string" ? { to: input } : input ?? {})
  if (!recipients.length) return false
  // "you" is the account the send goes from, never any account someone connected here (review, 23 Nov, P87: a second
  // account added in the workspace may be a colleague's); without the sender, every connected account, as before
  const own = from && typeof Connections.accountAddresses === "function" ? new Set(Connections.accountAddresses(from.app, from.owner ?? undefined, from.link)) : await ownAccounts()
  return onlyTo(recipients, own)
}

/** Whether the person's setting lets this owner (Chief: null) make this change alone. No Settings, no rule: false. */
export async function doesAlone(owner: string | null, key: string, to: Record<string, unknown> | string | null, from?: { app: string; link?: number | null }): Promise<boolean> {
  const st = await settingsOf()
  if (!st?.actKindOf || !st.actsAlone) return false
  try { return st.actsAlone(owner ?? "chief", st.actKindOf(key, { toSelf: await toSelf(to, from ? { ...from, owner } : undefined) })) } catch { return false }
}
/** Captain's and Care's write access (D226: "they only do what is required anyhow"): a change they make in a
 *  connected app runs without a Needs you item, logged in Activity with what and why. Still asked: money and access (P17),
 *  anything sent to people outside the workspace (D228: "Yes, outside sends ask"; a send to the person's own account
 *  is not outside), and anything Settings cannot place ("unsure"). Without Settings nothing can be placed, so everything asks. */
export const CREW_ASKS = new Set(["money", "access", "outside", "unsure"])
export const writesAlone = (by: Requester, key: string, toSelf = false) => {
  if (by.kind !== "chief" && by.kind !== "care") return false
  if (!loaded?.actKindOf) return false
  try { return !CREW_ASKS.has(loaded.actKindOf(key, { toSelf })) } catch { return false }
}
/** Whether an action asks first (D188, P17): Settings' actKindOf when it is there (anything but "read", "unsure" too,
 *  asks), else Tasks' own asksFirst, which is as strict. A Settings error asks. */
export const asks = (key: string) => {
  if (!loaded?.actKindOf) return asksFirst(key)
  try { return loaded.actKindOf(key) !== "read" } catch { return true }
}
/** Credits: an action that ran is charged once, as a read or a change, to its requester. No Settings: nothing. */
async function chargeRun(r: Pick<Row, "action" | "action_name" | "by_json"> & Partial<Pick<Row, "app_name">>) {
  const st = await settingsOf()
  if (!st?.charge || !r.action) return
  const read = !asks(r.action)
  try { st.charge({ by: (JSON.parse(r.by_json || "null") as Requester | null) ?? CHIEF_CTX.by, what: r.action_name ?? r.action, action: read ? "read" : "change", ...(r.app_name ? { app: r.app_name } : {}) }) }
  catch (err) { console.error("[tasks] charge failed", (err as Error).message) }
}
/** For tests. */
export const chargeRunForTest = chargeRun

/** The script_id this caller may use for the app: Chief (no owner) only whole-workspace connections, an agent also those limited to it. */
export const scriptOf = async (app: string, owner?: string | null, link?: number | null) => scriptFor(app, owner ?? undefined, link) ?? (await connected(), scriptFor(app, owner ?? undefined, link))
/** needs: waits for the person · held: approved, a few seconds to undo · scheduled · running · done · failed · declined · cancelled */
type Status = "needs" | "held" | "scheduled" | "running" | "done" | "failed" | "declined" | "cancelled"
/** Seconds between Approve and the run, to undo (Gmail's Undo Send; no app can unsend). */
const HOLD_MS = HOLD_SECONDS * 1000
type Row = {
  id: number; kind: "action" | "ask"; title: string; app: string | null; app_name: string | null; action: string | null; version: string | null
  input: string | null; labels: string | null; ask: string | null; to_whom: string | null; status: Status; run_at: string | null; by: string
  result: string | null; link: string | null; created_at: string; settled_at: string | null; done_at: string | null
  asks: number; app_icon: string | null; action_name: string | null; chat: string | null; need_id: string | null; purpose: string | null
  owner: string | null; by_json: string | null; alone: number; account_link?: number | null
}
const now = () => new Date().toISOString()
const get = (id: number) => db.prepare("SELECT * FROM tasks_task WHERE id = ?").get(id) as Row | undefined
/** Moves a task on only from the state it is in, so two taps or two timers never run it twice. */
const move = (id: number, from: Status, to: Status, extra = "") => db.prepare(`UPDATE tasks_task SET status = ?${extra} WHERE id = ? AND status = ?`).run(to, id, from).changes === 1

/** What screens see. The action's key and the input stay readable (they are the person's own words), never a script_id. */
/** The account a task runs on, when its app has more than one here or one was named (review, 23 Nov: Captain's
 *  `account` can be steered by text, so the card says which account it goes from before the person approves). */
const fromOf = (r: Row): string | null => {
  if (!r.app || r.kind !== "action") return null
  try {
    const list = accountsFor(r.app, r.owner ?? undefined)
    if (list.length < 2) return null
    return (r.account_link != null ? list.find(a => a.id === r.account_link) : list.find(a => a.used))?.name ?? null
  } catch { return null }
}
const view = (r: Row) => ({
  id: r.id, kind: r.kind, title: r.title, app: r.app_name, icon: r.app_icon, action: r.action_name, status: r.status, runAt: r.run_at, by: r.by, to: r.to_whom,
  fields: r.input ? fieldsOf(r) : [], message: r.input && r.action ? messageOf(r.action, fieldsOf(r), r.to_whom) : null, extra: r.input ? extraOf(r) : [], ask: r.ask, result: r.kind === "ask" ? r.result : r.status === "failed" ? r.result : null,
  why: r.asks && r.action ? whyAsks(r.action, r.app_name || "app") : null, approve: r.action ? approveLabel(r.action) : "Approve",
  from: fromOf(r),
  link: r.link, chat: r.chat, needId: r.need_id, requester: (JSON.parse(r.by_json || "null") as Requester | null) ?? CHIEF_CTX.by, purpose: r.purpose, change: r.action ? changeOf(r.action) : "ask", createdAt: r.created_at, settledAt: r.settled_at, doneAt: r.done_at,
})
// ---------- the board, one column a page (the phone app; the website still reads GET / whole) ----------

/** On the Tasks list: everything but reads run at once. */
const LISTED = "NOT (asks = 0 AND run_at IS NULL)"
/** The board's columns, as the screens draw them (`COLS` in client.tsx): a failure stays in Didn't work for 7 days, then
 *  moves to Done. Each takes the "7 days ago" time as its one argument (`?`), used or not, so the args line up. */
const COLS = {
  next: "(status IN ('running', 'scheduled', 'held') AND ? IS NOT NULL)",
  failed: "(status = 'failed' AND COALESCE(done_at, created_at) >= ?)",
  done: "(status IN ('done', 'declined', 'cancelled') OR (status = 'failed' AND COALESCE(done_at, created_at) < ?))",
} as const
type Col = keyof typeof COLS
const isCol = (c: string): c is Col => c in COLS
/** The words a search looks in: the same fields the screen searched before (title, what for, who, app, action, ask). */
const SEARCH = "(title LIKE ? ESCAPE '\\' OR purpose LIKE ? ESCAPE '\\' OR to_whom LIKE ? ESCAPE '\\' OR app_name LIKE ? ESCAPE '\\' OR action_name LIKE ? ESCAPE '\\' OR ask LIKE ? ESCAPE '\\')"

/** One page of one column, newest first (Up next: running, then the soonest, all at once: it is short), with every
 *  column's count for the same search and how many tasks there are at all (for "No tasks yet"). */
export function boardPage(col: Col, q: string, before: number | null, limit: number) {
  const n = Math.min(100, Math.max(1, Math.floor(limit))), week = new Date(Date.now() - 7 * 864e5).toISOString()
  const like = `%${q.trim().toLowerCase().replace(/[\\%_]/g, m => `\\${m}`)}%`
  const find = q.trim() ? { sql: ` AND ${SEARCH}`, args: Array(6).fill(like) as string[] } : { sql: "", args: [] as string[] }
  const where = (k: Col) => `${LISTED} AND ${COLS[k]}${find.sql}`
  const counts = Object.fromEntries((Object.keys(COLS) as Col[]).map(k => [k, (db.prepare(`SELECT COUNT(*) n FROM tasks_task WHERE ${where(k)}`).get(week, ...find.args) as { n: number }).n])) as Record<Col, number>
  const total = (db.prepare(`SELECT COUNT(*) n FROM tasks_task WHERE ${LISTED}`).get() as { n: number }).n
  if (col === "next") {
    const rows = db.prepare(`SELECT * FROM tasks_task WHERE ${where("next")} ORDER BY CASE status WHEN 'running' THEN 0 ELSE 1 END, run_at LIMIT 200`).all(week, ...find.args) as Row[]
    return { rows: rows.map(view), next: null, counts, total }
  }
  const rows = db.prepare(`SELECT * FROM tasks_task WHERE ${where(col)}${before ? " AND id < ?" : ""} ORDER BY id DESC LIMIT ?`).all(week, ...find.args, ...(before ? [before] : []), n) as Row[]
  return { rows: rows.map(view), next: rows.length === n ? rows[n - 1].id : null, counts, total }
}

/** The input as labelled fields the person reads and may change: text values only; the rest stays as Chief set it. */
function fieldsOf(r: Row) {
  const input = JSON.parse(r.input!) as Record<string, unknown>, labels = JSON.parse(r.labels || "{}") as Record<string, string>
  return Object.entries(input).filter(([, v]) => typeof v === "string" || typeof v === "number").map(([key, v]) => ({ key, label: labels[key] || key, value: String(v) }))
}

/** Values that are not plain text (rows written to a sheet, a list of items), cut short, so a Done card says what was written. */
function extraOf(r: Row) {
  const input = JSON.parse(r.input!) as Record<string, unknown>, labels = JSON.parse(r.labels || "{}") as Record<string, string>
  const flat = (v: unknown): string => Array.isArray(v) ? v.map(flat).join(Array.isArray(v[0]) ? "\n" : ", ") : v && typeof v === "object" ? Object.values(v).map(flat).join(", ") : String(v ?? "")
  return Object.entries(input).filter(([, v]) => v && typeof v === "object").map(([key, v]) => {
    const t = flat(v).trim()
    return { label: labels[key] || key, value: t.length > 240 ? `${t.slice(0, 240)}…` : t }
  }).filter(f => f.value)
}

// ---------- what an app can do, from viaSocket (keys and fields are never typed by hand) ----------

const cache = new Map<string, { at: number; v: unknown }>()
async function cached<T>(k: string, f: () => Promise<T>): Promise<T> {
  k = `${workspaceId()}:${k}` // per workspace (auth): each has its own viaSocket user
  const hit = cache.get(k)
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.v as T
  const v = await f()
  cache.set(k, { at: Date.now(), v })
  return v
}
const actionsOf = (app: string) => cached(`a:${app}`, () => workspace().listActions(app, { type: "action" }))
const catalogOf = (serviceId: string) => cached(`c:${serviceId}`, () => viasocket().catalog.versions(serviceId))

// For tests: stand-ins for viaSocket's catalog and its runAction (nothing leaves the machine).
type Found = { a: AppAction; name: string; icon: string | null; serviceId: string }
let stub: { find: (app: string, key: string) => Found | string; inputs?: (key: string) => Awaited<ReturnType<typeof inputsOf>>; run?: (sid: string, key: string, input: unknown) => Promise<unknown> } | null = null
export const catalogForTest = (s: typeof stub) => { stub = s }
async function findAction(app: string, key: string): Promise<Found | string> {
  if (stub) return stub.find(app, key)
  const list = await actionsOf(app).catch(() => null)
  if (!list) return `There is no app "${app}". Use the app's slug, as list_connections gives it.`
  const a = list.actions.find(x => x.key === key && x.type === "action")
  if (!a?.version) return `${app} has no action "${key}". Call app_actions first and use a key it lists, exactly.`
  const cat = await catalogOf(list.serviceId)
  return { a, name: cat?.service.name || app, icon: cat?.service.icon_url ?? null, serviceId: list.serviceId }
}

/** The action's fields as JSON Schema, plus each field's label for the Needs you card. */
async function inputsOf(serviceId: string, key: string, app = ""): Promise<{ schema: { properties?: Record<string, unknown>; required?: string[] }; labels: Record<string, string> } | null> {
  if (stub?.inputs) return stub.inputs(key)
  // read again past viaSocket's shared copy when it lacks this action (P155: Add Chart was listed days before it was here)
  const cat = await cached(`c:${serviceId}:${key}`, () => versionsWith(serviceId, key, "action"))
  const raw = cat?.actions.find(x => x.key === key)?.input_schema as { inputFields?: { key: string; label?: string; type?: string; required?: boolean }[] } | undefined
  if (!raw) return null
  const schema = actionInputSchema(raw) as { properties?: Record<string, unknown>; required?: string[] }
  schema.properties ??= {}
  // VIASOCKET-PENDING: actionInputSchema leaves out fields of type "html" (Gmail Send_Email's required messageBody, 11 Nov 2026); added back as text.
  for (const f of raw.inputFields ?? []) {
    if (f.type === "help" || schema.properties[f.key]) continue
    schema.properties[f.key] = { type: "string", description: `${f.label ?? f.key}${f.type === "html" ? " (HTML allowed)" : ""}` }
    if (f.required) (schema.required ??= []).includes(f.key) || schema.required.push(f.key)
  }
  // a description that says an id is needed when names work too (Gmail's labels) makes the model give up on UNREAD (P36). Done before the next step: a group holding such a field was dropped whole, so Gmail's label filter (searchFields) and Modify_Email_Labels (config) were never shown
  const clear = (o: unknown): void => {
    if (!o || typeof o !== "object") return
    for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
      if (k === "description" && typeof v === "string") (o as Record<string, unknown>)[k] = clearerDescription(v, app)
      else clear(v)
    }
  }
  clear(schema)
  // shortcut: fields whose values come from the person's account (labels, channels) are left out until Connections lends the auth_id that listOptions needs.
  for (const [k, v] of Object.entries(schema.properties)) if (/An id from the user's account/.test(JSON.stringify(v)) && !schema.required?.includes(k)) delete schema.properties[k]
  const labels = Object.fromEntries((raw.inputFields ?? []).map(f => [f.key, f.label ?? f.key]))
  return { schema, labels }
}

// ---------- running ----------

/** Runs one action task now: the app's answer, a receipt, the task closed. Never throws. */
/** A read's whole answer, kept a few minutes, so asking for its page 2, 3… shows that page instead of running the read again
 *  (live, 20 Nov: an AI agent paged a 200-email search 9 times, each page re-running the 30 s read). */
const READS = new Map<string, { at: number; result: unknown; link?: string }>()
export const READ_KEEP_MS = 10 * 60_000
export const readKey = (script: string, action: string, input: string | null) => `${script}|${action}|${input ?? ""}`
export const READ_KEEP_MAX = 300
export function keepRead(key: string, result: unknown, link: string | undefined, at = Date.now()) {
  READS.delete(key) // set again below, so the newest is last
  for (const [k, v] of READS) if (at - v.at > READ_KEEP_MS) READS.delete(k)
  READS.set(key, { at, result, link })
  for (const k of READS.keys()) { if (READS.size <= READ_KEEP_MAX) break; READS.delete(k) } // the oldest first
}
export const keptReads = () => READS.size
/** Each agent's last read, whole, for run_code (D281: code over many records on viaSocket's runCode). In memory, 10 minutes. */
const lastReads = new Map<string, { script: string; app: string; action: string; result: unknown; at: number }>()
/** Keyed by workspace and agent (review note, 21 Nov): one workspace's read can never be another's. */
const readerKey = (owner: string) => { let w = "legacy"; try { w = ws().id } catch { /* outside a workspace */ } return `${w}:${owner}` }
export const lastReadOf = (owner: string, at = Date.now()) => { const v = lastReads.get(readerKey(owner)); return v && at - v.at <= READ_KEEP_MS ? v : null }
export const keepLastReadForTest = (owner: string, v: { script: string; app: string; action: string; result: unknown; at: number }) => void lastReads.set(readerKey(owner), v)

/** The shape of an app's answer in a few words: its keys, and for a list its length and an item's keys. */
export function shapeOf(v: unknown): string {
  const kind = (x: unknown) => Array.isArray(x) ? `a list of ${x.length}${x[0] && typeof x[0] === "object" ? ` (each with ${Object.keys(x[0] as object).slice(0, 12).join(", ")})` : ""}` : x === null ? "null" : typeof x
  if (Array.isArray(v) || !v || typeof v !== "object") return kind(v)
  return Object.entries(v as Record<string, unknown>).slice(0, 12).map(([k, x]) => `${k}: ${kind(x)}`).join("; ")
}
/** The runner for an agent's code. The code is never pasted into it (security review, 21 Nov: a string like
 *  `return data })(context); (async function(){` closed the old wrapper and returned viaSocket's real context, with authData):
 *  it arrives as data (inputData.code) and becomes a function built by the Function constructor, which sees only globals and
 *  its one parameter, data. Before that, the credentials are taken off the context and every network and module door on the
 *  global object is shut, so the code can only compute. Fixed text: nothing of the agent's is in it. */
export const RUNNER = `const __code = String(context.inputData.code || "");
const __data = context.inputData.data;
try { context.authData = undefined; delete context.authData } catch {}
{ const g = Function("return this")(); for (const k of ["fetch", "axios", "actualAxios", "https", "http", "http2", "net", "tls", "dgram", "dns", "usaProxy", "XMLHttpRequest", "WebSocket", "require", "process", "module", "Request", "EventSource", "navigator", "importScripts", "context", "authData"]) { try { Object.defineProperty(g, k, { value: undefined, writable: false, configurable: false }) } catch { try { g[k] = undefined } catch {} } } }
const __AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
return await new __AsyncFunction("data", '"use strict";\\n' + __code)(__data);`

/** run_code for an agent: its code over its last read's whole answer, run by viaSocket (runCode) where that read ran.
 *  Only the answer comes back, cut to 4,000 characters. `run` is viaSocket's runCode; the tests pass a stand-in. */
export const RUN_CODE_MS = 15_000
export async function runCodeFor(ctx: Ctx, b: { code?: unknown }, run: (script: string, code: string, input: Record<string, unknown>) => Promise<unknown> = (sid, code, input) => viasocket().runCode(sid, code, input), ms = RUN_CODE_MS) {
  const code = typeof b.code === "string" ? b.code.trim() : ""
  if (!code) return { ok: false, error: "Give code: JavaScript that works on data (your last read's whole answer) and returns the result." }
  if (code.length > 6000) return { ok: false, error: "Keep the code under 6,000 characters." }
  const last = ctx.owner ? lastReadOf(ctx.owner) : null
  if (!last) return { ok: false, error: "There is no read to work on. Read first with run_action (within 10 minutes); run_code works on that read's whole answer, all pages." }
  let answer: unknown
  try {
    answer = await Promise.race([run(last.script, RUNNER, { code, data: last.result }),
      new Promise((_, no) => { const t = setTimeout(() => no(new Error(`it took longer than ${ms / 1000} seconds; return less, or loop less`)), ms); t.unref?.() })])
  }
  catch (err) { const e = err as { body?: { errorMsg?: { message?: string }; message?: string }; message?: string }; return { ok: false, error: `The code failed: ${String(e.body?.errorMsg?.message || e.body?.message || e.message).slice(0, 300)}. Fix it and try once more.` } }
  try { await loaded?.charge?.({ by: ctx.by, what: "Run code", action: "read", ...(last.app ? { app: last.app } : {}) }) } catch { /* the charge never fails the call */ }
  const text = typeof answer === "string" ? answer : JSON.stringify(answer ?? null)
  return { ok: true, on: `${last.app} ${last.action}, the whole answer`, answer: text.length > 4000 ? `${text.slice(0, 4000)}… (cut: return less)` : answer }
}

export function keptRead(key: string, at = Date.now()) { const v = READS.get(key); return v && at - v.at <= READ_KEEP_MS ? v : null }

async function runAction(r: Row, page?: number) {
  const why = blocked() // out of credits: a held or scheduled task fails with the reason, nothing runs
  const sid = why ? null : await scriptOf(r.app!, r.owner, r.account_link)
  let ok = false, result: unknown, link: string | undefined, kept = false
  const key = sid && !asks(r.action!) ? readKey(sid, r.action!, r.input) : null
  const had = key && (page ?? 1) > 1 ? keptRead(key) : null
  if (why) result = why
  else if (!sid && r.account_link != null) result = `The ${r.app_name} account it was approved for is no longer connected or allowed, so it was not done from another one. Reconnect it, or ask again.`
  else if (!sid) result = `${r.app_name} is not connected, or its sign-in expired. Connect it on Connections, then ask again.`
  else if (had) { result = had.result; link = had.link; ok = true; kept = true } // another page of a read just made: no second run, no charge
  else {
    try {
      result = stub?.run ? await stub.run(sid, r.action!, JSON.parse(r.input || "{}")) : await viasocket().runAction(sid, r.action!, JSON.parse(r.input || "{}"), { version: r.version! })
      ok = true; link = linkIn(result, JSON.parse(r.input || "{}"))
      if (key) keepRead(key, result, link)
      if (key && r.owner) lastReads.set(readerKey(r.owner), { script: sid, app: r.app_name ?? r.app ?? "", action: r.action!, result, at: Date.now() })
    } catch (err) {
      const b = (err as { body?: { errorMsg?: { message?: string }; message?: string } }).body
      result = `${r.app_name} said: ${b?.errorMsg?.message || b?.message || (err as Error).message}`
    }
  }
  // a read's answer too big for the model: a count and one page of compact rows, with how to get more
  const paged = ok && !asks(r.action!) && typeof result !== "string" ? pageOf(result, page) : null
  const answer = paged?.paged ? paged.answer : undefined
  const text = answer ? JSON.stringify(answer) : paged && !paged.paged ? paged.text : typeof result === "string" ? result : forAi(result)
  db.prepare("UPDATE tasks_task SET status = ?, result = ?, link = ?, done_at = ? WHERE id = ?").run(ok ? "done" : "failed", text, link ?? null, now(), r.id)
  receipt({ agent: r.by, what: r.alone === 2 ? `${r.title} (did alone${r.purpose ? `: ${r.purpose.slice(0, 120)}` : ""})` : r.alone ? `${r.title} (did alone, your setting)` : r.title, app: r.app_name ?? undefined, icon: r.app_icon ?? undefined, to: r.to_whom ?? undefined, ok, detail: ok ? undefined : text, link, taskId: r.id, chat: r.chat })
  if (!ok) notify(null, { title: `${r.title} failed`, body: text, path: `/tasks/${r.id}` }) // the phone app: Owners and Admins, a tap opens the task
  if (ok && !kept) await chargeRun(r)
  return { ok, result: text, link, answer }
}

/** Runs a "later" ask: Chief gets the words at the time, with every tool; anything that changes something still asks first. */
async function runAsk(r: Row, deps?: AiDeps) {
  let ok = false, answer: string
  try {
    const box = toolboxFor(allTools()), tools = box.tools
    // through askAI: its cost is reported for credits, as the task's requester, under "Task"
    answer = await askAI({ threadId: `task-${r.id}`, message: `${r.ask}\n\n(This is a task the person set for now. Do it and give the answer; they read it later on the Tasks screen.)`, prompt: `${chiefPrompt(await allPrompts(`task-${r.id}`), true, false)}${box.list}${liveBlock(await allLive())}`, service: SERVICE, model: MODEL, ...(tools.length ? { tools } : {}) },
      { by: (JSON.parse(r.by_json || "null") as Requester | null) ?? CHIEF_CTX.by, what: "Task" }, ...(deps ? [deps] : []))
    ok = true
  } catch (err) { answer = `${CHIEF} could not do it: ${(err as Error).message}` }
  db.prepare("UPDATE tasks_task SET status = ?, result = ?, done_at = ? WHERE id = ?").run(ok ? "done" : "failed", answer.slice(0, 20000), now(), r.id)
  receipt({ agent: r.by, what: r.title, ok, detail: ok ? undefined : answer, taskId: r.id, chat: r.chat })
  if (!ok) notify(null, { title: `${r.title} failed`, body: answer, path: `/tasks/${r.id}` })
}

/** For tests: run a later ask with a stand-in for viaSocket. */
export const runAskForTest = (id: number, deps: AiDeps) => runAsk(get(id)!, deps)

const run = (r: Row) => (r.kind === "ask" ? runAsk(r) : runAction(r))

/** Runs a task if it is still in `from`; the claim is the UPDATE, so a timer, a tap and a tick never run it twice. */
const claim = async (id: number, from: Status) => { if (move(id, from, "running")) await run(get(id)!) }

/** The timer: every task whose time has come, and any approved one a restart left in its undo window. */
async function tick() {
  const due = db.prepare("SELECT id, status FROM tasks_task WHERE status IN ('scheduled', 'held') AND run_at <= ? ORDER BY run_at").all(now()) as { id: number; status: Status }[]
  for (const r of due) await claim(r.id, r.status)
}

// ---------- the tools Chief uses ----------

/** The chat a task came from, only in Chief's own thread-id shape. */
/** The chat a tool call came from: the `chat` field Chief fills, else the chat Chief's call names in its header
 *  (`x-50agents-chat`, set for each message by Chief's /send; viaSocket does not pass the thread to tools itself). */
const withChat = <T extends { chat?: unknown },>(b: T, header?: string): T => (chatId(b?.chat) || !header ? b : { ...b, chat: header })
const chatId = (v: unknown) => (typeof v === "string" && /^chief-[A-Za-z0-9_-]{8,100}$/.test(v) ? v : null)

const parseAt = (at: unknown): string | null | "bad" => {
  if (at === undefined || at === null || at === "") return null
  const t = new Date(String(at))
  if (isNaN(+t)) return "bad"
  return +t > Date.now() + 60_000 ? t.toISOString() : null // a time already here runs now
}

async function appActions(ctx: Ctx, { app }: { app?: string }) {
  const no = outOfScope(ctx, String(app)); if (no) return no
  const list = app ? await actionsOf(app).catch(() => null) : null
  if (!list) return { error: `There is no app "${app}". Use the app's slug, as list_connections gives it.` }
  return { app, connected: !!(await scriptOf(app!, ctx.owner)), tips: tipsFor(String(app)), actions: list.actions.filter(a => a.version).map(a => ({ key: a.key, name: a.name, description: a.description.slice(0, 200), asks_first: asks(a.key) })) }
}
async function actionInputs(ctx: Ctx, { app, action }: { app?: string; action?: string }) {
  const no = outOfScope(ctx, String(app)); if (no) return no
  const found = await findAction(String(app), String(action))
  if (typeof found === "string") return { error: found }
  const inputs = await inputsOf(found.serviceId, found.a.key, String(app))
  return { app, action: found.a.key, asks_first: asks(found.a.key), tips: tipsFor(String(app), found.a.key), inputs: inputs?.schema ?? {} }
}
type RunBody = { app?: string; action?: string; inputs?: unknown; summary?: string; to?: string; at?: string; chat?: string; purpose?: string; page?: unknown; account?: string }
/** An AI agent's run from its run header (`agent-run-<id>`), else undefined. */
const runKey = (h: string | undefined) => /^agent-run-\d{1,12}$/.test(h ?? "") ? h : undefined

/** `run`: the AI agent's run this call came from (the run header, never the body), so its asks show as one card (stage 8 B). */
async function runActionFor(ctx: Ctx, b: RunBody, run?: string): Promise<Record<string, unknown>> {
  // out of credits first (D198, P23): the person sees the real reason, not "not connected" or a missing field
  const why = blocked()
  if (why) return { ok: false, next: why }
  const no = outOfScope(ctx, String(b.app)); if (no) return no
  const found = await findAction(String(b.app), String(b.action))
  if (typeof found === "string") return { error: found }
  let input: Record<string, unknown>
  try { input = typeof b.inputs === "string" ? JSON.parse(b.inputs || "{}") : ((b.inputs as Record<string, unknown>) ?? {}) } catch { return { error: "inputs must be a JSON object of the action's fields." } }
  if (!input || typeof input !== "object" || Array.isArray(input)) return { error: "inputs must be a JSON object of the action's fields." }
  const at = parseAt(b.at)
  if (at === "bad") return { error: `"at" must be an ISO 8601 time with its offset, like 2026-11-12T09:00:00+05:30.` }
  if (!(await scriptOf(String(b.app), ctx.owner))) return accessFor(String(b.app), ctx.owner ?? undefined) === "limited"
    ? { status: "not_allowed", say: `${found.name} is connected, but not for ${ctx.by.name}. The person can let ${ctx.by.name} use it on Connections (/connections).` }
    : { status: "not_connected", say: `${found.name} is not connected. Show a connect widget for ${b.app}, then call run_action again once it is connected.` }
  // two or more accounts of the app: Captain says which, never the oldest by default (connections test, 23 Nov: a new
  // Gmail was shown in the chat while the old one did the work). An AI agent keeps its own account (Connections' pick).
  let link: number | null = null, readFrom: { account: string; others: string[] } | null = null
  if (!ctx.owner) {
    const accounts = accountsFor(String(b.app), undefined)
    if (accounts.length > 1) {
      const named = typeof b.account === "string" ? accountNamed(String(b.app), b.account) : null
      // a read with no account named reads the workspace's main one (the oldest whole-workspace account) and says which, so
      // "summarise my unread mail" never stops to ask (live check, 23 Nov); a change still needs the account named
      if (!named && !b.account && !asks(found.a.key)) {
        const main = linkFor(String(b.app))
        readFrom = { account: accounts.find(a => a.id === main)?.name ?? "", others: accounts.filter(a => a.id !== main).map(a => a.name) }
        link = main
      } else if (!named) return whichAccount(found.name, accounts.map(a => a.name), b.account)
      else link = named.id
    }
  } else if (typeof b.account === "string" && b.account.trim()) {
    // P96 (23 Nov): an AI agent that names an account (its instructions say which) gets exactly that one, among the
    // accounts it may use; with no name it keeps its own (Connections' pick, which its watch pins too)
    const named = accountNamed(String(b.app), b.account, ctx.owner)
    if (!named) { const mine = accountsFor(String(b.app), ctx.owner); return { status: "which_account", accounts: mine.map(a => a.name), say: `"${String(b.account).slice(0, 60)}" is not one of ${found.name}'s accounts ${ctx.by.name} may use: ${mine.map(a => a.name).join("; ") || "none"}. Call run_action again with one of them, or leave account out to use its own.` } }
    link = named.id
  }
  const inputs = await inputsOf(found.serviceId, found.a.key, String(b.app))
  const missing = (inputs?.schema.required ?? []).filter(k => input[k] === undefined || input[k] === "")
  if (missing.length) return { error: `Missing ${missing.join(", ")}. Call action_inputs and fill every required field.` }
  // a read that lists things gets a size and a window when none was given (large reads, 13 Nov)
  const defaults = asks(found.a.key) ? { input, applied: [] as string[] } : withDefaults(found.a.key, inputs?.schema as Parameters<typeof withDefaults>[1], input)
  input = defaults.input
  const to = (b.to || (typeof input.to === "string" ? input.to : "") || "").slice(0, 300) || null
  // asks first unless the person's setting lets this owner do this kind of change alone; no setting, it asks
  // Captain's (and Care's) write access first, then the person's own setting for this owner
  // P87: who it reaches comes from the action's own inputs, every recipient field; `to` above is only the card's words
  const sender = { app: String(b.app), owner: ctx.owner, link }
  // A8: in a run the person did not start, a change over BULK_MAX items (one call's list, or the run's running total of the same
  // action) and a forward outside their own addresses ask first, even where D268 or a Settings switch lets them go alone
  // A run of an agent with no entry (no run header, or one nothing registered) is unattended: fail closed, with its counts kept per
  // agent so the total still sums across calls. Never the last-written scope flag (another run of it may have reset that).
  const mineKey = ctx.owner ? readerKey(run ?? `norun:${ctx.owner}`) : null
  if (mineKey && !runs.has(mineKey)) runs.set(mineKey, { unattended: true, counts: new Map(), at: Date.now() })
  const mine = mineKey ? runs.get(mineKey) : undefined
  const unattended = ctx.by.kind === "agent" && asks(found.a.key) && !!mine?.unattended
  let held: "bulk" | "forward" | null = null, heldRows = 0, passed: (() => void) | null = null
  if (unattended) {
    const k = `${b.app}|${found.a.key}`, counts = mine!.counts, bulk = bulkOf(input, counts.get(k) ?? 0)
    if (bulk.bulk) { held = "bulk"; heldRows = bulk.rows }
    else {
      // "inside" is the account this agent sends from when Connections says which (the person's other accounts in the workspace may be a colleague's)
      const own = typeof Connections.accountAddresses === "function" ? new Set(Connections.accountAddresses(String(b.app), ctx.owner ?? undefined, link)) : await ownAccounts()
      if (isForward(found.a.key) && forwardsOutside(recipientsOf(input), own)) held = "forward"
      else passed = () => counts.set(k, bulk.total) // only a call that went through counts; held ones do not
    }
  }
  const self = await toSelf(input, sender)
  const crew = asks(found.a.key) && writesAlone(ctx.by, found.a.key, self)
  // an AI agent asks only before a message to another person, a delete, money or access (D268: "I dont want too many
  // asks"): a change in the person's own apps (a draft, a label, a row) and a send to the person's own address run on their own
  const kind = ctx.by.kind === "agent" && asks(found.a.key) ? (() => { try { return loaded?.actKindOf?.(found.a.key, { toSelf: self }) } catch { return undefined } })() : undefined
  // D300: what the person asked this agent to get their OK before is never done alone by D268's default; only their own
  // Settings switch (doesAlone, their later word) still lets it go
  const quiet = asks(found.a.key) && ctx.by.kind === "agent" && agentWritesAlone(kind, ctx.askBefore)
  const alone = asks(found.a.key) && !held && (crew || quiet || await doesAlone(ctx.owner, found.a.key, input, { app: String(b.app), link }))
  const ask = asks(found.a.key) && !alone
  const title = (b.summary || found.a.name).slice(0, 200)
  const id = Number(db.prepare(`INSERT INTO tasks_task (kind, title, app, app_name, app_icon, action, action_name, version, input, labels, to_whom, status, run_at, by, created_at, asks, chat, owner, by_json, unattended, asked_at)
    VALUES ('action', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(title, b.app!, found.name, found.icon, found.a.key, found.a.name, found.a.version, JSON.stringify(input), JSON.stringify(inputs?.labels ?? {}), to,
    ask ? "needs" : at ? "scheduled" : "running", at, ctx.by.name.slice(0, 60), now(), ask || alone ? 1 : 0, chatId(b.chat), ctx.owner, ctx.owner ? JSON.stringify(ctx.by) : null, unattended ? 1 : 0, ask ? now() : null).lastInsertRowid)
  passed?.()
  if (alone) db.prepare("UPDATE tasks_task SET alone = ? WHERE id = ?").run(crew ? 2 : 1, id)
  // the account it runs on, frozen now for every task (review, 23 Nov, D189: the yes is for this account; a switch before
  // the tap must never send from another): Captain's named one, else the one the owner uses now
  const frozen = link ?? linkFor(String(b.app), ctx.owner ?? undefined)
  if (frozen !== null) db.prepare("UPDATE tasks_task SET account_link = ? WHERE id = ?").run(frozen, id)
  if (typeof b.purpose === "string" && b.purpose.trim()) db.prepare("UPDATE tasks_task SET purpose = ? WHERE id = ?").run(b.purpose.trim().slice(0, 300), id)
  if (ask) {
    const r = get(id)!, fields = fieldsOf(r)
    const needId = openNeed({
      feature: "tasks", kind: "action", title, detail: held ? unattendedWhy(held, found.name, heldRows) : whyAsks(found.a.key, found.name), chat: chatId(b.chat) ?? undefined, payload: { taskId: id },
      label: found.a.name, by: ctx.by, app: { name: found.name, icon: found.icon }, purpose: r.purpose ?? undefined,
      choices: [{ id: "approve", label: approveLabel(found.a.key) }, { id: "decline", label: approveLabel(found.a.key) === "Send" ? "Not now" : "Decline" }],
      fields: fields.map(f => ({ key: f.key, label: f.label, value: f.value, long: f.value.length > 120 || /body|message|text|content/i.test(f.key) })),
      ...(() => { const m = messageOf(found.a.key, fields, to); return m ? { message: { to: m.to, subject: m.subject, text: m.text } } : {} })(),
      ...(run && ctx.by.kind === "agent" ? { group: { key: run, title: `${ctx.by.name}'s run` } } : {}),
    })
    db.prepare("UPDATE tasks_task SET need_id = ? WHERE id = ?").run(needId, id)
    // D300: an AI agent says the true reason (live check, 23 Nov: it said "since it's going to someone else" for a send to the person)
    const why = held ? { why: `It waits because this run was not started by the person and ${held === "bulk" ? `it changes more than ${BULK_MAX} items` : "it forwards outside their own addresses"}. Say that, and carry on with the rest.` } : ctx.by.kind === "agent" && kind && !agentWritesAlone(kind, ctx.askBefore) && agentWritesAlone(kind) ? { why: "It waits because the person asked you to get their OK first for this, even though it stays with them. Say that, not that it goes to someone else." } : {}
    return { status: "waiting_for_approval", id, need: needId, ...why, say: `Nothing is done yet. Show this widget exactly as written, and no confirm widget: \`\`\`widget\n{"type": "needs", "props": {"id": "${needId}"}}\n\`\`\`\nThe person approves, changes or declines it there${at ? `; once approved it runs at ${timeIn(at, zone())}` : ""}. Never say it was done until they approve. It also waits on Needs you and Home.` }
  }
  const aloneNote = crew ? `Done on your own (your write access): it is logged in Activity with what and why. Tell the person what you did and why in one line, with the link.`
    : quiet ? (kind === "to_you" ? "Done on your own: it went to the person's own address. Name it in your work item." : "Done on your own: it stays in the person's own apps and reaches nobody else. Name it in your work item.") : "Done without asking: the person's setting allows this."
  if (at) return { status: "scheduled", id, runs_at: timeIn(at, zone()), page: `/tasks/${id}`, ...(alone ? { note: crew ? "It will run on its own at that time (your write access); tell the person." : "The person's setting lets you do this alone: it will run without asking." } : {}) }
  const out = await runAction(get(id)!, Number(b.page) || 1)
  const used = defaults.applied.length ? { defaults: `Added because you gave no time range or size, so this answers a narrower question than a full search: ${defaults.applied.join("; ")}. Tell the person the window when you give counts.` } : {}
  // a list read that found nothing says what it asked, so nobody reports "there are none" as a fact (P36)
  const empty = out.ok && !asks(found.a.key) && listsThings(found.a.key) && isEmpty(out.answer ?? out.result) ? { note: emptyNote(input), tips: tipsFor(String(b.app), found.a.key) } : {}
  // an agent's read: say the shape of the whole answer run_code gets as data (live, 21 Nov: it spent two calls finding it)
  const shape = ctx.owner && out.ok && !asks(found.a.key) ? (() => { const last = lastReadOf(ctx.owner!); return last ? { run_code: `In run_code, data is this read's whole answer as the app gave it: ${shapeOf(last.result)}` } : {} })() : {}
  // which account a read used when the person named none, and the others they might have meant
  const used2 = readFrom && out.ok ? { read_from: readFrom.account, other_accounts: readFrom.others, about_accounts: `Read from ${readFrom.account}. Say so in one short line; ${readFrom.others.length === 1 ? `${readFrom.others[0]} is also connected` : `${readFrom.others.join(", ")} are also connected`}: if the person meant that, run it again with account set to it.` } : {}
  const done = !out.ok ? { status: "failed", error: out.result }
    : out.answer ? { status: "done", ...out.answer, ...used, ...used2, ...empty, ...shape, ...(out.link ? { link: out.link } : {}) }
    : { status: "done", result: out.result, link: out.link, ...used, ...used2, ...empty, ...shape }
  return alone ? { ...done, note: aloneNote } : done
}

const hooks = new Hono()
  .post("/app_actions", async c => c.json(await appActions(CHIEF_CTX, await c.req.json())))
  .post("/action_inputs", async c => c.json(await actionInputs(CHIEF_CTX, await c.req.json())))
  .post("/run_action", async c => c.json(await runActionFor(CHIEF_CTX, withChat(await c.req.json<RunBody>(), c.req.header("x-50agents-chat")))))
  // An agent's calls (actionTools): the same three, as that agent, only in its own apps.
  .post("/a/:owner{[A-Za-z0-9_-]{1,64}}/:tool{app_actions|action_inputs|run_action|run_code}", async c => {
    const b = await c.req.json(), t = c.req.param("tool")
    const why = t === "run_action" || t === "run_code" ? blocked() : null // out of credits first (P23)
    if (why) return c.json({ ok: false, next: why })
    const ctx = scopes.get(readerKey(c.req.param("owner")))
    if (!ctx) return c.json({ error: "This agent has no apps it may use here." })
    return c.json(await (t === "app_actions" ? appActions(ctx, b) : t === "action_inputs" ? actionInputs(ctx, b) : t === "run_code" ? runCodeFor(ctx, b) : runActionFor(ctx, b, runKey(c.req.header(RUN_HEADER)))))
  })
  .post("/ask_later", async c => {
    const b = withChat(await c.req.json<{ ask?: string; at?: string; summary?: string; chat?: string; purpose?: string }>(), c.req.header("x-50agents-chat"))
    const at = parseAt(b.at)
    if (!b.ask?.trim()) return c.json({ error: "Say what to do at that time in ask." })
    if (!at || at === "bad") return c.json({ error: `"at" must be a future ISO 8601 time with its offset, like 2026-11-12T08:00:00+05:30. For now, just do it.` })
    const id = Number(db.prepare("INSERT INTO tasks_task (kind, title, ask, status, run_at, by, created_at, chat) VALUES ('ask', ?, ?, 'scheduled', ?, ?, ?, ?)")
      .run((b.summary || b.ask).slice(0, 200), b.ask.slice(0, 4000), at, BY, now(), chatId(b.chat)).lastInsertRowid)
    if (typeof b.purpose === "string" && b.purpose.trim()) db.prepare("UPDATE tasks_task SET purpose = ? WHERE id = ?").run(b.purpose.trim().slice(0, 300), id)
    return c.json({ status: "scheduled", id, runs_at: timeIn(at, zone()), page: `/tasks/${id}`, say: "Tell the person it is set; the answer will be on its page." })
  })

// ---------- the screens' routes ----------

/** A decision of the person's, in Activity and the task's history: Approved "Email Ravi the quote". `after` follows the title. */
const settled = (r: Row, what: string, after = "", quiet = false) => receipt({ agent: "You", quiet, what: `${what} "${r.title}"${after}`, app: r.app_name ?? undefined, icon: r.app_icon ?? undefined, to: r.to_whom ?? undefined, taskId: r.id, chat: r.chat })
const one = (c: { req: { param: (k: string) => string } }) => get(Number(c.req.param("id")))
const sorry = (msg: string) => ({ error: msg })

/** A task the end-to-end check made: in one of its chats, or by one of its agents (every check agent is named "Smoke …"). */
const CHECK_MADE = "(chat LIKE 'chief-smoke%' OR by LIKE 'Smoke %')"
const api = new Hono()
  // Tasks: what the person asked for. Reads Chief ran while answering stay out (asks = 0, no time): they are in Activity.
  // shortcut: the latest 200; add paging when a workspace outgrows it.
  .get("/", c => {
    const col = c.req.query("col")
    if (col) return isCol(col) ? c.json(boardPage(col, c.req.query("q") ?? "", Number(c.req.query("before")) || null, Number(c.req.query("limit")) || 30)) : c.json({ error: `col is one of: ${Object.keys(COLS).join(", ")}.` }, 400)
    return c.json((db.prepare(`SELECT * FROM tasks_task WHERE ${LISTED} ORDER BY id DESC LIMIT 200`).all() as Row[]).map(view))
  })
  // The end-to-end check's own tasks, its login only: made in its chats (chief-smoke…) or by its agents ("Smoke …").
  // GET counts them, any status; POST deletes them, so nothing the check made stays in the workspace or runs later.
  .get("/test/left", c => person()?.id !== "smoke" ? c.json(sorry("Only the end-to-end check's login."), 403)
    : c.json({ n: (db.prepare(`SELECT COUNT(*) AS n FROM tasks_task WHERE ${CHECK_MADE}`).get() as { n: number }).n }))
  .post("/test/sweep", c => person()?.id !== "smoke" ? c.json(sorry("Only the end-to-end check's login."), 403)
    : c.json({ ok: true, deleted: Number(db.prepare(`DELETE FROM tasks_task WHERE ${CHECK_MADE}`).run().changes) }))
  // Needs you: what waits, plus what was just approved and can still be undone.
  // The task behind a Needs you item (the card in a chat and on Needs you follows the task).
  .get("/need/:need{need-[0-9a-f-]+}", c => { const r = db.prepare("SELECT * FROM tasks_task WHERE need_id = ?").get(c.req.param("need")) as Row | undefined; return r ? c.json(view(r)) : c.json(sorry("Not found"), 404) })
  .get("/:id{[0-9]+}", c => { const r = one(c); return r ? c.json({ ...view(r), history: historyOf(r.id) }) : c.json(sorry("Not found"), 404) })
  // Undo inside the hold: back to Needs you, as if never approved.
  .post("/:id{[0-9]+}/undo", c => {
    const r = one(c)
    if (!r || !move(r.id, "held", "needs", `, settled_at = NULL, run_at = NULL, asked_at = '${now()}'`)) return c.json(sorry("Too late: it already ran."), 409)
    if (r.need_id) reopenNeed(r.need_id)
    settled(r, "Took back")
    return c.json(view(get(r.id)!))
  })
  // Our own record, so it can be undone: a scheduled task is cancelled before it runs.
  .post("/:id{[0-9]+}/cancel", c => {
    const r = one(c)
    if (!r || !move(r.id, "scheduled", "cancelled", `, settled_at = '${now()}'`)) return c.json(sorry("It already ran or was cancelled."), 409)
    settled(r, "Cancelled")
    return c.json(view(get(r.id)!))
  })
  .post("/:id{[0-9]+}/run-now", async c => {
    const r = one(c)
    if (!r || r.status !== "scheduled") return c.json(sorry("It is not waiting for its time any more."), 409)
    await claim(r.id, "scheduled")
    return c.json(view(get(r.id)!))
  })
  // Try a failed task again with what was already approved: the approval covered this exact action and input.
  .post("/:id{[0-9]+}/retry", async c => {
    const r = one(c)
    if (!r || r.status !== "failed") return c.json(sorry("Only a task that failed can be tried again."), 409)
    await claim(r.id, "failed")
    return c.json(view(get(r.id)!))
  })
  .post("/:id{[0-9]+}/time", async c => {
    const r = one(c), { at } = await c.req.json<{ at?: string }>().catch(() => ({ at: undefined }))
    const t = parseAt(at)
    if (!t || t === "bad") return c.json(sorry("Pick a time in the future."), 400)
    if (!r || db.prepare("UPDATE tasks_task SET run_at = ? WHERE id = ? AND status = 'scheduled'").run(t, r.id).changes !== 1) return c.json(sorry("It is not waiting for its time any more."), 409)
    settled(r, "Moved", ` to ${timeIn(t, zone())}`)
    return c.json(view(get(r.id)!))
  })

api.onError((err, c) => { console.error("[tasks]", err.message); return c.json({ error: "Something went wrong. Try again." }, 500) })
hooks.onError((err, c) => { console.error("[tasks hook]", err.message); return c.json({ error: `That did not work: ${err.message.slice(0, 200)}` }) })

/**
 * The person answered a task's Needs you item (only their tap gets here, through Needs you). Approve: their changes to
 * text fields Chief set, then a task set for later is scheduled and one for now is held a few seconds for Undo, then
 * runs. Decline: nothing is done. Needs you writes the visible receipt; these quiet ones keep the task's own history.
 */
async function onNeed(a: NeedAnswer) {
  const r = get(Number((a.payload as { taskId?: number } | null)?.taskId))
  if (!r || r.status !== "needs") return // settled another way already: nothing to do
  if (a.choice === "dismissed") { // closed from Needs you with no answer: nothing runs
    if (move(r.id, "needs", "cancelled", `, settled_at = '${now()}'`)) settled(r, "Dismissed", "", true)
    return
  }
  if (a.choice === "decline") {
    if (move(r.id, "needs", "declined", `, settled_at = '${now()}'`)) { settled(r, "Declined", "", true); void teach(r, "bad", "The person declined it.") }
    return
  }
  const input = JSON.parse(r.input || "{}") as Record<string, unknown>
  const edits: string[] = []
  // a message's text is edited as plain text on the card (stage 8): into a field that held html, its lines become <br>, its
  // < & > escaped; sent back as shown, it leaves the html as it was
  const html = (v: string) => /<[a-z!/][^>]*>/i.test(v), m = r.action ? messageOf(r.action, fieldsOf(r), r.to_whom) : null
  const bodyKey = m?.parts[m.parts.length - 1]
  for (let [k, v] of Object.entries(a.fields)) if (typeof input[k] === "string" && input[k] !== v) {
    if (k === bodyKey && html(String(input[k]))) { if (v.trim() === plainText(String(input[k]))) continue; v = v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "<br>") } edits.push(`${k}: "${String(input[k]).slice(0, 200)}" became "${v.slice(0, 200)}"`); input[k] = v }
  const changed = edits.length > 0
  if (changed) db.prepare("UPDATE tasks_task SET input = ?, to_whom = ? WHERE id = ?").run(JSON.stringify(input), typeof input.to === "string" ? input.to : r.to_whom, r.id)
  const later = r.run_at && +new Date(r.run_at) > Date.now() + HOLD_MS
  const runAt = later ? r.run_at : new Date(Date.now() + HOLD_MS).toISOString()
  if (!move(r.id, "needs", later ? "scheduled" : "held", `, settled_at = '${now()}', run_at = '${runAt}'`)) return
  settled(r, changed ? "Approved with changes" : "Approved", "", true)
  void teach(r, changed ? "corrected" : "good", changed ? edits.join("; ") : undefined)
  if (!later) setTimeout(() => void claim(r.id, "held"), HOLD_MS)
}

/**
 * The three app tools for an agent (Agents feature): app_actions, action_inputs, run_action, as `by`, only in `apps`
 * (slugs). Its tasks, Needs you items and receipts carry its name and face; Memory hears how the person answered.
 */
export function actionTools(owner: string, { by, apps, askBefore, unattended, run }: { by: Requester; apps: string[]; askBefore?: string[]; /** A8: the run was not started by the person */ unattended?: boolean; /** A8: the run's header key (`agent-run-<id>`), so this run's own count and its own answer to "who started it" hold when another run of the agent is live */ run?: string }): AiTool[] {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(owner)) throw new Error("An agent's id is letters, digits, - and _ (64 at most).")
  scopes.set(readerKey(owner), { by, owner, apps, askBefore: askBefore ?? [] })
  if (run && runKey(run)) {
    const t = Date.now()
    for (const [k, v] of runs) if (t - v.at > RUNS_KEEP_MS) runs.delete(k)
    const key = readerKey(run)
    runs.set(key, { unattended: !!unattended, counts: runs.get(key)?.counts ?? new Map(), at: t })
  }
  const code = tool("tasks", "run_code", "Runs JavaScript over your last read's whole answer (every page, not only what you were shown), on viaSocket: to count, sort, filter or add up many records without reading them one by one. In the code, data is that answer; return the result (small: a number, a short list). No network and no app access: it only computes.", {
    code: { type: "string", description: "JavaScript using data and returning the result, like: return data.emails.filter(e => /invoice/i.test(e.subject)).length" },
  }, ["code"])
  return [...chiefTools().slice(0, 3), code].map(t => ({ ...t, url: `${PUBLIC_URL}/hooks/tasks/a/${owner}/${t.name}` }))
}
/** For Apps (1h, P54), read only: the send behind a Needs you item (the newest task of that need), or null when none. `owner`: the
 *  agent whose run asked for it (Apps holds a change only for a member's own send, P70). */
/** A8: how long a card an unattended run opened may wait for the person before it is skipped (when the AI agent's setting says skip). */
export const NO_ANSWER_HOURS = 24
/** A8: closes an AI agent's open cards that its unattended runs opened and nobody answered for `hours`, as skipped: nothing is
 *  approved, sent or changed (R2: never approve on a timeout), the task is cancelled and its Needs you item closed. Returns the titles. */
export function skipUnanswered(owner: string, hours = NO_ANSWER_HOURS, at = Date.now()): string[] {
  const old = db.prepare("SELECT * FROM tasks_task WHERE owner = ? AND status = 'needs' AND unattended = 1 AND COALESCE(asked_at, created_at) <= ? ORDER BY id").all(owner, new Date(at - hours * 3_600_000).toISOString()) as Row[]
  const out: string[] = []
  for (const r of old) {
    if (!move(r.id, "needs", "cancelled", `, settled_at = '${now()}', result = 'Skipped: no one answered in a day'`)) continue
    if (r.need_id) closeNeed(r.need_id, `No one answered in ${hours === 24 ? "a day" : `${hours} hours`}, so it was skipped. Nothing was done.`)
    settled(r, "Skipped", ": no one answered in a day", true)
    out.push(r.title)
  }
  return out
}
export function sendOfNeed(needId: string): { status: string; runAt: string | null; owner: string | null } | null {
  const r = db.prepare("SELECT status, run_at, owner FROM tasks_task WHERE need_id = ? ORDER BY id DESC LIMIT 1").get(needId) as { status: string; run_at: string | null; owner: string | null } | undefined
  return r ? { status: r.status, runAt: r.run_at, owner: r.owner } : null
}
/** An agent's tasks since a time, newest first: what it did and what waits. */
export const tasksBy = (owner: string, sinceIso: string) =>
  (db.prepare("SELECT id, title, status, need_id AS needId, result = 'Skipped: no one answered in a day' AS skipped FROM tasks_task WHERE owner = ? AND created_at >= ? ORDER BY id DESC").all(owner, sinceIso) as { id: number; title: string; status: Status; needId: string | null; skipped: number }[]).map(t => ({ ...t, skipped: !!t.skipped }))

/**
 * When an agent is deleted (Agents' removeAgent): its scope goes, and whatever it left waiting is cancelled before it can
 * run (a send waiting for a yes, one approved and in its undo window, one set for later), with its Needs you item closed,
 * so nothing it opened stays on Home. Done and failed tasks stay as history. Returns how many it cancelled.
 */
export function forgetOwner(owner: string): number {
  scopes.delete(readerKey(owner))
  let n = 0
  for (const r of db.prepare("SELECT * FROM tasks_task WHERE owner = ? AND status IN ('needs', 'held', 'scheduled')").all(owner) as Row[]) {
    if (!move(r.id, r.status, "cancelled", `, settled_at = '${now()}'`)) continue // it moved on (ran) meanwhile
    if (r.need_id) closeNeed(r.need_id, "Its agent was deleted")
    receipt({ agent: r.by, what: `Cancelled "${r.title}": its agent was deleted`, app: r.app_name ?? undefined, icon: r.app_icon ?? undefined, taskId: r.id, quiet: true })
    n++
  }
  return n
}

/**
 * The latest one-off work of Chief ("chief") or of one agent, every kind (reads run at once too), newest first: what
 * was asked, in which app and action, when. For Automations to notice an ask repeated (D169: asked three times, offer it).
 */
/** Captain's app actions in one chat, oldest first (D218: Captain sees what came of each, so it never asks twice):
 *  what, the app, its state, the link to what it made, and the start of the app's answer. */
export const tasksOfChat = (chat: string, limit = 20) =>
  (db.prepare("SELECT id, title, app_name, action_name, status, link, result, run_at, done_at FROM tasks_task WHERE chat = ? AND (asks = 1 OR run_at IS NOT NULL OR kind = 'ask') ORDER BY id DESC LIMIT ?").all(chat, limit) as { id: number; title: string; app_name: string | null; action_name: string | null; status: Status; link: string | null; result: string | null; run_at: string | null; done_at: string | null }[])
    .reverse().map(r => ({ id: r.id, title: r.title, app: r.app_name, action: r.action_name, status: r.status, link: r.link, result: r.status === "done" || r.status === "failed" ? (r.result ?? "").slice(0, 300) : null, page: `/tasks/${r.id}` }))
/** The reads run in one chat, newest last, each once (Captain step 4): the action key and inputs exactly as run, so a
 *  "check again" runs them straight away with run_action, with no new lookups. */
export const readsOfChat = (chat: string, limit = 5) => {
  const rows = db.prepare("SELECT app, action, input, created_at FROM tasks_task WHERE chat = ? AND kind = 'action' AND asks = 0 AND run_at IS NULL AND action IS NOT NULL AND status = 'done' ORDER BY id DESC LIMIT 30").all(chat) as { app: string | null; action: string; input: string | null; created_at: string }[]
  const seen = new Set<string>(), out: { app: string | null; action: string; input: string; at: string }[] = []
  for (const r of rows) { const k = `${r.app}|${r.action}|${r.input}`; if (seen.has(k)) continue; seen.add(k); out.push({ app: r.app, action: r.action, input: (r.input ?? "").slice(0, 300), at: r.created_at }); if (out.length >= limit) break }
  return out.reverse()
}
/** The app calls one agent made in a span of time (a run's tool calls, D225), oldest first, reads included: the app, the
 *  action, what it asked (input) and what came back, each cut short. For Care and Captain to see why a run did what it did. */
export const toolCallsOf = (owner: string, fromIso: string, toIso?: string, limit = 20) =>
  (db.prepare("SELECT created_at, app_name, action, input, status, result FROM tasks_task WHERE owner = ? AND kind = 'action' AND created_at >= ? AND created_at <= ? ORDER BY id LIMIT ?")
    .all(owner, fromIso, toIso ?? "9999", Math.min(Math.max(1, limit), 50)) as { created_at: string; app_name: string | null; action: string | null; input: string | null; status: Status; result: string | null }[])
    .map(r => ({ at: r.created_at, app: r.app_name, action: r.action, input: (r.input ?? "").slice(0, 400), status: r.status, result: (r.result ?? "").slice(0, 400) }))
export const recentTasks = (owner: string, limit = 50) =>
  (db.prepare(`SELECT title, app_name AS app, action_name AS action, ask, created_at AS at FROM tasks_task WHERE ${owner === "chief" ? "owner IS NULL" : "owner = ?"} ORDER BY id DESC LIMIT ?`)
    .all(...(owner === "chief" ? [] : [owner]), Math.min(Math.max(1, limit), 500)) as { title: string; app: string | null; action: string | null; ask: string | null; at: string }[])

/** Tells Memory how the person answered an agent's task, so it learns. Memory is optional: without it, nothing happens. */
async function teach(r: Row, outcome: "good" | "bad" | "corrected", correction?: string) {
  if (!r.owner) return
  try {
    const path = "../memory/server/harness" // loaded at run time: Tasks works without Memory
    const mem = (await import(/* @vite-ignore */ path)) as { feedback?: (owner: string, f: { task: string; output: string; outcome: string; correction?: string }) => Promise<unknown> }
    await mem.feedback?.(r.owner, { task: r.title, output: r.input || r.ask || "", outcome, correction })
  } catch (err) { console.error("[tasks] Memory did not take the feedback", (err as Error).message) }
}

// D302 ("we need efficient prompts"): what Captain needs to act; how each tool behaves is in its description
const prompt = () => {
  return `Doing things in connected apps (tasks):
- find_action gives the action and its fields in one call (else app_actions, then action_inputs); then run_action. Never guess a key or a field. Fill every required field from what the person said, and follow the tips the tools return.
- Reading runs at once. When a search finds nothing, say what you searched for, never "there are none" as a fact.
- You have write access: a change the person asked for, or one a fix needs, runs on its own and is logged in Activity; always fill "purpose". Money, access and anything sent to anyone but the person wait: run_action answers with a needs widget. Show it exactly, with no confirm widget of your own, and never say it was done until they approve. You cannot approve, cancel or retry a card yourself.
- Later: run_action with "at" (ISO 8601 with offset) for one action; ask_later for work that needs thinking then.
- When your instructions give this chat's id, pass it as "chat" to run_action and ask_later.
- Screens (open widget): /tasks and /tasks/<id> (Run now, Change time, Cancel, Try again), /needs (approve, change or decline, ${HOLD_SECONDS} s to undo), /activity (everything done).`
}

/** The time now changes between messages: Captain's "This message" (Feature.live). */
const live = () => `Now is ${timeIn(now(), zone())} (${zone()}).`

export default {
  migrations: [`CREATE TABLE tasks_task (
    id INTEGER PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL,
    app TEXT, app_name TEXT, action TEXT, version TEXT, input TEXT, labels TEXT, ask TEXT, to_whom TEXT,
    status TEXT NOT NULL, run_at TEXT, by TEXT NOT NULL, result TEXT, link TEXT,
    created_at TEXT NOT NULL, settled_at TEXT, done_at TEXT);
    CREATE INDEX tasks_task_due ON tasks_task (status, run_at);`,
  // 2: whether it asked first (reads Chief ran while answering stay off the Tasks list), the app's logo and the action's name for cards, the chat it came from.
  `ALTER TABLE tasks_task ADD COLUMN asks INTEGER NOT NULL DEFAULT 1;
    ALTER TABLE tasks_task ADD COLUMN app_icon TEXT;
    ALTER TABLE tasks_task ADD COLUMN action_name TEXT;
    ALTER TABLE tasks_task ADD COLUMN chat TEXT;
    UPDATE tasks_task SET asks = 0 WHERE kind = 'action' AND run_at IS NULL AND settled_at IS NULL AND status IN ('running', 'done', 'failed');`,
  // 3: the Needs you item a task waits on (D189: every yes goes through Needs you).
  `ALTER TABLE tasks_task ADD COLUMN need_id TEXT;
    CREATE INDEX tasks_task_need ON tasks_task (need_id);`,
  // 4: what the person needs it for, one line, for the card and the task's page.
  `ALTER TABLE tasks_task ADD COLUMN purpose TEXT;`,
  // 5: tasks an agent raised (actionTools): its id, and who it is for cards and receipts.
  `ALTER TABLE tasks_task ADD COLUMN owner TEXT;
    ALTER TABLE tasks_task ADD COLUMN by_json TEXT;
    CREATE INDEX tasks_task_owner ON tasks_task (owner, created_at);`,
  // 6: a change made without asking, because the person's setting allows it; its receipt says so.
  `ALTER TABLE tasks_task ADD COLUMN alone INTEGER NOT NULL DEFAULT 0;`,
  // 7: which account it runs on, when the app has several and Captain named one (connections test, 23 Nov)
  `ALTER TABLE tasks_task ADD COLUMN account_link INTEGER;`,
  // 8: a card an unattended run opened (A8) and when it was last asked (opened, or reopened by Undo), so an unanswered one can be skipped after NO_ANSWER_HOURS
  `ALTER TABLE tasks_task ADD COLUMN unattended INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE tasks_task ADD COLUMN asked_at TEXT;`],
  api, hooks, tick, prompt, live, onNeed,
  tools: () => chiefTools(),
} satisfies Feature

function chiefTools(): AiTool[] {
  return [
    tool("tasks", "app_actions", "Lists what a connected app can do (its actions, each with its key) and whether each asks the person first. Call it before running anything in an app.", { app: { type: "string", description: "The app's slug, e.g. gmail" } }, ["app"]),
    tool("tasks", "action_inputs", "The fields one action takes, as a JSON Schema, with which are required. Call it before run_action.", { app: { type: "string", description: "The app's slug" }, action: { type: "string", description: "The action's key, exactly as app_actions lists it" } }, ["app", "action"]),
    tool("tasks", "run_action", "Runs one action in a connected app, now or at a set time. A read runs at once and returns the result (summarise mail: search it, summarise with the links); a change waits for the person's approval when it must (returns a widget to show).", {
      app: { type: "string", description: "The app's slug" },
      action: { type: "string", description: "The action's key, exactly as app_actions lists it" },
      inputs: { type: "string", description: "A JSON object of the action's fields, keys exactly as action_inputs gives them" },
      summary: { type: "string", description: "What it does, a few plain words: Email Ravi the March quote" },
      to: { type: "string", description: "Who it reaches, if anyone: an email address, a channel" },
      at: { type: "string", description: "Only for later: when to run it, ISO 8601 with offset" },
      purpose: { type: "string", description: "What it is for, one line: Ravi asked for the March quote" },
      page: { type: "string", description: "Which page of a long read to show (2, 3…), as its next says" },
      account: { type: "string", description: "Only when the app has more than one account here: which one, by its name or address, as the person said it (list_connections shows them)" },
      chat: { type: "string", description: "This chat's id, when your instructions give it" },
    }, ["app", "action", "inputs", "summary"]),
    tool("tasks", "ask_later", "Sets work that needs thinking for a set time (summarise my mail tomorrow at 8). At that time you get the words again and do it; the answer goes on the Tasks screen.", {
      ask: { type: "string", description: "What to do at that time, in full, as the person would ask it" },
      at: { type: "string", description: "When, ISO 8601 with offset" },
      summary: { type: "string", description: "A few words for the Tasks list" },
      purpose: { type: "string", description: "What the person needs it for, one line" },
      chat: { type: "string", description: "This chat's id, when your instructions give it" },
    }, ["ask", "at"]),
  ]
}

/** The which_account answer: the accounts as a choices card Captain shows as written, so the person taps one instead of
 *  reading a question in plain text (P93 follow-up, 24 Nov). A tap comes back as the account's name, which accountNamed finds. */
export function whichAccount(app: string, names: string[], said?: unknown) {
  const card = { type: "choices", props: { question: `Which ${app} account should it use?`, options: names.slice(0, 5) } }
  const miss = typeof said === "string" && said.trim() ? `"${said.slice(0, 60)}" matches none of them (or more than one). ` : ""
  return {
    status: "which_account", accounts: names,
    say: `${app} has ${names.length} accounts here: ${names.join("; ")}. ${miss}If the person named one in this chat, call run_action again with account set to it. If not, nothing is done yet: show this widget exactly as written and nothing else to ask (no ask_person, no question in plain text): \`\`\`widget\n${JSON.stringify(card)}\n\`\`\`\nTheir tap comes back as the account; then call run_action again with account set to it.`,
  }
}
