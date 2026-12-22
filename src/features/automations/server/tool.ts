// A tool step's call (D368 piece B, D375, 29 Nov): an automation's flow calls one of the person's own APIs through us. The flow
// posts only { step, values } to /hooks/automations/tool/<automation>, with the automation's scoped header (`toolHookHeader`,
// checked in index.ts) and this build's own random key (kept here only as a hash; a new one each time its flows are built).
// Our server takes the tool from the automation's current plan by the step's name, never from the body, and calls it with
// AI agents' `callTool`, which adds the key on our server. The key, the tool's address and its method never reach the flow.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto"
import { kv } from "@/server/db"
import { toolHookHeader } from "@/server/tools"
import { getTool } from "@/features/agents/server/harness/custom"
import type { KnownTool, Plan, Step } from "./plan"

export const TOOL_KEY_HEADER = "x-50agents-tool-key"
/** D375: keyed calls per automation. */
export const TOOL_PER_MINUTE = 30, TOOL_PER_DAY = 500
/** The most of a body the route reads (a step's values). */
export const TOOL_BODY_MAX = 64 * 1024

const hash = (k: string) => createHash("sha256").update(`50agents tool key:${k}`).digest()
const keyOf = (automation: string) => `automations:tool-key:${automation}`
/** One kept key: its hash, and what each api or tool step pointed at when the flows holding it were made (`b`; absent for a
 *  key kept before 30 Nov, which is never called stale). */
type Kept = { h: string; b?: Record<string, string> }
/** The kept keys, oldest first (at most two). A plain hash or list of hashes stored by an earlier build reads as keys with
 *  no binding. */
const keptKeys = (automation: string): Kept[] => {
  const v = kv.get<unknown>(keyOf(automation), null)
  const one = (x: unknown): Kept | null => typeof x === "string" && x ? { h: x } : x && typeof x === "object" && typeof (x as Kept).h === "string" ? { h: (x as Kept).h, ...((x as Kept).b && typeof (x as Kept).b === "object" ? { b: (x as Kept).b } : {}) } : null
  return (Array.isArray(v) ? v : [v]).map(one).filter((x): x is Kept => !!x)
}
const keptHashes = (automation: string) => keptKeys(automation).map(k => k.h)
/** What an api or tool step points at: an api step its address, a tool step its tool. An old flow whose step pointed elsewhere
 *  is stale (P143 L6). */
export const bindingOf = (s: Step): string | null => s.type === "api" ? `api:${JSON.stringify(s.url)}${s.each ? `:each:${s.each.over}` : ""}` : s.type === "tool" ? `tool:${s.tool}` : null
export const bindsOf = (plan: Plan): Record<string, string> => Object.fromEntries(plan.steps.flatMap(s => { const b = bindingOf(s); return b ? [[s.name, b]] : [] }))
/** True when the flow holding this key was made for another version of this step (P143 L6, 30 Nov): a change saved whose
 *  flow build then failed leaves an old flow with an old key; it must not read the new plan's address or call its new tool
 *  under the same step name. A key with no binding (made before this) is never stale. */
export function staleStep(automation: string, key: string | undefined, s: Step): boolean {
  if (!key) return true
  const b = hash(key)
  const k = keptKeys(automation).find(x => { const a = Buffer.from(x.h, "hex"); return a.length === b.length && timingSafeEqual(a, b) })
  // a key no longer kept (dropped between the key check and here) is stale; a kept key with no binding is from before 30 Nov
  if (!k) return true
  if (!k.b) return false
  return k.b[s.name] !== bindingOf(s)
}
export const STALE_WORDS = "This automation was changed after this flow was made, so this older flow calls nothing. Its flows are being made again."
/** A new key for this automation's flows (each build of its flows): only hashes are kept, the new one and the one before it,
 *  so a build that fails partway leaves every flow already saved working with whichever key it holds (D375 review). The old one
 *  stops working at `settleToolKey`, once every flow of the build was saved. */
export function newToolKey(automation: string, binds?: Record<string, string>): string {
  const k = randomBytes(32).toString("hex")
  kv.set(keyOf(automation), [...keptKeys(automation), { h: hash(k).toString("hex"), ...(binds ? { b: binds } : {}) }].slice(-2))
  return k
}
/** Once every flow of a build saved: only the newest key stays. */
export const settleToolKey = (automation: string) => { const h = keptKeys(automation); if (h.length > 1) kv.set(keyOf(automation), h.slice(-1)) }
export function okToolKey(automation: string, key: string | undefined): boolean {
  if (!key) return false
  const b = hash(key)
  let ok = false
  for (const h of keptHashes(automation)) { const a = Buffer.from(h, "hex"); if (a.length === b.length && timingSafeEqual(a, b)) ok = true }
  return ok
}
/** On delete: the route refuses the automation's flows at once. */
export const dropToolKey = (automation: string) => kv.set(keyOf(automation), null)

/** Builds of one automation's flows one after the other (a build adds a key and saves flows, so two at once could strand one):
 *  a map from the automation to its last build's promise. A failed build does not stop the next. */
const building = new Map<string, Promise<unknown>>()
export function inOrder<T>(id: string, work: () => Promise<T>): Promise<T> {
  const run = (building.get(id) ?? Promise.resolve()).catch(() => {}).then(work)
  const tail = run.catch(() => {}).then(() => { if (building.get(id) === tail) building.delete(id) })
  building.set(id, tail)
  return run
}

/** Own service: per tool and per version of it, set only by the person's switch (POST /api/automations/tools/:tool/own).
 *  A write to a tool not marked own asks first each run. The mark keeps the tool's version, so a tool remade (a new address,
 *  method or key makes a new version) is not own until the person marks it again. */
const ownKey = (tool: string) => `automations:own-tool:${tool}`
const versionOf = (tool: string) => getTool(tool)?.version ?? null
export const isOwnTool = (tool: string) => {
  const m = kv.get<{ own?: boolean; version?: number | null } | boolean | null>(ownKey(tool), null)
  return !!m && typeof m === "object" && m.own === true && (m.version ?? null) === versionOf(tool)
}
export const setOwnTool = (tool: string, own: boolean) => kv.set(ownKey(tool), { own, version: versionOf(tool) })
/** A change keeps only the tools the plan being changed already calls; a new plan may use any live one (the person sees
 *  "calls <tool>" on its card and taps Build it, which is what gives the tool). */
export const toolsForBuild = <T extends { id: string }>(all: T[], was: Plan | null | undefined): T[] => {
  if (!was) return all
  const had = new Set((Array.isArray(was.steps) ? was.steps : []).flatMap(s => (s.type === "tool" ? [s.tool] : [])))
  return all.filter(t => had.has(t.id))
}
const fieldCut = (v: unknown) => { const t = typeof v === "string" ? v : JSON.stringify(v) ?? String(v); return typeof v === "string" ? t : t.slice(0, 300) }
/** Everything a tool ask's Approve will send, as the card's fields: strings whole, anything else as compact JSON cut at 300.
 *  No cap on how many, and nothing left out as id-like. */
export const toolNeedFields = (inputs: Record<string, unknown>, label: (k: string) => string) => Object.entries(inputs).map(([k, v]) => { const value = fieldCut(v); return { key: k, label: label(k), value, long: value.length > 80 } })
/** Whether a tool step asks first each run: its tool's method is not GET and the tool is not marked own. A tool we do not
 *  know asks. Always worked out here, never read from what the plan said. */
export const toolAsks = (tool: string, tools: { id: string; method: string }[]) => {
  const t = tools.find(x => x.id === tool)
  return !t || (String(t.method).toUpperCase() !== "GET" && !isOwnTool(tool))
}
export const toolWrites = (method: string) => String(method).toUpperCase() !== "GET"
/** Sets `asks` and `label` on every tool step of a plan (in place) from the workspace's tools; answers the steps whose
 *  asking changed (their `say`). */
export function applyToolAsks(plan: Plan, tools: KnownTool[]): string[] {
  const changed: string[] = []
  for (const s of plan.steps) {
    if (s.type !== "tool") continue
    const t = tools.find(x => x.id === s.tool), asks = toolAsks(s.tool, tools)
    if (t) s.label = t.name
    if (!!s.asks !== asks) changed.push(s.say)
    s.asks = asks
  }
  return changed
}
/** Agents' custom tools as `check` needs them (the address itself never goes further than a protocol check). */
export const knownTools = (all: { id: string; name: string; url: string; method: string; fields: Record<string, unknown>; required: string[]; secretName: string | null; hasSecret: boolean; state: string }[]): KnownTool[] =>
  all.map(t => {
    let https = false
    try { https = new URL(t.url).protocol === "https:" } catch { /* not an address */ }
    return { id: t.id, name: t.name, method: String(t.method).toUpperCase(), fields: Object.keys(t.fields), required: t.required, live: t.state === "live", https, keyed: !!t.secretName, hasKey: t.hasSecret }
  })
/** What a tool step is called in the person's words. */
export const toolLabel = (s: Extract<Step, { type: "tool" }>) => s.label || "your tool"

const minute = new Map<string, number[]>()
/** 30 a minute and 500 a day (by the UTC day) per automation, or per build for a builder's test (its build id); true when this
 *  call may go. The minute window is in this process's memory and resets on a restart; the day's count is one kv row per
 *  automation (`{ day, n }`, overwritten each day, so rows never pile up), counted right only while one process serves a
 *  workspace, as on Embarko today (api-b L5: a second process would need a shared counter). */
export function underToolCaps(automation: string, now = Date.now(), reads = 1): boolean {
  const recent = (minute.get(automation) ?? []).filter(t => now - t < 60_000)
  if (recent.length + reads > TOOL_PER_MINUTE) { minute.set(automation, recent); return false }
  const today = new Date(now).toISOString().slice(0, 10), key = `automations:tool-day:${automation}`
  const got = kv.get<{ day?: string; n?: number } | null>(key, null), n = got?.day === today ? Number(got.n) || 0 : 0
  if (n + reads > TOOL_PER_DAY) return false
  for (let i = 0; i < reads; i++) recent.push(now)
  minute.set(automation, recent); kv.set(key, { day: today, n: n + reads })
  return true
}
/** The route takes only this automation's own scoped header (api-b L6, 30 Nov): index.ts also lets the workspace's general
 *  hook header through to /hooks/automations/tool/*, which would make the scoped header add nothing over the key. */
export function scopedHeaderOk(automation: string, header: string | undefined): boolean {
  if (!header) return false
  const a = Buffer.from(header), b = Buffer.from(toolHookHeader(automation))
  return a.length === b.length && timingSafeEqual(a, b)
}
/** Whether a call that was made went out (an answer came, even a refusal): then it is charged (api-b L4). */
export const wentOut = (r: { ok: boolean; status?: number }) => r.ok || typeof r.status === "number"

/** What the route needs from Agents (stand-ins in tests). */
export type ToolTool = { id: string; name: string; url: string; method: string; fields: Record<string, unknown>; state: string; version?: number }
export type ToolDeps = {
  /** the automation: its status and the plan it runs now */
  automation: (id: string) => { kind: string; status: string; plan: Plan | null } | null
  /** a run of it going now that may call (Run now, a try, Care's test): only then may a paused or draft automation call */
  running: (id: string) => boolean
  /** the live custom tools given to it (Agents' `toolsOfAgent`) */
  tools: (id: string) => ToolTool[]
  /** one call with only the tool's fields; the key is added there (Agents' `callTool`) */
  call: (t: ToolTool, args: Record<string, unknown>) => Promise<{ ok: boolean; status?: number; answer?: unknown; error?: string }>
  /** charges one call that went out, by the tool's method at the time of the call (api-b L4); optional in tests */
  charge?: (t: ToolTool) => void
}
type Out = { status: 200 | 400 | 404 | 409 | 413 | 429 | 502; body: Record<string, unknown> }

/** The route's work, pure apart from its deps. Never logs the values or the answer. */
export async function toolCall(automation: string, key: string | undefined, read: () => Promise<string | null>, d: ToolDeps): Promise<Out> {
  // a wrong key looks like no route at all
  if (!okToolKey(automation, key)) return { status: 404, body: { ok: false, error: "not found" } }
  const raw = await read()
  if (raw === null) return { status: 413, body: { ok: false, error: "Too much was sent." } }
  let body: { step?: unknown; values?: unknown }
  try { body = JSON.parse(raw) } catch { return { status: 400, body: { ok: false, error: "Send JSON: { step, values }." } } }
  const a = d.automation(automation)
  if (!a || a.kind !== "automation" || !a.plan) return { status: 404, body: { ok: false, error: "not found" } }
  if (a.status !== "live" && !d.running(automation)) return { status: 409, body: { ok: false, error: "This automation is not running, so it calls nothing." } }
  const s = a.plan.steps.find(x => x.type === "tool" && x.name === body.step)
  if (!s || s.type !== "tool") return { status: 404, body: { ok: false, error: "No such step." } }
  // a step that asks first never calls from the flow: its call goes out only from the person's Approve in Needs you
  if (s.asks) return { status: 409, body: { ok: false, error: "This step asks you first each time; it goes out from Needs you." } }
  if (staleStep(automation, key, s)) return { status: 409, body: { ok: false, error: STALE_WORDS } }
  const t = d.tools(automation).find(x => x.id === s.tool)
  if (!t || t.state !== "live") return { status: 409, body: { ok: false, error: `${s.label ?? "Its tool"} is not approved for this automation. Check the tool's page.` } }
  // the tool's method today, not the one the plan was made with: a tool remade as a POST asks first until it is marked own
  if (toolAsks(t.id, [t])) return { status: 409, body: { ok: false, error: `${t.name} changes something, so each call asks you first; it goes out from Needs you.` } }
  let https = false
  try { https = new URL(t.url).protocol === "https:" } catch { /* not an address */ }
  if (!https) return { status: 409, body: { ok: false, error: `${t.name} is not at an https address, so an automation cannot call it.` } }
  if (!underToolCaps(automation)) return { status: 429, body: { ok: false, error: `${t.name} was called too often (${TOOL_PER_MINUTE} a minute, ${TOOL_PER_DAY} a day for one automation).` } }
  const given = body.values && typeof body.values === "object" && !Array.isArray(body.values) ? body.values as Record<string, unknown> : {}
  // only the tool's own fields, and only those the plan's step fills: nothing else from the body goes out
  const args: Record<string, unknown> = {}
  for (const k of Object.keys(s.values ?? {})) if (k in t.fields && given[k] !== undefined) args[k] = typeof given[k] === "string" ? (given[k] as string).slice(0, 4000) : given[k]
  const r = await d.call(t, args)
  // charged here, where the call went out, whatever it answered (a 4xx or 5xx was never charged when the step then failed)
  if (wentOut(r)) d.charge?.(t)
  // a fixed phrase: the call's own message can carry the host
  if (!r.ok) return { status: 502, body: { ok: false, status: r.status, error: `${t.name} did not answer as expected (${r.status ?? "no answer"})` } }
  return { status: 200, body: { ok: true, status: r.status, answer: r.answer } }
}
