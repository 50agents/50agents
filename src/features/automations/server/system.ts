// Systems: a job split into parts that work together. Step 1 is the record and its helpers; step 2 (this file's
// afterOf, firstState, linkSecond) lets Captain split a request and the second build wait for the first. Step 3 (sharedFrom,
// handoff, fixShared, withFixed, sharedConflicts) fixes what the first picked for every later part. Step 4 (joinedWiring,
// entryFromHeld, joinedTest) checks the later part against what the first really writes, and tests them joined once.
import { randomUUID } from "node:crypto"
import { db } from "@/server/db"
import { ws } from "@/server/workspace"
import { fixedOf, isRead, type Plan, type Step } from "./plan"
import type { TestResult } from "./testrun"
import type { Answer, Setup, SetupCard, FixedCard } from "./setup"

/** Systems for this workspace (v2's S3, D406): `AUTOMATIONS_SYSTEMS` is "1" or "all" (every workspace), or workspace
 *  ids, comma separated ("w-10001" turns them on for new space only, the way `AUTOMATIONS_V2` does). Unset or "0": off
 *  (product/specs/automations-systems.md, D359; the switch is the manager's, D365). Read per call from the workspace the
 *  request or build runs in; with no workspace in the call, only "1" or "all" count. */
export function systemsOn(workspace?: string, env = process.env.AUTOMATIONS_SYSTEMS): boolean {
  const list = String(env ?? "").split(",").map(x => x.trim()).filter(Boolean)
  if (list.includes("1") || list.includes("all")) return true
  let id = workspace
  if (id === undefined) { try { id = ws().id } catch { /* no workspace in this call */ } }
  return !!id && list.includes(id)
}

export type Shared = { app: string; key: string; field: string; value: unknown; label?: string; from: number }
export type Part = { system: string; n: number; kind: string; draft: string | null; agent: string | null; after: number | null; say: string }
export type System = { id: string; name: string; shared: Shared[]; created_at: string; parts: Part[] }

// ---------- pure ----------
/** Every `after` points to an earlier existing part, so no cycles. */
export function orderOk(parts: Pick<Part, "n" | "after">[]): boolean {
  const ns = new Set(parts.map(p => p.n))
  return parts.every(p => p.after === null || p.after === undefined || (ns.has(p.after) && p.after < p.n))
}
/** What other parts made that part n may reuse. */
export const sharedFor = (system: Pick<System, "shared">, n: number) => system.shared.filter(s => s.from !== n)

// ---------- db ----------
const now = () => new Date().toISOString()
const partsOf = (id: string) => db.prepare("SELECT * FROM automations_system_part WHERE system = ? ORDER BY n").all(id) as Part[]
function load(id: string | undefined): System | null {
  if (!id) return null
  const r = db.prepare("SELECT * FROM automations_system WHERE id = ?").get(id) as { id: string; name: string; shared: string; created_at: string } | undefined
  return r ? { id: r.id, name: r.name, shared: JSON.parse(r.shared) as Shared[], created_at: r.created_at, parts: partsOf(id) } : null
}

export function makeSystem(name: string): string {
  const id = `sys-${randomUUID().slice(0, 12)}`
  db.prepare("INSERT INTO automations_system (id, name, shared, created_at) VALUES (?, ?, '[]', ?)").run(id, name, now())
  return id
}
/** Adds a part (numbered from 1) and returns its n. `after` must be an existing earlier part. */
export function addPart(system: string, o: { kind: string; draft?: string; agent?: string; after?: number | null; say?: string }): number {
  if (!load(system)) throw new Error(`No system ${system}`)
  const n = ((db.prepare("SELECT MAX(n) AS m FROM automations_system_part WHERE system = ?").get(system) as { m: number | null }).m ?? 0) + 1
  const after = o.after ?? null
  if (after !== null && !db.prepare("SELECT 1 FROM automations_system_part WHERE system = ? AND n = ?").get(system, after)) throw new Error(`Part ${n} cannot wait on part ${after}: it is not an earlier part of this system`)
  db.prepare("INSERT INTO automations_system_part (system, n, kind, draft, agent, after, say) VALUES (?, ?, ?, ?, ?, ?, ?)").run(system, n, o.kind, o.draft ?? null, o.agent ?? null, after, o.say ?? "")
  return n
}
export const systemOf = (id: string) => load(id)
/** A part's group for Agents' board: its system, as one card with its own page, only with systems on and two
 *  parts or more. */
export function groupFor(agent: string, on = systemsOn()): { id: string; name: string; path: string; size: number } | null {
  const sys = on ? systemOfAgent(agent) : null
  return sys && sys.parts.length > 1 ? { id: sys.id, name: sys.name, path: `/automations/systems/${sys.id}`, size: sys.parts.length } : null
}
/** A system id as `makeSystem` makes it (the route checks it before any read). */
export const SYS_ID = /^sys-[0-9a-f-]{12}$/
const byPart = (col: "draft" | "agent", v: string) => load((db.prepare(`SELECT system FROM automations_system_part WHERE ${col} = ? LIMIT 1`).get(v) as { system: string } | undefined)?.system)
export const systemOfDraft = (draft: string) => byPart("draft", draft)
export const systemOfAgent = (agent: string) => byPart("agent", agent)
/** At Build it: the part now belongs to this automation. */
export const setPartAgent = (system: string, n: number, agent: string) =>
  db.prepare("UPDATE automations_system_part SET agent = ? WHERE system = ? AND n = ?").run(agent, system, n).changes === 1
/** Replaces the shared picks; each must come from an existing part. */
export function setShared(system: string, shared: Shared[]) {
  const s = load(system)
  if (!s) throw new Error(`No system ${system}`)
  const ns = new Set(s.parts.map(p => p.n))
  for (const e of shared) if (!ns.has(e.from)) throw new Error(`Shared ${e.app}/${e.field} comes from part ${e.from}, which is not in this system`)
  db.prepare("UPDATE automations_system SET shared = ? WHERE id = ?").run(JSON.stringify(shared), system)
}
/** Removes a part, frees any part that waited on it, and removes the system once it has no parts. */
export function dropPart(system: string, n: number) {
  db.exec("BEGIN")
  try {
    db.prepare("DELETE FROM automations_system_part WHERE system = ? AND n = ?").run(system, n)
    db.prepare("UPDATE automations_system_part SET after = NULL WHERE system = ? AND after = ?").run(system, n)
    if (!partsOf(system).length) db.prepare("DELETE FROM automations_system WHERE id = ?").run(system)
    db.exec("COMMIT")
  } catch (err) { db.exec("ROLLBACK"); throw err }
}
/** The part this one waits on, or null. */
export function waitsOn(system: string, n: number): Part | null {
  const parts = partsOf(system), me = parts.find(p => p.n === n)
  return (me?.after != null && parts.find(p => p.n === me.after)) || null
}

// ---------- step 2: Captain splits, the record links (D359; ported from held 913379b, D355) ----------
/** The phrase Captain ends the second plan's instructions with, and the draft id in it. */
const AFTER = /\s*Builds after (draft-[a-z0-9]{6,40})\.?(?:\s*Together:\s*([^\n.]{1,80})\.?)?\s*/i
/** The first plan's draft id named in the words, the name of the whole job when Captain gave one ("Together: Leave
 *  requests", D379), and the words without the phrase (the person never sees an id). */
export function afterOf(instructions: string): { follows: string | null; together: string | null; words: string } {
  const m = AFTER.exec(instructions)
  if (!m) return { follows: null, together: null, words: instructions }
  const together = (m[2] ?? "").replace(/[^\p{L}\p{N} '&,()-]/gu, "").trim().slice(0, 60) || null
  return { follows: m[1], together, words: instructions.replace(AFTER, " ").trim() }
}
/** Rename a system (its page's ⋯ Rename, D379): plain words, 1 to 60 characters. False when it is not there or the name is empty. */
export function setSystemName(id: string, name: string): boolean {
  const clean = name.replace(/\s+/g, " ").trim().slice(0, 60)
  if (!clean) return false
  return db.prepare("UPDATE automations_system SET name = ? WHERE id = ?").run(clean, id).changes > 0
}

/** Where the first plan's build is: ready (with its plan), still working or waiting on its cards, or gone (failed, dropped,
 *  missing). Read from the first draft's config and its build row; pure over what they answer. */
export type First = { state: "ready"; plan: Plan } | { state: "waiting" } | { state: "gone"; why: string }
export function firstState(draft: { status: string | null; config: { build?: string; building?: string; plan?: Plan } | null }, build: { state: string; result: Record<string, unknown> | null } | null): First {
  if (!draft.status || draft.status === "dropped") return { state: "gone", why: "was dropped or replaced" }
  // built already: its config holds the plan
  if (draft.config?.plan) return { state: "ready", plan: draft.config.plan }
  if (!build) return { state: "gone", why: "has no build" }
  if (build.state === "ready") { const plan = (build.result?.config as { plan?: Plan } | undefined)?.plan; return plan ? { state: "ready", plan } : { state: "gone", why: "has no plan" } }
  if (build.state === "failed") return { state: "gone", why: "could not be set up" }
  return { state: "waiting" }
}

export const WAIT_LINE = (name: string) => `Builds after "${name}" is ready`
export const GONE_QUESTION = (name: string, why: string) => `"${name}", which this one works with, ${why}, so this one did not start. Get that one ready first, then ask me to build this one again.`

/** Links the second draft to the first in the record: the first's system (or a new one named for it, with the first as
 *  part 1) and this draft as the next part, waiting on the first. Answers the part this one is, for Words.system. */
export function linkSecond(firstDraft: string, thisDraft: string, name: string, firstName?: string, together?: string | null): { id: string; n: number } {
  // the same plan linked twice (the plan hook ran again for one draft) keeps its one part
  const had = systemOfDraft(thisDraft), mine = had?.parts.find(p => p.draft === thisDraft)
  if (had && mine) return { id: had.id, n: mine.n }
  // named for the whole job when Captain gave one, else for the first part as before
  const was = systemOfDraft(firstDraft)?.id
  if (was && together) setSystemName(was, together)
  const id = was ?? makeSystem(together || firstName || name)
  const sys = systemOf(id)!
  const first = sys.parts.find(p => p.draft === firstDraft)?.n ?? addPart(id, { kind: "automation", draft: firstDraft, say: firstName ?? "" })
  const n = addPart(id, { kind: "automation", draft: thisDraft, after: first, say: name })
  return { id, n }
}

/** Captain's split line (its automations text), a whole line with its newline. Empty when systems are off, so the prompt is
 *  exactly what it was before. */
export const SPLIT_LINE = `- A request someone decides later (leave, refunds, approvals): two automations, two draft_agent calls. First "a request comes in": log it in a sheet with Status "Pending" and an empty Notified column, then tell the decider. Then the second, its instructions ending "Builds after <the first's draft id>. Together: <the job, 2 to 4 words>.": starts on a new or changed row in that sheet, only when Status is a decision and Notified is empty; tells the requester and fills Notified. Say in one line they work together; the second builds once the first is ready.
`
export const splitLine = (on: boolean = systemsOn()) => (on ? SPLIT_LINE : "")

/** A part's plan was drafted again (Captain's `replaces`, after the person answered its question): the part follows the new
 *  draft, so a part waiting on it still finds it (local proof, 28 Nov: answering A's question gave A a new draft id and B
 *  would have read A as dropped). Answers the system it moved in, or null when the old draft is in none. */
export function followReplacement(oldDraft: string, newDraft: string): { id: string; n: number } | null {
  const sys = systemOfDraft(oldDraft), part = sys?.parts.find(p => p.draft === oldDraft)
  if (!sys || !part) return null
  db.prepare("UPDATE automations_system_part SET draft = ? WHERE system = ? AND n = ?").run(newDraft, sys.id, part.n)
  return { id: sys.id, n: part.n }
}

// ---------- step 3: what the first picked is fixed for the later parts ----------
/** What a shared field is, by its key (proof, 28 Nov: sharing every id-like field fixed columns, a column key and a Slack user,
 *  and the tab was missed because the write step calls it grid_Id and the watch event sheet_id). Only what holds the data is
 *  shared: the file (a spreadsheet, document, base, board, form, folder), its tab, a channel or a list. Columns, users and an
 *  app's own keys are never shared: each part picks its own. */
export type Concept = "file" | "tab" | "channel" | "list" | "header"
export function conceptOf(field: string): Concept | null {
  const f = field.toLowerCase()
  // whether row 1 holds column names (P166, rerun 5: part 2 asked again what part 1 had answered): the same key on both parts
  if (/^column_?key$/.test(f)) return "header"
  if (/column|user|key|member|label|field/.test(f)) return null
  if (/spreadsheet|document|doc_?id|file|base|board|form|folder/.test(f)) return "file"
  if (/grid|sheet|tab|table/.test(f)) return "tab"
  if (/channel/.test(f)) return "channel"
  if (/(^|_)list/.test(f)) return "list"
  return null
}
const str = (v: unknown) => (typeof v === "string" ? v : v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v))
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
/** The values a start or step fixed: a start's inputs as they are, a step's `{fixed}` fields (never a value read from data). */
const fixedFields = (set: Record<string, unknown> | undefined) => Object.entries(set ?? {}).flatMap(([k, v]) => {
  const raw = v && typeof v === "object" && !Array.isArray(v) ? ("fixed" in v ? (v as { fixed: unknown }).fixed : undefined) : v
  return raw === undefined ? [] : [[k, str(raw)] as const]
})
type Use = { app: string; key: string; fields: (readonly [string, string])[]; labels: Record<string, string> }
const usesOf = (plan: Plan): Use[] => [
  ...plan.starts.flatMap(s => (s.type === "event" ? [{ app: s.app, key: s.event, fields: fixedFields(s.inputs), labels: (s as { labels?: Record<string, string> }).labels ?? {} }] : [])),
  ...plan.steps.flatMap(s => (s.type === "action" ? [{ app: s.app, key: s.action, fields: fixedFields(s.fields), labels: (s as { labels?: Record<string, string> }).labels ?? {} }] : [])),
]

/** What part `from`'s plan picked from the person's account that other parts reuse: each event start's inputs and each action
 *  step's fixed fields whose key looks like an account thing, with the label the person saw. Empty and "PICK" values are left
 *  out. The same app, field (any case) and value once. */
export function sharedFrom(plan: Plan, from: number): Shared[] {
  const out: Shared[] = []
  for (const u of usesOf(plan)) for (const [field, value] of u.fields) {
    if (!conceptOf(field) || !value.trim() || value === "PICK") continue
    if (conceptOf(field) === "header" && !/^(true|false)$/i.test(value.trim())) continue // only the yes or no, never some other "column key"
    const label = u.labels[field]
    const had = out.find(e => e.app === u.app && same(e.field, field) && e.value === value)
    if (had) { if (!had.label && label) had.label = label; continue }
    out.push({ app: u.app, key: u.key, field, value, ...(label ? { label } : {}), from })
  }
  return out
}

/** What the second build is told about what the first picked: a list it must use exactly, never choose again. */
export function handoff(name: string, shared: Shared[]): string {
  const lines = shared.map(s => `- ${s.app} ${s.field} = ${str(s.value).slice(0, 120)}${s.label ? ` ("${s.label}")` : ""}`)
  return `This automation works together with "${name}", which is ready. ${lines.length ? `These are already chosen and fixed for this automation:\n${lines.join("\n")}\nStart on what "${name}" writes (a new or changed row or entry there). Use exactly these; never make new ones, and never put them on setup cards.` : `It picked no sheet, tab, channel or other account thing to reuse.`}\n\n`
}

/** A set-up card field answered by what is shared: removed from the card, its answer kept apart (by the card's step, app and
 *  key) so it counts as chosen. A field matches an entry of its app by its key (any case; Google Sheets' write step says
 *  spreadSheet_Id and its watch event spreadSheet_id), failing that by the label the person saw. A card left with no fields
 *  is dropped (it shows nothing), unless its app still has to be connected. Lists (multi) are never fixed. */
/** The columns a Sheets step of a plan writes (the person's pick on its card), the first part's: a later part's update names the
 *  one the contract leaves to it. Empty when none is fixed. */
export function writtenColumns(plan: Plan): string[] {
  for (const u of usesOf(plan)) {
    if (!/sheets/i.test(u.app)) continue
    const raw = u.fields.find(([k]) => k === "column_selected")?.[1]
    try { const l = raw ? JSON.parse(raw) : null; if (Array.isArray(l) && l.length) return l.map(String) } catch { /* not a list */ }
  }
  return []
}
/** Fields of a card that a later part never asks (optional lists that only refine what a watch tracks). */
const UNASKED = new Set(["unique_field", "watch_fields"])
export function fixShared(cards: SetupCard[], shared: Shared[], columns: string[] = []): { cards: SetupCard[]; fixed: FixedCard[] } {
  const fixed: FixedCard[] = [], out: SetupCard[] = []
  for (const c of cards) {
    const mine = shared.filter(e => e.app === c.app && str(e.value).trim())
    const answers: Record<string, Answer> = {}
    const fields = c.kind === "form" || !mine.length ? c.fields : c.fields.filter(f => {
      // an optional list that only helps a watch tell rows apart is never asked of a later part (P166, rerun 5: "which column has a
      // unique value for each leave request?" on a card for a sheet part 1 already settled); left empty, viaSocket watches every row
      if (UNASKED.has(f.key)) return false
      // the first part leaves the Notified column empty for the next one to mark (SPLIT_LINE): its update names that column
      if (f.key === "column_selected" && f.kind === "multi" && /^Update_/i.test(c.key)) {
        const notified = columns.find(x => /^notified$/i.test(x.trim()))
        if (notified) { answers[f.key] = { value: [notified], label: notified }; return false }
        return true
      }
      if (f.kind === "multi") return true
      // the same key (any case) is fixed; the same kind of thing under another key is fixed for a file, channel or list (an id
      // either way), but only suggested for a tab, whose value can differ between actions (an id here, a name there)
      const k = conceptOf(f.key)
      const e = mine.find(x => same(x.field, f.key)) ?? (k ? mine.find(x => conceptOf(x.field) === k) : undefined) ?? mine.find(x => x.label && same(x.label, f.label))
      if (!e) return true
      if (!same(e.field, f.key) && k === "tab") { f.suggest = { value: e.value, label: e.label ?? str(e.value) } as typeof f.suggest; f.shared = true; return true }
      // the first-row switch is a yes or no, kept as one (P166)
      answers[f.key] = k === "header" ? { value: /^(true|yes)$/i.test(str(e.value)), label: /^(true|yes)$/i.test(str(e.value)) ? "Yes" : "No" } : { value: e.value, label: e.label ?? str(e.value) }
      return false
    })
    if (Object.keys(answers).length) fixed.push({ step: c.step, app: c.app, appName: c.appName, key: c.key, kind: c.kind, answers })
    // what a field still on the card waits on but was fixed here goes with the card, so its list can load (P142, live rerun 2:
    // the start's tab waited on a spreadsheet that was fixed and off the card, so it read "Choose spreadSheet_id first")
    const given = Object.fromEntries(Object.entries(answers).filter(([k]) => fields.some(f => (f.needs ?? []).includes(k))).map(([k, a]) => [k, a.value]))
    if (fields.length || fields.length === c.fields.length || !c.account) out.push({ ...c, fields, ...(Object.keys(given).length ? { given } : {}) })
  }
  return { cards: out, fixed }
}
/** A tab an earlier part picked, suggested here under another key (`shared`), is fixed too once the real list for the fixed
 *  file has it (P142, live rerun 2: part 2 asked again for the tab part 1 picked). Only then: a value missing from the list
 *  stays a suggestion for the person. A card left with nothing to show goes, unless its app needs connecting. `list` reads
 *  the account's options (`optionsFor`); stand-ins in tests. */
export async function confirmSharedTabs(cards: SetupCard[], fixed: FixedCard[], list: (app: string, key: string, field: string, chosen: Record<string, unknown>) => Promise<{ options: { value: unknown }[] } | null>): Promise<{ cards: SetupCard[]; fixed: FixedCard[] }> {
  const out: SetupCard[] = [], more = [...fixed]
  for (const c of cards) {
    const keep: SetupCard["fields"] = []
    const got: Record<string, Answer> = {}
    for (const f of c.fields) {
      const ready = f.shared && f.suggest && (f.needs ?? []).length > 0 && (f.needs ?? []).every(k => c.given && k in c.given)
      const o = ready ? await list(c.app, c.key, f.key, c.given!).catch(() => null) : null
      if (ready && o?.options.some(x => str(x.value) === str(f.suggest!.value))) got[f.key] = f.suggest!
      else keep.push(f)
    }
    if (Object.keys(got).length) {
      const i = more.findIndex(x => sameCard(x, c))
      if (i >= 0) more[i] = { ...more[i], answers: { ...more[i].answers, ...got } }
      else more.push({ step: c.step, app: c.app, appName: c.appName, key: c.key, kind: c.kind, answers: got })
    }
    if (keep.length || !c.account || !Object.keys(got).length) out.push({ ...c, fields: keep })
  }
  return { cards: out, fixed: more }
}
const sameCard = (a: { step: string; app: string; key: string }, b: { step: string; app: string; key: string }) => a.step === b.step && a.app === b.app && a.key === b.key
/** The setup with its fixed answers in: each in its card's answers (a card dropped for having nothing to show comes back,
 *  marked hidden). Only once answers exist; the same setup again changes nothing. */
export function withFixed(setup: Setup): Setup {
  if (!setup.fixed?.length || !setup.answers) return setup
  const cards = [...setup.cards], answers: Record<string, Record<string, Answer>> = { ...setup.answers }
  for (const f of setup.fixed) {
    let i = cards.findIndex(c => sameCard(c, f))
    if (i < 0) { cards.push({ step: f.step, app: f.app, appName: f.appName, key: f.key, kind: f.kind, say: "", account: f.appName, fields: [], hidden: true }); i = cards.length - 1 }
    answers[String(i)] = { ...(answers[String(i)] ?? {}), ...f.answers }
  }
  return { ...setup, cards, answers }
}
/** The inverse for asking again: the cards the person sees, their answers by those cards, the fixed list kept. */
export function shownOnly(setup: Setup): Setup {
  const keep = setup.cards.map((c, i) => [c, i] as const).filter(([c]) => !c.hidden)
  return { ...setup, cards: keep.map(([c]) => c), answers: setup.answers ? Object.fromEntries(keep.flatMap(([, i], j) => (setup.answers![String(i)] ? [[String(j), setup.answers![String(i)]]] : []))) : null }
}

/** A plan that sets a shared field of the same app to another value than the one chosen: a fix line each, for write_plan. */
export function sharedConflicts(plan: Plan, shared: Shared[], parts: Pick<Part, "n" | "say">[] = [], o: { change?: boolean } = {}): string[] {
  const out = new Set<string>()
  for (const u of usesOf(plan)) for (const [field, value] of u.fields) {
    // the same key, or the same file, channel or list under another key; a tab under another key is never refused (its value
    // may be written differently), and columns are never shared
    const k = conceptOf(field)
    if (!k) continue
    const mine = shared.filter(e => e.app === u.app && (same(e.field, field) || (k !== "tab" && conceptOf(e.field) === k)))
    if (!mine.length || mine.some(e => str(e.value) === value)) continue
    const e = mine[0]
    const other = parts.find(p => p.n === e.from)?.say || "the other automation", keep = e.label ? `"${e.label}"` : str(e.value)
    out.add(o.change
      ? `${u.app} ${e.field} is shared with "${other}": changing it here would break that one; keep ${keep}${e.label ? ` (${str(e.value)})` : ""}`
      : `${u.app} ${e.field} is shared with "${other}": use ${str(e.value)}${e.label ? ` ("${e.label}")` : ""}`)
  }
  return [...out]
}

/** For a change of built part n (step 6, D359 call 3): what it must keep. What other parts picked and n reused, and what n
 *  picked itself that another part's plan really uses (the same app and value), named for that part, so a change of the
 *  first part's sheet is refused too. A pick of n's that no other part uses (its own Slack channel) is never held. */
export function sharedInUse(shared: Shared[], n: number, others: { n: number; plan: Plan | null | undefined }[]): Shared[] {
  const out: Shared[] = shared.filter(e => e.from !== n)
  for (const e of shared.filter(x => x.from === n)) {
    const user = others.find(o => o.n !== n && o.plan && usesOf(o.plan).some(u => u.app === e.app && u.fields.some(([k, v]) => v === str(e.value) && (same(k, e.field) || (conceptOf(k) !== null && conceptOf(k) === conceptOf(e.field))))))
    if (user) out.push({ ...e, from: user.n })
  }
  return out
}

// ---------- step 4: the joined test ----------
/** A name as a sheet's column is compared: case, spaces and punctuation ignored ("Leave from" and "leave_from" are one). */
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "")
/** What an app's event or row carries besides the person's columns: ids, the row's place, the app's own keys. */
const META_RE = /^(id|row|row_?number|row_?index|range|spreadsheet|sheet|sheet_?name|tab|timestamp|viasocketHelp|headers?)$|(^|[_ ])id$/i
// viaSocket's Sheets row event always adds _rowNumber, _spreadsheet_id and _sheet_id (P172b, rerun 8: "'_rowNumber' is not a column … writes to"), so a leading underscore is the app's own key, never a column
const META = { test: (k: string) => { const b = k.replace(/^_+/, ""); return META_RE.test(b) || /[a-z]Id$/.test(b) || (b !== k && /^(row|sheet|spreadsheet)/i.test(b)) } } // "spreadSheet_Id" and "sheetId", never "Paid"
/** The wrapper keys an event may hold its row in (event.data.Status, event.row.Status). */
const WRAP = new Set(["data", "row", "values", "fields", "record", "newrow", "rowdata", "newvalues"])
const asList = (v: unknown): string[] => {
  if (Array.isArray(v)) return v.filter(x => typeof x === "string" && x.trim()).map(x => x.trim())
  if (typeof v === "string") { try { const j = JSON.parse(v); return Array.isArray(j) ? asList(j) : [] } catch { return [] } }
  return []
}
/** The columns one action step names: a chosen list (column_selected), one field per column (column_name.<X>), or a fixed
 *  JSON object of row values (values, row, data). Empty for a step that names none. */
export function columnsOfStep(s: Step): string[] {
  if (s.type !== "action") return []
  const out: string[] = []
  for (const [k, v] of Object.entries(s.fields ?? {})) {
    const fixed = v && typeof v === "object" && "fixed" in v ? fixedOf(v as { fixed: string; json?: boolean }) : undefined
    const m = /^columns?_name\.(.+)$/i.exec(k)
    if (m) out.push(m[1].trim())
    else if (/^(column_?selected|columns_?selected|selected_?columns)$/i.test(k)) out.push(...asList(fixed))
    else if (/^(values?|row|rows|data)$/i.test(k)) {
      const o = typeof fixed === "string" ? (() => { try { return JSON.parse(fixed) } catch { return null } })() : fixed
      const one = Array.isArray(o) ? o[0] : o
      if (one && typeof one === "object" && !Array.isArray(one)) out.push(...Object.keys(one))
    }
  }
  return [...new Set(out.filter(Boolean))]
}
/** The file (spreadsheet, document, base) an action or event names, as fixed text; "" when none is fixed. */
const fileOf = (set: Record<string, unknown> | undefined): string => fixedFields(set).find(([k, v]) => conceptOf(k) === "file" && v.trim() && v !== "PICK")?.[1] ?? ""
const labelOf = (s: { labels?: Record<string, string>; fields?: Record<string, unknown>; inputs?: Record<string, unknown> }): string | undefined => {
  const keys = Object.keys(s.fields ?? s.inputs ?? {}).filter(k => conceptOf(k) === "file")
  return keys.map(k => s.labels?.[k]).find(Boolean)
}
const columnsOf = (list: string[]) => { const seen = new Set<string>(); return list.filter(c => !seen.has(norm(c)) && !!norm(c) && !!seen.add(norm(c))) }
/** The `event.<X>` paths a plan reads: a `from` or path field, or `{event.X}` in a template. One level of wrapper (event.data.X)
 *  is opened. Never an id or row key. */
export function eventColumnsRead(plan: Plan): string[] {
  const out: string[] = [], PATHKEYS = new Set(["from", "path", "over", "count", "sum", "join", "filter"])
  const add = (path: string) => {
    const parts = path.replace(/^event\./, "").split("."), top = parts[0]?.trim()
    if (!top) return
    const col = WRAP.has(norm(top)) && parts[1]?.trim() ? parts[1].trim() : top
    if (!META.test(col)) out.push(col)
  }
  const walk = (v: unknown, key: string): void => {
    if (typeof v === "string") {
      if (PATHKEYS.has(key) && /^event\./.test(v.trim())) add(v.trim())
      for (const m of v.matchAll(/\{\s*event\.([^{}]+?)\s*\}/g)) add(`event.${m[1]}`)
    } else if (Array.isArray(v)) v.forEach(x => walk(x, key))
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, k)
  }
  walk({ steps: plan.steps, title: plan.title, window: plan.window }, "")
  return columnsOf(out)
}

/** The row the first's test held back, from its kept track (what a person reads: its keys are the columns, case and
 *  punctuation as the track made them). Only the steps of the first plan that write columns. Undefined when none. */
export function heldRowOf(track: unknown, first: Plan): Record<string, string> | undefined {
  const writing = new Set(first.steps.filter(s => s.type === "action" && !isRead(s) && columnsOfStep(s).length).map(s => s.name))
  const stations = (track as { stations?: { key?: string; test?: { held?: { inputs?: { label?: string; value?: string }[] } } }[] } | null)?.stations
  const row: Record<string, string> = {}
  for (const st of Array.isArray(stations) ? stations : []) if (st.key && writing.has(st.key)) for (const i of st.test?.held?.inputs ?? []) if (i?.label && typeof i.value === "string") row[i.label] = i.value
  return Object.keys(row).length ? row : undefined
}
/** A held row as column to value: an object as it is, or a list of { label, value } (a track's), or the first of a list of rows. */
export function rowOf(held: unknown): Record<string, unknown> {
  if (Array.isArray(held)) {
    if (held.length && held.every(x => x && typeof x === "object" && "label" in x && "value" in x)) return Object.fromEntries(held.map((x: { label: unknown; value: unknown }) => [String(x.label), x.value]))
    return held.length ? rowOf(held[0]) : {}
  }
  return held && typeof held === "object" ? { ...(held as Record<string, unknown>) } : {}
}

/** The later part reads and writes columns the first has to write first. For the same app and the same file (a file that
 *  differs is another sheet, left to step 3): every column the later part's event reads, or its steps write, must be one the
 *  first writes (its write steps' columns, plus the keys of its held test row). One fix line each, naming the first. Never
 *  blocks on what it cannot recognise: a first that writes no columns answers []. */
export function joinedWiring(first: Plan, firstHeld: unknown, later: Plan, firstName = "the first automation"): string[] {
  const out: string[] = []
  const writes = first.steps.filter(s => s.type === "action" && !isRead(s) && columnsOfStep(s).length) as Extract<Step, { type: "action" }>[]
  for (const app of new Set(writes.map(w => w.app))) {
    const start = later.starts.find(s => s.type === "event" && s.app === app) as Extract<Plan["starts"][number], { type: "event" }> | undefined
    const mine = later.steps.filter(s => s.type === "action" && s.app === app) as Extract<Step, { type: "action" }>[]
    if (!start && !mine.length) continue
    const laterFiles = new Set([...(start ? [fileOf(start.inputs)] : []), ...mine.map(s => fileOf(s.fields))].filter(Boolean).map(f => f.toLowerCase()))
    const theirs = writes.filter(w => w.app === app && (!fileOf(w.fields) || !laterFiles.size || laterFiles.has(fileOf(w.fields).toLowerCase())))
    const have = columnsOf(theirs.flatMap(columnsOfStep))
    if (!have.length) continue
    const held = Object.keys(rowOf(firstHeld)).filter(k => !META.test(k))
    const known = new Set([...have, ...held].map(norm))
    const wanted = columnsOf([...(start ? eventColumnsRead(later) : []), ...mine.flatMap(columnsOfStep)])
    const sheet = theirs.map(w => labelOf(w)).find(Boolean) ?? (start ? labelOf(start as never) : undefined) ?? "the same sheet"
    const real = columnsOf([...have, ...held.filter(h => !have.some(c => norm(c) === norm(h)))]).slice(0, 5).join(", ")
    for (const c of wanted) if (!known.has(norm(c))) out.push(`"${c}" is not a column "${firstName}" writes to ${sheet}: add it there first, or use one of: ${real}`)
  }
  return [...new Set(out)]
}

/** The first's held row as an entry in the later part's event shape: each column goes on the shape's key of that name (case,
 *  spaces and punctuation ignored), in the shape's row object (data, row, values) when it has one, else at the top. The shape's
 *  other keys (the file's id, the tab) stay as they are. Null when there is no row. */
export function entryFromHeld(held: unknown, shape: unknown): Record<string, unknown> | null {
  const row = rowOf(held)
  if (!Object.keys(row).length) return null
  const entry: Record<string, unknown> = shape && typeof shape === "object" && !Array.isArray(shape) ? structuredClone(shape as Record<string, unknown>) : {}
  const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v)
  const wrapKey = Object.keys(entry).find(k => WRAP.has(norm(k)) && isObj(entry[k]))
  for (const [col, value] of Object.entries(row)) {
    const top = Object.keys(entry).find(k => norm(k) === norm(col) && !isObj(entry[k]))
    const inner = wrapKey ? Object.keys(entry[wrapKey] as object).find(k => norm(k) === norm(col)) : undefined
    if (top) entry[top] = value
    else if (wrapKey) (entry[wrapKey] as Record<string, unknown>)[inner ?? col] = value
    else entry[col] = value
  }
  return entry
}

/** The joined test: one more run of the later plan on an entry made from the first's held row, sends held back (the caller's
 *  `run` is the same testRun the plan's own test used, no AI check after). A failed step is a fix line naming the first; a
 *  filter that stops the run is fine. No row means the test is skipped, said on the track. */
export async function joinedTest(o: { first: string; held: unknown; shape: unknown; run: (entry: Record<string, unknown>) => Promise<TestResult> }): Promise<{ fix?: string[]; line: string }> {
  const entry = entryFromHeld(o.held, o.shape)
  if (!entry) return { line: `Joined test skipped: ${o.first} has no test row` }
  const r = await o.run(entry)
  const failed = r.trace.find(t => t.did === "failed")
  if (failed) return { fix: [`With what ${o.first} adds, "${failed.say}" failed: ${failed.error ?? "it did not work"}`], line: "" }
  if (!r.reachedEnd && !r.filtered) return { fix: [`With what ${o.first} adds, ${r.stoppedAt ?? "it stopped before the end"}`], line: "" }
  return { line: `Tested with what ${o.first} adds` }
}

// ---------- step 5: one Make it live, one cap ----------
/** Credits all parts of a system spent building, each part's own number read by `spentOfDraft`. Parts with no draft add 0. */
export const systemSpent = (parts: Pick<Part, "draft">[], spentOfDraft: (draft: string) => number): number =>
  parts.reduce((sum, p) => sum + (p.draft ? Math.max(0, spentOfDraft(p.draft) || 0) : 0), 0)

/** The refusal when a part tries to go live before another part is built: the first unbuilt other part, by its words. */
export function unbuiltRefusal(parts: Pick<Part, "n" | "agent" | "say">[], n: number): string | null {
  const other = parts.find(p => p.n !== n && !p.agent)
  return other ? `This works together with "${other.say || `part ${other.n}`}": build that one first, then make them live together.` : null
}

/** Agents being switched together right now, so a nested onStatus for one of them flips only its own flows (once). */
const switching = new Set<string>()
export const inSystemSwitch = (agent: string) => switching.has(agent)

/** On since Agents' `setStatusInRequest` (28 Nov): Make it live on one part, by a person's own tap, switches every part on. */
export const SIBLINGS_SWITCH = true
type Op = { self: () => Promise<string[]>; on: (agent: string) => Promise<{ changed: boolean; refused: string[] }>; off: (agent: string) => Promise<string | null> }
/** Every part on, or back as each was (`togetherTo("live", ...)`). */
export const liveTogether = (parts: Pick<Part, "n" | "agent" | "say">[], n: number, o: Op) => togetherTo("live", parts, n, o)
/** Every part to `status` (live or paused), or back as each was. `on(agent)` switches a part and says whether it changed
 *  anything (a part already in that state did not) and its refusals; `off(agent)` puts back a part this call changed,
 *  answering words when that was refused (the part is then still in the new state); `self` switches this part's own flows.
 *  The other parts go first, then this one. Any refusal or throw puts back only the parts this call changed (Opus review,
 *  28 Nov: an already-live part was paused by a failed Make it live), and a refused put-back is said, never swallowed. A
 *  part already inside a system switch only runs `self` (the nested onStatus of a sibling). Going live is refused while a
 *  part is unbuilt; a pause never is (step 6: pausing acts on every part that runs). */
export async function togetherTo(status: "live" | "paused", parts: Pick<Part, "n" | "agent" | "say">[], n: number, o: Op): Promise<string[]> {
  const me = parts.find(p => p.n === n)
  if (me?.agent && switching.has(me.agent)) return o.self()
  if (status === "live") { const refusal = unbuiltRefusal(parts, n); if (refusal) throw new Error(refusal) }
  const others = parts.filter(p => p.n !== n && p.agent) as (Pick<Part, "n" | "say"> & { agent: string })[]
  const mine = [me?.agent, ...others.map(p => p.agent)].filter((x): x is string => !!x)
  const name = (p: Pick<Part, "n" | "say">) => p.say || `part ${p.n}`
  const still = status === "live" ? "is still running" : "is still paused"
  for (const a of mine) switching.add(a)
  const changed: (Pick<Part, "n" | "say"> & { agent: string })[] = []
  const putBack = async () => {
    const stuck: string[] = []
    for (const p of [...changed].reverse()) {
      const why = await o.off(p.agent).catch(err => String((err as Error)?.message ?? err))
      if (why) stuck.push(`"${name(p)}" could not be switched back and ${still} (${why})`)
    }
    return stuck
  }
  const thrown = async (err: unknown): Promise<never> => {
    const stuck = await putBack()
    throw stuck.length ? new Error(`${(err as Error)?.message ?? err}; ${stuck.join("; ")}`) : err
  }
  try {
    for (const p of others) {
      let r: { changed: boolean; refused: string[] }
      try { r = await o.on(p.agent) } catch (err) { return await thrown(err) }
      if (r.refused.length) return [`"${name(p)}": ${r.refused[0]}`, ...(await putBack())]
      if (r.changed) changed.push(p)
    }
    let refused: string[]
    try { refused = await o.self() } catch (err) { return await thrown(err) }
    return refused.length ? [...refused, ...(await putBack())] : refused
  } finally { for (const a of mine) switching.delete(a) }
}

// ---------- step 6: whole-system actions (D359 call 1) ----------
/** Parts being deleted together right now, so a sibling's nested onDelete deletes only its own flows (no second cascade). */
const deleting = new Set<string>()
export const inSystemDelete = (agent: string) => deleting.has(agent)
/** A part goes back to unbuilt (Stop during Build it: Agents removes the half-built automation and reopens its draft). */
export const clearPartAgent = (system: string, n: number) =>
  db.prepare("UPDATE automations_system_part SET agent = NULL WHERE system = ? AND n = ?").run(system, n).changes === 1
/** The record's side of deleting one part, after its own flows are gone. Answers what could not be done, in words.
 *  - a sibling's nested delete (inside a cascade): nothing, the cascade keeps the record;
 *  - a half-built one (`building`, Stop during Build it): the part goes back to unbuilt, its draft stays in the record;
 *  - no person in the request (an app clean-up, a timer): only this part leaves the record, the others stay (a later part
 *    waiting on it then reads it as gone, step 2);
 *  - a person's own tap: every other part with an automation is deleted through `del` (Agents' own delete, whose nested
 *    onDelete lands in the first case), each one gone (or already gone) leaves the record, then this part. A delete cannot
 *    be undone, so one that throws never stops the rest: it is said, and its part stays in the record pointing at what
 *    still exists. Parts with no automation yet (an open plan) leave the record too once every other part is gone. */
export async function deleteTogether(sys: System, agent: string, o: { person: boolean; building: boolean; del: (agent: string) => Promise<boolean>; stuck?: (agent: string, name: string) => void }): Promise<string[]> {
  const me = sys.parts.find(p => p.agent === agent)
  if (!me || deleting.has(agent)) return []
  if (o.building) { clearPartAgent(sys.id, me.n); return [] }
  if (!o.person) { dropPart(sys.id, me.n); return [] }
  const others = sys.parts.filter(p => p.n !== me.n && p.agent) as (Part & { agent: string })[]
  const mine = [agent, ...others.map(p => p.agent)]
  for (const a of mine) deleting.add(a)
  const errors: string[] = []
  try {
    for (const p of others) {
      try { await o.del(p.agent); dropPart(sys.id, p.n) } catch (err) { errors.push(`"${p.say || `part ${p.n}`}" could not be deleted (${String((err as Error)?.message ?? err).slice(0, 160)})`); o.stuck?.(p.agent, p.say || `part ${p.n}`) }
    }
    dropPart(sys.id, me.n)
    if (!errors.length) for (const p of partsOf(sys.id)) dropPart(sys.id, p.n)
  } finally { for (const a of mine) deleting.delete(a) }
  return errors
}
/** Whether one tap acts on every part: a part of a system, a person's own tap, not a sibling's nested call. Pure. */
export const switchesTogether = (o: { part: boolean; person: boolean; nested: boolean }, on = SIBLINGS_SWITCH) => on && o.part && o.person && !o.nested
/** For a change build of a built part (step 6): `Words.system`, so write_plan keeps what is shared. Empty when not a part
 *  or when systems are off. */
export function partOfAgent(agent: string, on = systemsOn()): { system?: { id: string; n: number } } {
  const sys = on ? systemOfAgent(agent) : null, p = sys?.parts.find(x => x.agent === agent)
  return sys && p ? { system: { id: sys.id, n: p.n } } : {}
}
/** What the person reads before Pause or Delete on a part: the other parts, by name, that the tap acts on too. */
export const worksWithWords = (names: string[]) =>
  names.length ? `Works with ${names.map(x => `"${x}"`).join(" and ")}: pausing or deleting this does the same to ${names.length > 1 ? "them" : "it"}.` : null

/** A later step of the same app in one build comes with the person's earlier pick as its suggestion (P135, 28 Nov: a header
 *  check added a second Google Sheets step, and its card asked again for the sheet they had just picked). A field with no
 *  suggestion takes the earlier answer of a card of the same app whose field is the same key (any case) or the same kind of
 *  thing (`conceptOf`: file, tab, channel, list). Only a suggestion: still theirs to change. Not for a card answered by
 *  itself (an earlier answer of the very same step stays as the "asked again" path keeps it). */
export function earlierPicks(cards: SetupCard[], setup: Pick<Setup, "cards" | "answers"> | null | undefined): SetupCard[] {
  if (!setup?.answers) return cards
  const had = setup.cards.flatMap((c, i) => Object.entries(setup.answers?.[String(i)] ?? {}).map(([key, a]) => ({ app: c.app, step: c.step, key, a })))
  if (!had.length) return cards
  return cards.map(c => ({ ...c, fields: c.fields.map(f => {
    if (f.suggest || f.kind === "multi") return f
    const k = conceptOf(f.key)
    const e = had.find(h => h.app === c.app && h.step !== c.step && (same(h.key, f.key) || (k && conceptOf(h.key) === k)))
    return e && e.a && e.a.value !== undefined && !(typeof e.a.value === "object" && e.a.value && "new" in (e.a.value as object)) ? { ...f, suggest: e.a } : f
  }) }))
}

/** Whether a status change acts on the whole system (step 6): systems on, and the status asked is the one it goes to. A
 *  resume held for credits (asked live, kept paused, D214) never does; the credits hold itself never reaches onStatus. */
export const actsOnSystem = (to: string, status: string, on = systemsOn()) => on && to === status
/** The parts one tap switches (step 6): going live, every part (unbuilt ones are refused before); pausing, this part and
 *  the others that run now (a paused or draft one is left as it is). */
export function partsToSwitch<P extends Pick<Part, "n" | "agent">>(to: string, parts: P[], me: number, statusOf: (agent: string) => string | undefined): P[] {
  return to === "live" ? parts : parts.filter(p => p.n === me || (!!p.agent && statusOf(p.agent) === "live"))
}
/** After a part's own flows are deleted (step 6): its system's other parts go too by a person's tap (`deleteTogether`).
 *  Never throws. A part that could not be deleted is said in Activity and on its own card (its not-live note: still
 *  running, delete it from its page), so the person sees it where they look next (Opus review, 28 Nov). */
export async function afterPartDeleted(a: { id: string; name: string; status: string }, d: { on?: boolean; person: boolean; del: (agent: string) => Promise<boolean>; receipt: (r: { agent: string; what: string; ok: boolean }) => void; notLive: (agent: string, why: string | null) => void }): Promise<string[]> {
  const sys = (d.on ?? systemsOn()) ? systemOfAgent(a.id) : null
  if (!sys) return []
  const stuck: { agent: string; name: string }[] = []
  const errors = await deleteTogether(sys, a.id, { person: d.person, building: a.status === "building", del: d.del, stuck: (agent, name) => stuck.push({ agent, name }) }).catch(err => [String((err as Error)?.message ?? err)])
  for (const s of stuck) { try { d.notLive(s.agent, `Not deleted with "${a.name}": it is still running. Delete it from its page.`) } catch { /* the receipt still says it */ } }
  if (!errors.length) return []
  console.error(`[automations] deleting ${a.id} with its system ${sys.id}: ${errors.join("; ")}`)
  try { d.receipt({ agent: "50agents", what: `Deleted "${a.name}", but what works with it is not all gone: ${errors.join("; ")}. Delete it from its page.`.slice(0, 600), ok: false }) } catch { /* logged above */ }
  return errors
}

/** A part drafted again (Captain's `replaces`): the part follows the new draft (`followReplacement`), and the new build
 *  gets `Words.system` only when that part waits on another one (live test, 29 Nov: the first part, drafted again after its
 *  test-entry question, got `Words.system` too, waited on nothing and asked "the first automation… was dropped"). */
export function systemAfterReplace(oldDraft: string, newDraft: string): { id: string; n: number } | null {
  const moved = followReplacement(oldDraft, newDraft)
  return moved && waitsOn(moved.id, moved.n) ? moved : null
}
