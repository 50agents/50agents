// Seasoned builder ("if there was an empty form, it could have asked the user to make an entry or handled it
// itself - doesnt mean we enter in a loop and waste credits"). Three general rules, for any start and any app:
//  1. no real entry but a known shape (questions it made, a sheet's columns, the event's fields): test on a made-up entry in
//     that shape and say so (`madeUpShape`);
//  2. only the person can give it (an entry, a value, a choice): ask one plain question with taps, at once (`stuckQuestion`);
//  3. a guard in code: two turns in a row with no new fact or plan change, or the same blocker back, stops and asks (`Gauge`).
import { createHash } from "node:crypto"

const hash = (v: unknown) => createHash("sha1").update(typeof v === "string" ? v : JSON.stringify(v) ?? "").digest("hex").slice(0, 12)

/** What a build knows that counts as progress: what it read, made, set up and planned (never the say line or the cost). */
export type Known = { fields?: Record<string, unknown>; eventFields?: Record<string, unknown>; events?: Record<string, { real: boolean }>; made?: { app: string; name: string }[]; setup?: { cards?: unknown[]; answers?: unknown } | null; plan?: unknown; drafted?: unknown; apps?: Record<string, unknown> }
export function factKeys(m: Known): Set<string> {
  const out = new Set<string>()
  for (const k of Object.keys(m.fields ?? {})) out.add(`field:${k}`)
  for (const k of Object.keys(m.eventFields ?? {})) out.add(`event-field:${k}`)
  for (const [k, e] of Object.entries(m.events ?? {})) out.add(`event:${k}:${e.real ? "real" : "shape"}`)
  for (const x of m.made ?? []) out.add(`made:${x.app}:${x.name}`)
  for (const k of Object.keys(m.apps ?? {})) out.add(`app:${k}`)
  if (m.setup?.cards) out.add(`setup:${hash(m.setup.cards)}:${m.setup.answers ? "answered" : "open"}`)
  if (m.plan) out.add(`plan:${hash(m.plan)}`)
  if (m.drafted) out.add(`drafted:${hash(m.drafted)}`)
  return out
}

/** A blocker's words reduced to what it is about, so "no test submission yet" and "the form has no test submission" match. */
const STOP = new Set("a an the is are was be been has have had it its this that there no not yet any of to in on for and or with so but from as at by can cannot can't could i we you".split(" "))
export const blockerWords = (s: string) => new Set(s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(w => w.length > 2 && !STOP.has(w)).map(w => w.replace(/(ions?|s)$/, "")))
export function sameBlocker(a: string, b: string): boolean {
  const x = blockerWords(a), y = blockerWords(b)
  if (!x.size || !y.size) return false
  const both = [...x].filter(w => y.has(w)).length
  return both / Math.min(x.size, y.size) >= 0.6
}

/** The guard's state, kept in the build's memo (so a restart or the person's answers carry it). */
export type Gauge = { seen: string[]; still: number; blockers: string[] }
export const STILL_TURNS = 2
/** One turn's verdict: what it added, and whether the build must stop and ask. `answers` are the turn's tool answers. */
export function measure(g: Gauge, before: Set<string>, after: Set<string>, answers: unknown[], blocked?: string): { stuck: null | "still" | "blocker"; blocker?: string } {
  const added = [...after].some(k => !before.has(k))
  const fresh = answers.map(hash).filter(h => !g.seen.includes(h))
  g.seen = [...g.seen, ...fresh].slice(-200)
  g.still = added || fresh.length ? 0 : g.still + 1
  const b = (blocked ?? "").trim().slice(0, 300)
  if (b) {
    const again = g.blockers.find(x => sameBlocker(x, b))
    g.blockers = [...g.blockers, b].slice(-8)
    if (again) return { stuck: "blocker", blocker: b }
  }
  return g.still >= STILL_TURNS ? { stuck: "still" } : { stuck: null }
}

/** Past this many credits a build with no plan that passed gets one last turn (`lastCall`), then ends asking (P201: C04 on
 *  v449 went 16 turns and 308 credits without one test). Not a hard cut at 150: right plans tested past it (D01 passed its
 *  second test at 154, B05 its first at 167, 10 Dec), and the last turn lets such a test run. */
export const STUCK_CREDITS = 150
/** True when the build has spent past `STUCK_CREDITS` with no plan that passed (its spend as the budget check last read it). */
export function lastCall(m: { spentSeen?: number; plan?: unknown; ok?: boolean }): boolean {
  return !(m.plan && m.ok) && (m.spentSeen ?? 0) >= STUCK_CREDITS
}
/** Why a build must ask now: nothing new twice, the same blocker, or past `STUCK_CREDITS`. */
export type AskWhy = "still" | "blocker" | "spend"
/** On the turn the guard asks for a question: may a write_plan run too? With v2 on, or on the credits' last call (so a right
 *  plan past 150, like B05's first test at 167, still gets its test). Any other call ends the build asking. */
export const writeLetThrough = (why: AskWhy, v2: boolean, tools: string[]) => (v2 || why === "spend") && tools.includes("write_plan")
/** After that turn: a plan let through that did not pass ends the build asking (v1's own guard ends only by its next turn). */
export const endsAfterLastTurn = (why: AskWhy, v2: boolean) => v2 || why === "spend"
/** What the builder is told on the turn it must ask instead (one more turn, ask_person only; past the credits, write_plan too). */
export function askNowWords(why: AskWhy, blocker?: string): string {
  if (why === "spend") return `This build has used ${STUCK_CREDITS} credits without a plan that passed its test, so this is your last turn. Call write_plan now with what you have, so it is tested; if a value only the person can give is missing, call ask_person instead, alone, with one plain question and "options" they can tap. Any other call ends the build with a question of ours.`
  const what = why === "blocker" ? `The same thing stopped you again: "${blocker}".` : `Your last ${STILL_TURNS} turns found nothing new and changed nothing in the plan.`
  return `${what} Stop working on it. If a made-up entry in a shape you know (questions you made, a sheet's columns, the event's fields) would let you finish, that is not a blocker: write_plan now and say the test used a made-up entry. Otherwise call ask_person now, alone: one plain question about the one thing only the person can give, with "options" they can tap (for a missing entry: "${SENT_ONE}" and "${MADE_UP}"). Any other call ends the build with a question of ours.`
}
export const SENT_ONE = "I sent a test entry, carry on"
export const MADE_UP = "Use a made-up entry"
/** The tap that asks for new words: it goes to Captain (the others carry the same build on, P151). */
export const CHANGE = "Change what it should do"
/** Our own question when the builder would not ask: plain, with taps, and never another turn. */
export function stuckQuestion(blocker: string | undefined, say: string | undefined): { question: string; options: string[] } {
  const about = (blocker || say || "").replace(/\s+/g, " ").trim().replace(/[.:;,]+$/, "").slice(0, 160)
  const entry = /\b(entry|entries|submission|response|row|event|sample|record|answer)s?\b/i.test(about)
  return {
    question: about ? `I'm stuck: ${about.charAt(0).toLowerCase()}${about.slice(1)}. How should I go on?` : "I'm stuck and stopped rather than keep spending. How should I go on?",
    options: entry ? [SENT_ONE, MADE_UP, CHANGE] : ["Carry on with what you have", CHANGE],
  }
}

/** A made-up entry's shape from the field names the builder knows (no real entry and no example from viaSocket): each name
 *  a key, empty, so steps read event.<name>. Null when no names are known: that is the person's to give. */
export function madeUpShape(names: unknown, entry?: Record<string, string> | null): Record<string, string> | null {
  const cols = [...new Set((Array.isArray(names) ? names : []).map(x => String(x ?? "").trim()).filter(Boolean))].slice(0, 40)
  return cols.length ? Object.fromEntries(cols.map(c => [c, entry?.[c] ?? `(made-up ${c})`])) : null
}
/** An entry with nothing real to read (P151): no text at all, or only viaSocket's sample words ("This is the sample response
 *  of original data"), ids, dates and numbers. A test on it proves nothing, so the builder writes an entry first. */
export function isHollow(x: unknown): boolean {
  if (x == null) return true
  const words: string[] = []
  const walk = (v: unknown, d: number) => { if (words.length > 400 || d > 6) return; if (typeof v === "string") words.push(v); else if (v && typeof v === "object") for (const y of Object.values(v as object)) walk(y, d + 1) }
  walk(x, 0)
  const real = words.filter(w => { const t = w.trim(); return t && !/\bsample\b/i.test(t) && !/^\(made-up [^)]*\)$/.test(t) && /[a-z]{3,}/i.test(t) && !/^[\w-]*\d[\w-]*$/.test(t) })
  return !real.length
}
/** The builder's own made-up entry (P151): field to a short realistic value, strings only, at most 40, each cut to 500. */
export function entryOf(x: unknown): Record<string, string> | null {
  if (!x || typeof x !== "object" || Array.isArray(x)) return null
  const out = Object.entries(x as Record<string, unknown>).filter(([k, v]) => k.trim() && (typeof v === "string" || typeof v === "number" || typeof v === "boolean")).slice(0, 40)
  return out.length ? Object.fromEntries(out.map(([k, v]) => [k.trim().slice(0, 120), String(v).slice(0, 500)])) : null
}
/** The empty slot where an entry's own fields go in viaSocket's sample of an event: a key holding an empty object, such as
 *  Typeform's `Answers: {}` for a form with no questions yet (read live 27 Nov); one whose name says it holds the entry
 *  first. Null when there is none (the fields then sit at the top, as a form-link entry's do). */
export function entrySlot(shape: Record<string, unknown>): string | null {
  const empty = Object.keys(shape).filter(k => { const v = shape[k]; return !!v && typeof v === "object" && !Array.isArray(v) && !Object.keys(v as object).length })
  return empty.find(k => /answer|field|value|response|input|data|properties/i.test(k)) ?? (empty.length === 1 ? empty[0] : null)
}
/** viaSocket's sample or example of an event, with the named fields it lacks added as made-up values (a new Typeform
 *  form's sample has no answers, 27 Nov: the test saw none and asked again). They go where the entry's fields live: inside
 *  its empty slot (`entrySlot`), else at the top. Keys it already has (any case) stay as they are. */
export function withNamed(shape: Record<string, unknown>, names: unknown, entry?: Record<string, string> | null): Record<string, unknown> {
  const add = madeUpShape(names, entry) ?? {}, slot = entrySlot(shape)
  if (slot && Object.keys(add).length) return { ...shape, [slot]: add }
  const have = new Set(Object.keys(shape).map(k => k.toLowerCase()))
  return { ...shape, ...Object.fromEntries(Object.entries(add).filter(([k]) => !have.has(k.toLowerCase()))) }
}

/** An app's error answered in place of an event (Typeform's sample call, 27 Nov: `{"message": "Request failed with status
 *  code 404", "status": 404, "code": "ERR_BAD_REQUEST"}` was kept as a real event, so no made-up entry was ever used). */
export function isErrorAnswer(x: unknown): boolean {
  if (!x || typeof x !== "object" || Array.isArray(x)) return false
  const o = x as Record<string, unknown>, keys = Object.keys(o)
  const status = Number(o.status ?? o.statusCode)
  const failed = (status >= 400 && status < 600) || /^ERR_/.test(String(o.code ?? "")) || /request failed|not found|unauthori[sz]ed|forbidden/i.test(String(o.message ?? o.error ?? ""))
  return failed && keys.every(k => /^(message|status|statusCode|code|error|originalError|errors?|description|name|stack)$/.test(k))
}
/** An app's "nothing here yet" answered in place of an event: viaSocket's Google Forms with no responses answers
 *  `{"Hint": "No responses found. Please submit the form to generate data."}` (bench, 9 Dec: kept as a real event, so B01,
 *  B02 and D06 planned against event.Hint, were refused and spent 3 to 4 turns before asking). Its words, or null. */
export function noEntryWords(x: unknown): string | null {
  if (!x || typeof x !== "object" || Array.isArray(x)) return null
  const o = x as Record<string, unknown>, keys = Object.keys(o)
  if (!keys.length || keys.length > 3 || !keys.every(k => /^(hint|message|msg|info|note|detail|details|status|success|hasfound)$/i.test(k))) return null
  const text = keys.map(k => o[k]).filter((v): v is string => typeof v === "string").join(" ")
  return /\b(no|zero) (responses?|records?|data|entries|entry|items?|rows?|events?|submissions?|results?)\b|submit the form|to generate data|nothing (found|yet)/i.test(text) ? text.slice(0, 160) : null
}
/** A name with case, spaces and punctuation set aside ("Receipt link", "Receipt_link" and "receipt-link" are one). */
export const bareName = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, "")
/** The names an app showed in one of this build's reads (its keys and short texts, such as a form's question titles), bare,
 *  added to `into`, 400 at most. Pure. */
export function namesIn(x: unknown, into: string[] = []): string[] {
  const out = new Set(into)
  const walk = (v: unknown, depth: number) => {
    if (out.size >= 400 || depth > 6 || v == null) return
    if (typeof v === "string") { if (v.length <= 120 && bareName(v)) out.add(bareName(v)); return }
    if (typeof v !== "object") return
    if (Array.isArray(v)) { for (const x of v.slice(0, 50)) walk(x, depth + 1); return }
    for (const [k, x] of Object.entries(v)) { if (bareName(k)) out.add(bareName(k)); walk(x, depth + 1) }
  }
  walk(x, 0)
  return [...out].slice(0, 400)
}
/** The fields the builder named that a real entry lacks, kept as empty (null) so a step can read them and a test can check
 *  them (D403, 9 Dec: Google Forms leaves an unanswered optional question out of the response, so B01's "missing receipt"
 *  check was refused as not in the real event and it went 12 turns). Only on a flat entry (each value plain), in the entry's
 *  own key style (Google Forms: "Receipt link" is Receipt_link, "Amount (INR)" is Amount__INR_), never for a name the entry
 *  already has once case, spaces and punctuation are set aside, and **only a name the app itself showed in this build**
 *  (`seen`, from its reads: a form's question titles), so a misread name ("Receipt" for "Receipt link", a question the form
 *  does not have) is never an always-empty field that sends every run down its empty branch (manager's review, 9 Dec);
 *  those come back in `unknown`. Pure. */
export function withLacking(real: unknown, named: string[], seen: string[] = []): { event: unknown; added: string[]; unknown: string[] } {
  const none = { event: real, added: [] as string[], unknown: [] as string[] }
  if (!real || typeof real !== "object" || Array.isArray(real) || !named.length) return none
  const o = real as Record<string, unknown>, keys = Object.keys(o)
  const flat = keys.every(k => { const v = o[k]; return v === null || typeof v !== "object" || (Array.isArray(v) && v.every(x => x === null || typeof x !== "object")) })
  if (!flat || !keys.length) return none
  const underscored = keys.every(k => /^[A-Za-z0-9_]+$/.test(k)) && keys.some(k => k.includes("_"))
  const have = new Set(keys.map(bareName)), known = new Set(seen), added: string[] = [], unknown: string[] = []
  for (const n of named.map(String).filter(Boolean).slice(0, 20)) {
    const key = underscored ? n.replace(/[^A-Za-z0-9]/g, "_") : n
    if (!bareName(key) || have.has(bareName(key))) continue
    have.add(bareName(key))
    if (known.has(bareName(n))) added.push(key)
    else unknown.push(n)
  }
  return { event: added.length ? { ...o, ...Object.fromEntries(added.map(k => [k, null])) } : real, added, unknown }
}
/** What the builder is told when its start has no entry yet and it named no fields: the entry's fields are the person's own
 *  (a form's questions), so neither the placeholder nor viaSocket's example of some other form is planned from. */
export const NO_ENTRY_SAY = "No entry yet, and its fields are the person's own (a form's questions), so do not plan from this answer or from an example. If you know them (you made it, or the person listed its questions), call real_event again with them in \"fields\". Otherwise ask the person now for one test entry with ask_person (its taps let them send one or use a made-up entry); do not write a plan first."
/** Taps for a question the builder asked without any: a missing entry gets the two ways on; anything else is a free answer. */
export function tapsFor(question: string): string[] {
  return /\b(entry|entries|submission|submit|response|test request|answer the form|fill (in|out))\b/i.test(question) ? [SENT_ONE, MADE_UP] : []
}
