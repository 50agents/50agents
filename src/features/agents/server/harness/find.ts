// The AI agent harness, H3: find_action gives the right action and its fields in one call (agents-harness.md, "Act").
// Before, every run spent two calls (app_actions, then action_inputs) before it could do anything, and viaSocket's AI now
// allows only 3 tool calls in a message (standup 16). This picks the action that best matches what the agent wants, from
// the app's own list, and returns it with its fields, its tips and the closest others. No AI: words against the catalogue.

import { STATE_TIP } from "@/features/tasks/tips"

export type Action = { key: string; name?: string; description?: string; asks_first?: boolean }

const STOP = new Set(["the", "and", "for", "with", "from", "into", "that", "this", "them", "each", "every", "all", "any", "one", "new", "my", "our", "your", "a", "an", "to", "of", "in", "on", "by", "it", "is", "be"])
const SAME: Record<string, string> = { read: "search", fetch: "get", look: "search", find: "search", reply: "reply", answer: "reply", mail: "email", emails: "email", message: "email", messages: "email", draft: "draft", drafts: "draft", label: "label", labels: "label", mark: "modify", unread: "search", inbox: "search", write: "send", sheet: "row", rows: "row", graph: "chart", plot: "chart", picture: "image", photo: "image", logo: "image" }
// folded before and after the plural "s" comes off (P190: "List_all_Mails" read as "mail", never "email", and "Reads" never as a read)
export const words = (s: string) => s.toLowerCase().replace(/[_\-]+/g, " ").split(/[^a-z0-9]+/).filter(w => w.length > 1 && !STOP.has(w)).map(w => SAME[w] ?? SAME[w.replace(/s$/, "")] ?? w.replace(/s$/, ""))

/** The words as said, before SAME folds them ("read" and "find" stay apart); the same split as `words`, so indexes match. */
const said = (s: string) => s.toLowerCase().replace(/[_\-]+/g, " ").split(/[^a-z0-9]+/).filter(w => w.length > 1 && !STOP.has(w)).map(w => w.replace(/s$/, ""))
const fold = (w: string) => SAME[w] ?? w

// P190 (9 Dec, the P189 walk): "Read all customer rows" ranked Find_Subsheet, Clear_Spreadsheet_Row, Lookup_Spreadsheet_Rows,
// then List_Rows_in_Sheet: read and find both fold to "search", the verb counted twice (as a word and as the verb), and ties
// keep the app's order. The run called the lookup with no value and read the 3-row sheet as empty. Now the ask's intent counts.
const READS = new Set(["read", "get", "list", "search", "find", "fetch", "look", "lookup", "show", "check", "see", "count", "view", "retrieve", "pull", "load", "scan", "review", "query", "summarize", "summarise"])
const WRITES = new Set(["add", "create", "send", "post", "update", "upsert", "delete", "remove", "clear", "insert", "write", "set", "move", "archive", "reply", "label", "mark", "upload", "copy", "rename", "invite", "format", "append", "edit", "change", "draft", "save", "forward", "share", "publish", "tag", "assign", "duplicate", "merge", "cancel", "close", "refund", "pay", "charge", "book", "trash", "modify", "replace", "hide", "unhide", "protect", "resize", "submit", "approve", "reject", "enable", "disable", "fill", "apply", "attach", "star", "unstar", "schedule"])
/** Key verbs that change something but, said in an ask, are things ("read the latest messages"): Slack's Message_Private_Channel. */
const KEY_WRITES = new Set(["message", "notify", "make"])
/** A word that makes an action a change wherever it is in the key (Find_Or_Create_Record, Permanently_Delete_Spreadsheet). */
const WRITE_ANY = new Set(["create", "delete", "update", "upsert", "send", "remove", "clear", "insert", "append", "trash", "archive"])
const LISTS = new Set(["list"]), FILTERS = new Set(["lookup", "find", "search", "query", "filter", "match"]), GETS = new Set(["get", "read", "fetch", "retrieve"])
const VERBS = new Set([...READS, ...WRITES, ...FILTERS])
/** Short words that name no thing ("mark as read": "as" is "a" once its "s" is off). */
const FILLER = new Set(["a", "at", "up", "or", "if", "so", "me", "us", "do", "not", "no", "now", "just", "also", "then", "please"])
/** Whether an ask names a thing (rows, emails), not only what to do ("mark as read"). */
const namesThing = (w: string[]) => w.some(x => !VERBS.has(x) && !VERBS.has(fold(x)) && !FILLER.has(x))
/** All of something: "all", "every", or plural rows with no number in the ask ("get the customer rows"). */
const ALL = /\b(all|every|each|whole|entire|everything|everyone|full)\b/
const MANY = /\b(rows|records|entries|items)\b/
/** Only what matches: a condition, a state, a time window, an address or a quoted value. */
const NARROW = /\b(where|whose|match|matches|matching|filter|filtered|lookup|look up|unread|starred|unpaid|overdue|containing|contains|since|today|yesterday|week|month|hour|between|before|after|older|newer)\b|@|"[^"]+"/

/** What an ask means: it reads (a read verb), only reads (and asks no change), all of something, or only what matches. */
export function intentOf(what: string) {
  const w = said(what), t = what.toLowerCase()
  const reads = w.some(x => READS.has(x)), narrow = NARROW.test(t)
  return { reads, read: reads && !w.some(x => WRITES.has(x)), narrow, all: !narrow && (ALL.test(t) || (MANY.test(t) && !/\d/.test(t))) }
}
/** An action that changes something: its key's verb is a change, or its key names one anywhere. */
export function isWriteAction(key: string) { const w = said(key); return WRITES.has(w[0] ?? "") || KEY_WRITES.has(w[0] ?? "") || w.some(x => WRITE_ANY.has(x)) }

/** The actions ranked against what the agent wants. The action's verb (its key's first word, when it is one) is scored once,
 *  on its own: the same verb as asked counts most, a folded one ("read" for Search_…) less and only when the action is about
 *  a thing asked for (rows, not a tab); the rest of the key and name count twice per word wanted, the description once. An
 *  ask that reads: "all" prefers a list over a filter (a filter with no value finds nothing) and a condition prefers a
 *  filter; one that only reads never ranks a change above a read. A key with no verb (a start: New_Email_Arrives) is scored
 *  as before. Ties keep the app's order. */
export function rank(actions: Action[], what: string): Action[] {
  const want = new Set(words(what))
  if (!want.size) return actions
  const asked = new Set(said(what)), intent = intentOf(what), thing = namesThing([...asked])
  const score = (a: Action) => {
    const key = said(a.key), name = said(a.name ?? ""), verb = VERBS.has(key[0] ?? "") ? key[0] : null
    const keyW = words(a.key), nameW = words(a.name ?? "")
    const head = new Set(verb ? [...keyW.slice(1), ...(name[0] === verb ? nameW.slice(1) : nameW)] : [...keyW, ...nameW]), body = new Set(words(a.description ?? ""))
    let n = 0
    for (const w of want) n += head.has(w) ? 2 : body.has(w) ? 1 : 0
    if (!verb) return n + (keyW[0] && want.has(keyW[0]) ? 3 : 0)
    const noun = !thing || [...head].some(w => want.has(w)) // the action is about the thing asked for (rows), not another (a tab)
    let v = asked.has(verb) ? 3 : noun && want.has(fold(verb)) ? 2 : 0
    if (intent.reads) {
      if (intent.narrow && FILTERS.has(verb)) v = noun ? Math.max(v, 3) + 2 : v
      else if (intent.all && (LISTS.has(verb) || /(^|_)all(_|$)/i.test(a.key))) v = noun ? Math.max(v, 3) + 2 : v
      else if (intent.all && FILTERS.has(verb)) v = 0
      else if (!v && noun && GETS.has(verb)) v = 1
    }
    return n + v
  }
  const later = (a: Action) => intent.read && isWriteAction(a.key)
  return actions.map((a, i) => ({ a, i, s: score(a), w: later(a) })).sort((x, y) => Number(x.w) - Number(y.w) || y.s - x.s || x.i - y.i).map(x => x.a)
}

// P190's second half: a filter called with no value answers an empty list with status done, which the run read as "the sheet
// is empty". A filter action (its key says lookup or filter) whose inputs hold a filter part but no value to match is refused
// before it is sent, and one that found nothing says how to read everything.
const FILTER_ACTION = /(^|_)(lookup|look_up|filter|filtered)(_|$)/i
const VALUE_KEY = /value|query|keyword|term|condition|criteria|ai_search|search_text|^q$|^search$|^text$/i
const SETTING_KEY = /type|column|is_last|row_count|count|return|sort|order|offset|limit|page|mode/i
const FILTER_PART = /filter|lookup|search|criteria|condition|query/i
const leaves = (x: unknown, path = "", out: [string, unknown][] = [], depth = 0): [string, unknown][] => {
  if (x && typeof x === "object" && !Array.isArray(x) && depth < 4) { for (const [k, v] of Object.entries(x as Record<string, unknown>)) leaves(v, path ? `${path}.${k}` : k, out, depth + 1) }
  else out.push([path, x])
  return out
}
const filled = (v: unknown) => typeof v === "number" || (typeof v === "string" && v.trim() !== "") || (Array.isArray(v) && v.some(filled))
/** Whether a run_action body calls a filter action. */
export const isFilterCall = (body: string) => { try { return FILTER_ACTION.test(String((JSON.parse(body) as { action?: unknown }).action ?? "")) } catch { return false } }
/** The refusal for a filter action called with no value to match (its inputs hold a filter part, and every value is empty), or
 *  null when it has one or we cannot tell (no filter part at all: a lookup by an email field is left to the app). */
export function filterWithoutValue(body: string): string | null {
  let b: { app?: unknown; action?: unknown; inputs?: unknown }
  try { b = JSON.parse(body) } catch { return null }
  const action = String(b.action ?? "")
  if (!FILTER_ACTION.test(action)) return null
  let inputs = b.inputs
  if (typeof inputs === "string") { try { inputs = JSON.parse(inputs) } catch { return null } }
  const all = leaves(inputs ?? {})
  if (!all.some(([p]) => FILTER_PART.test(p))) return null
  const last = (p: string) => p.split(".").at(-1) ?? p
  if (all.some(([p, v]) => VALUE_KEY.test(last(p)) && !SETTING_KEY.test(last(p)) && filled(v))) return null
  return `Not made: ${action} finds only what matches a value, and none was given, so it would answer an empty list. To read every row or item, call find_action with what "list all rows" (or "list all <things>") and run that instead. To find some, give the value to match.`
}
/** Whether a tool's answer holds only empty lists (a filter that matched nothing), read through a JSON `result` string. */
export function emptyAnswer(answer: unknown): boolean {
  let v = answer
  if (v && typeof v === "object" && !Array.isArray(v) && "result" in (v as object)) v = (v as { result?: unknown }).result
  if (typeof v === "string") { try { v = JSON.parse(v) } catch { return false } }
  const lists: unknown[][] = []
  const look = (x: unknown, depth: number) => {
    if (Array.isArray(x)) { lists.push(x); return }
    if (x && typeof x === "object" && depth < 2) for (const y of Object.values(x as Record<string, unknown>)) look(y, depth + 1)
  }
  look(v, 0)
  return lists.length > 0 && lists.every(l => l.length === 0)
}
/** The trace note of a filter refused for having no value: the guard's, not the app's, so not a failure (like NOT_AGAIN). */
export const NO_VALUE = "not made: a filter with no value"
/** The trace note of a filter that matched nothing (the step worked). */
export const MATCHED_NOTHING = "matched nothing"
/** What a filter that matched nothing adds to its answer. */
export const FOUND_NOTHING = "This filter matched nothing. If you meant to read every row or item, call find_action with what \"list all rows\" (or \"list all <things>\") and run that instead; never report the place as empty from a filter."

// C1 round 2 (D336: "Yes, both"): find_action's answer is sent again on every later model round, for Captain and
// for AI agents, so it carries what the model needs to fill the fields and nothing twice. Measured over 70 answers in
// Captain's eval (25 Nov): about 4,200 characters, of which the JSON Schema's inputs were 2,500 (each field's label,
// "Example" twice, the id note) and tips 1,070 (every Gmail tip on every Gmail action).

type Prop = { type?: string; description?: string; enum?: unknown[]; properties?: Record<string, Prop>; required?: string[]; items?: Prop }
const MAIN_MAX = 160, OPTIONAL_MAX = 100, EXAMPLE_MAX = 80

/** One sentence-ish cut: whole sentences up to `max`, else words, with an ellipsis. */
export function cut(text: string, max: number) {
  const t = text.replace(/\s+/g, " ").trim()
  if (t.length <= max) return t
  const upto = t.slice(0, max + 1), end = Math.max(upto.lastIndexOf(". "), upto.lastIndexOf("; "))
  if (end > max * 0.5) return upto.slice(0, end + 1).replace(/;$/, ".")
  return `${upto.slice(0, max).replace(/[\s,;:]+\S*$/, "")}…`
}

/** A field's description, compacted: Tasks writes "Label — what it is — from <read>: … — An id … — Example: … — Only when: …".
 *  Kept: what it is (cut), where its value comes from, one example when the text has none, and every condition. */
export function shortDescription(d: string, max = MAIN_MAX, key = "") {
  const parts = d.split(" — ").map(x => x.trim()).filter(Boolean)
  if (parts.length < 2) return cut(d, max)
  const [label, ...rest] = parts
  const main: string[] = [], tail: string[] = []
  let example = "", id = false
  for (const p of rest) {
    if (/^Example:/i.test(p)) { if (!example) example = p.replace(/^Example:\s*/i, "") }
    else if (/^Only when:/i.test(p)) tail.push(p)
    else if (/^from [^:]+:/.test(p)) tail.push(p.slice(0, p.indexOf(":")))
    else if (/^An id from the user's account/i.test(p)) id = true
    else main.push(p)
  }
  let body = main.join(" ")
  const from = body.match(/\.?\s+(from [A-Z][^:]{2,60}):[^]*$/) // "… URL). from List Spreadsheets: the spreadsheet's id"
  // only a source that ends the text, outside brackets: "(from List Spreadsheets: …, or from Create a Spreadsheet: spreadsheetId)" stays whole
  const open = (t: string) => (t.match(/\(/g)?.length ?? 0) - (t.match(/\)/g)?.length ?? 0)
  if (from && open(body.slice(0, from.index)) === 0) { body = body.slice(0, from.index); tail.unshift(from[1]) }
  // the label stays when it says more than the key ("Enter Row Data" for column_name; eval S01 and T2 lost their way without it)
  const same = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, "")
  const named = body && same(label) !== same(key) ? `${label}. ` : ""
  let text = `${named}${cut(body || label, max)}`
  if (example && !/e\.g\.|example/i.test(text) && example.length <= EXAMPLE_MAX) text += ` Example: ${example}`
  if (id) tail.push("an id, not a name")
  return [text.replace(/[.;:,\s]+$/, ""), ...tail].join(". ")
}

/** What a field takes: its type (or its choices), `*` when required. */
// bare values (quotes inside a JSON string cost two characters each); a value with a space or a bar keeps its quotes
const choices = (e: unknown[]) => `one of ${e.map(v => typeof v === "string" && /^[^\s|"]+$/.test(v) ? v : JSON.stringify(v)).join(" | ")}`
const kindOf = (p: Prop, req: boolean) => {
  const t = p.enum ? choices(p.enum) : p.type === "array" ? `array of ${p.items?.enum ? `(${choices(p.items.enum)})` : p.items?.type ?? "any"}` : p.type ?? "any"
  return `${t}${req ? "*" : ""}`
}

/** The inputs as one line per field ("type*: what it is"); an object's or a list's own fields nest under it, "_" saying what it is. */
export function compactInputs(schema: unknown): unknown {
  const s = schema as Prop | null
  if (!s || typeof s !== "object" || !s.properties) return schema
  const walk = (props: Record<string, Prop>, required: string[] = []) => {
    const out: Record<string, unknown> = {}
    for (const [k, p] of Object.entries(props)) {
      const req = required.includes(k), line = `${kindOf(p, req)}: ${shortDescription(p.description ?? "", req ? MAIN_MAX : OPTIONAL_MAX, k)}`.replace(/: $/, "")
      const inner = p.properties && Object.keys(p.properties).length ? p : p.items?.properties && Object.keys(p.items.properties).length ? p.items : null
      out[k] = inner ? { _: line, ...walk(inner.properties!, inner.required) } : line
    }
    return out
  }
  return walk(s.properties, s.required)
}

/** The app's tips for this action. A tip that names none of the app's actions is for all of them and stays; a tip that
 *  names actions stays when it names this one or speaks of what this one does (its key's verb, "search" for
 *  Search_Email_Messages). Gmail's tips were 2,600 characters on every Gmail action: marking read on a search. */
export function tipsFor(tips: string[], all: Action[], chosen: Action) {
  const keys = all.map(a => a.key).filter(k => k.length > 3)
  const verb = chosen.key.split(/[_\s]+/)[0].toLowerCase()
  const speaks = verb.length > 3 ? new RegExp(`\\b${verb}`, "i") : null
  // Tasks' state tip (unread, open, paid is a filter, not a word) is about finding items; a write (add a row, post a message) has none to find
  const writes = /^(add|create|send|post|update|upload|insert|delete|remove|copy|invite|reply|set|rename|archive)/i.test(chosen.key)
  return tips.filter(t => {
    if (t === STATE_TIP) return !writes
    const named = keys.filter(k => t.includes(k))
    return !named.length || named.includes(chosen.key) || !!speaks?.test(t)
  })
}

/** What find_action answers, from app_actions' and action_inputs' answers (Tasks). `pick` is the action asked for by key, if any. */
export function answerOf(app: string, list: { actions?: Action[]; tips?: string[]; connected?: boolean; error?: string }, chosen: Action | undefined,
  inputs: { inputs?: unknown; tips?: string[]; error?: string } | null, others: Action[]) {
  if (list.error) return { ok: false, error: list.error }
  if (!chosen) return { ok: false, error: `${app} has no actions here.`, next: "Say in your work item that this app could not be used." }
  return {
    ok: !inputs?.error,
    app, action: chosen.key, name: chosen.name, asks_first: !!chosen.asks_first,
    ...(inputs?.error ? { error: inputs.error } : { inputs: compactInputs(inputs?.inputs) }),
    tips: tipsFor(inputs?.tips ?? list.tips ?? [], list.actions ?? [], chosen),
    others: others.map(o => o.key),
    next: `run_action with action "${chosen.key}" and these inputs (* required). Wrong action: find_action again with action set to one of others.`,
  }
}
