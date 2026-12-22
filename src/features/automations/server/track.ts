// The track (spec automations-ui, 19 Nov): one picture of an automation, the same while it is built, tested, live and in
// every run. A station per start and per step, each with its app (viaSocket's own name and icon), the data it hands on to
// later steps, its settings in words, and, once tested, what it did with the real item. Pure apart from `appsOf`.
import type { Plan, Step, Start, Value, Cond } from "./plan"
import { fixedOf, testsOf, isRead, webHostOf } from "./plan"
import type { TestResult } from "./testrun"
import { countOf } from "./trial"
import { toolWrites } from "./tool"

export type Mark = "app" | "ai" | "if" | "set" | "delay" | "clock" | "call" | "web"
export type AppRef = { slug: string; name: string; icon?: string; color?: string }
export type StationTest = { did: string; values?: { label: string; value: string }[]; found?: string; held?: { app: string; action: string; inputs: { label: string; value: string }[] }; error?: string }
export type Station = { key: string; mark: Mark; app?: AppRef; say: string; state: "todo" | "done"; passes: string[]; settings: { label: string; value: string }[]; asks?: boolean; /** a tool step: the tool's id and whether the person marked it their own service (set by the track route) */ tool?: string; own?: boolean; /** a step that adds, changes or sends (not a read): Setup's "What asks you first" */ writes?: boolean; test?: StationTest; today?: number; failedToday?: number }
export type Track = { /** what this build made for the person that needs a word (a form with no questions yet), with its link when known */ notes?: { text: string; href?: string; label?: string }[]; stations: Station[]; sample?: { title: string; sub: string; real?: boolean } | null; tested?: { real: boolean; ran: string[]; held: string[]; ok: boolean } | null }

const raw = (k: string) => k.split(".").at(-1)!.replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase()
/** A field or value name as a person reads it ("I dont want to show such technical text"): no unix, iso,
 *  id or json; "total results" is "how many in all". Exported for its test. */
export function words(k: string): string {
  const w = raw(k).replace(/^raw /, "").replace(/\b(markdown|html|plain|rich) (content|text|body)\b/, "message").replace(/\binternal ?date\b/, "received time").replace(/\b(first|last|full|company|display|user)name\b/, "$1 name").replace(/\bcreatedate\b/, "created").replace(/\bbody plain\b/, "text").replace(/\bsnippet\b/, "preview").replace(/\blifecyclestage\b/, "stage").replace(/\btotal ?results\b/, "how many in all").replace(/\bai query\b/, "search words").replace(/\buser ?id\b/, "user").replace(/\bmessage ?body\b/, "message").replace(/\burl\b/, "link").replace(/\b(unix|iso|utc|ms|json|ids?)\b/g, "").replace(/\s+/g, " ").trim()
  return w || raw(k)
}
const short = (v: unknown, n = 120) => { const t = typeof v === "string" ? v : JSON.stringify(v) ?? ""; return t.length > n ? `${t.slice(0, n)}…` : t }
const listWords = (x: unknown) => (Array.isArray(x) ? x.join(", ") : x === true ? "yes" : x === false ? "no" : String(x))
const valueWords = (v: Value) => (!v || typeof v !== "object" ? String(v ?? "") : "fixed" in v ? (v.json ? listWords(fixedOf(v)) : String(v.fixed)) : "from" in v ? `{${words(String(v.from))}}` : typeof v.text !== "string" ? short(v) : v.text.replace(/\{([^{}]+)\}/g, (_, p) => `{${words(p)}}`))
const OPS: Record<string, string> = { ends_with: "ends with", starts_with: "starts with", contains: "contains", equals: "is", is_true: "is yes", not_empty: "is not empty", greater_than: "is over", less_than: "is under" }
export const condWords = (c: Cond): string => ("all" in c ? c.all.map(condWords).join(" and ") : "any" in c ? c.any.map(condWords).join(" or ") : `${words(c.path)} ${c.not ? "not " : ""}${OPS[c.op] ?? c.op}${c.values?.length ? ` ${c.values.join(" or ")}` : ""}`)

/** What later steps read from each step (and from what came in, as "start"): the data the track shows between stations. */
export function passesOf(plan: Plan): Record<string, string[]> {
  const out: Record<string, Set<string>> = {}
  const add = (p: string) => { const [h, ...r] = p.split("."); if (!r.length || h === "item" || h === "window") return; (out[h === "event" ? "start" : h] ??= new Set()).add(words(r.join("."))) }
  const inValue = (v: Value) => ("from" in v ? add(v.from) : "text" in v ? [...v.text.matchAll(/\{([^{}]+)\}/g)].forEach(m => add(m[1].trim())) : undefined)
  for (const s of plan.steps) {
    if ("when" in s && s.when) testsOf(s.when).forEach(t => add(t.path))
    if ("each" in s && s.each) add(s.each.over)
    if (s.type === "ai") s.from.forEach(add)
    else if (s.type === "action") Object.values(s.fields).forEach(inValue)
    else if (s.type === "run" || s.type === "tool") Object.values(s.values ?? {}).forEach(inValue)
    else if (s.type === "api") inValue(s.url)
    else if (s.type === "filter") testsOf(s.cond).forEach(t => add(t.path))
    else if (s.type === "set") Object.values(s.values).forEach(c => { if ("fixed" in c || "from" in c || "text" in c) inValue(c as Value); else for (const v of Object.values(c)) if (typeof v === "string" && v.includes(".")) add(v) })
  }
  // our own bookkeeping fields are not data a person hands on (live check, 19 Nov: a chip read "failed")
  const OURS = new Set(["failed", "asks", "unsure", "why", "skipped", "error", "stop", "count", "body html", "html", "raw", "headers", "payload", "thread id", "history id", "label ids"])
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, [...v].filter(x => !OURS.has(x)).slice(0, 6)]))
}

/** Settings a person has no use for: paging, modes and switches left at off, the bot's look. */
const HIDDEN = /^(pagination\.|bot_details\.)|(^|\.)(search_mode|isScheduledMessage|schedule_type|customIcon|icon_type|messageType|column_key)$/
const OFF = (v: Value) => "fixed" in v && /^(|false|no|null|\[\])$/i.test(String(v.fixed).trim())
/** Whether a value is for a person to read (task 5, live tests 21 Nov: "user U0CJSABDQR4", "custom icon false", "is
 *  scheduled message no", "column key true", "PICK" were shown): never an id, a yes or no setting, an app's own switch or a
 *  placeholder. Any app; one rule for the plan, the test and the runs. */
export function forPerson(key: string, value: unknown): boolean {
  // a number reads like any value: a unix time or an id is still an id (round, 21 Nov: "start: 1795179600")
  const k = raw(key), v = typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : value
  if (v === null || v === undefined || v === "" || typeof v === "boolean") return false
  if (/^(bot|icon|emoji|unfurl|scheduled|custom icon|thread ts|ts|column key|format|mode|type|version|webhook|token)\b|^is [a-z]|\b(icon|emoji|bot name|unfurl links|link names|as user)\b/.test(k)) return false
  if (typeof v === "string") {
    if (/^(true|false|yes|no|null|undefined|PICK)$/i.test(v)) return false
    // a word glued to a long number is an app's id too (round, 21 Nov: Trello's "workspace27897379")
    if (/^[A-Z0-9]{8,}$/.test(v) || /^\d{7,}$/.test(v) || /^[a-z]+_?\d{5,}$/i.test(v) || /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(v) || /^(scri|row)[A-Za-z0-9]{6,}$/.test(v) || /^https?:\/\/api\./.test(v)) return false
  }
  return true
}
export type ToolInfo = { id: string; name: string; method: string }
function settingsOf(s: Step, tools: ToolInfo[] = []): { label: string; value: string }[] {
  if (s.type === "action") {
    // what the person picked shows by its name, never its id (no technical text); a field filled from an
    // earlier step ("{order}") is one "fills" line, and a template with "{…}" inside is left to the test, which shows
    // it filled in ("What is all this?" over "{order}", "grid", "column selected")
    const rows = Object.entries(s.fields).filter(([k, v]) => !HIDDEN.test(k) && !/(^|\.)(grid|column_?selected|columns_?selected|selected_?columns)$/i.test(k) && !OFF(v))
      .filter(([k, v]) => !!s.labels?.[k] || forPerson(k, valueWords(v)))
    const from = rows.filter(([k, v]) => !s.labels?.[k] && /^\{[^{}]+\}$/.test(valueWords(v).trim())).map(([k]) => words(k))
    const plain = rows.filter(([k, v]) => !!s.labels?.[k] || !/\{[^{}]+\}/.test(valueWords(v)))
      .map(([k, v]) => ({ label: words(k), value: short(s.labels?.[k] ?? valueWords(v), 160) })).slice(0, 6)
    return from.length ? [...plain, { label: "fills", value: from.join(", ") }] : plain
  }
  if (s.type === "ai") return [{ label: "asks", value: short(s.ask, 200) }, { label: "gives back", value: s.out.map(o => o.key).join(", ") }]
  if (s.type === "filter") return [{ label: "only if", value: condWords(s.cond) }]
  if (s.type === "set") return Object.keys(s.values).map(k => ({ label: words(k), value: "worked out" }))
  if (s.type === "delay") return [{ label: "waits", value: `${s.minutes} minutes` }]
  if (s.type === "run") return [{ label: "starts", value: short(s.label ?? "another automation", 80) }, ...Object.entries(s.values ?? {}).slice(0, 6).map(([k, v]) => ({ label: words(k), value: short(valueWords(v), 160) }))]
  // a tool step shows the tool's name and method, never its address, its key or the values a run gives it
  if (s.type === "tool") { const t = tools.find(x => x.id === s.tool); return [{ label: "calls", value: short(t?.name ?? s.label ?? "your tool", 80) }, ...(t ? [{ label: "method", value: t.method }] : [])] }
  // an api step shows where it reads: the host and the path, never a query (a run's own values stay off the track)
  if (s.type === "api" && s.each) return [{ label: "reads", value: "each address in the list" }, { label: "as", value: s.as === "json" ? "data" : "a page" }]
  if (s.type === "api") return [{ label: "reads", value: short(apiWhere(s.url), 120) }, { label: "as", value: s.as === "json" ? "data" : "a page" }]
  return []
}
/** An api step's address for a person: host and path, the query and any {…} left out. */
export function apiWhere(v: Value): string {
  const raw = "fixed" in v ? String(v.fixed) : "text" in v ? v.text : ""
  const m = /^https:\/\/([^/?#{}\s]+)([^?#]*)/i.exec(raw)
  return m ? `${m[1].replace(/^www\./i, "")}${m[2].replace(/\{[^{}]*\}/g, "…")}` : webHostOf(v)
}
/** A tool step's line once it ran, or held: its status, never the answer. */
export function toolFound(s: Extract<Step, { type: "tool" }>, out: unknown, tools: ToolInfo[] = []): string {
  const name = tools.find(x => x.id === s.tool)?.name ?? s.label ?? "your tool"
  const o = (out ?? {}) as { status?: unknown; answer?: { held?: unknown } }
  return o.answer?.held === true ? `Held: would call ${name}` : `Called ${name}: answered ${typeof o.status === "number" || typeof o.status === "string" ? o.status : "ok"}`
}
/** What an api step with each did (P179): how many addresses it read, the ones it could not, and any it left out over the limit. */
export function eachFound(out: unknown): string {
  const o = (out ?? {}) as { count?: unknown; failed?: unknown; over?: unknown }, n = Number(o.count) || 0, bad = Number(o.failed) || 0, over = Number(o.over) || 0
  return `Read ${n - bad} of ${n} ${n === 1 ? "address" : "addresses"}${bad ? `, ${bad} could not be read` : ""}${over ? `; ${over} more were left out (25 at most a run)` : ""}`
}
/** An api step's line once it ran: how much it read, never the page. */
export function apiFound(s: Extract<Step, { type: "api" }>, out: unknown): string {
  if (s.each) return eachFound(out)
  const n = (out as { chars?: unknown } | null)?.chars
  return `Read ${webHostOf(s.url) || "the page"}: ${typeof n === "number" ? `found ${n} characters` : "got its data"}`
}
const markOf = (s: Step): Mark => (s.type === "action" ? "app" : s.type === "ai" ? "ai" : s.type === "filter" ? "if" : s.type === "set" ? "set" : s.type === "run" ? "call" : s.type === "api" ? "web" : s.type === "tool" ? "call" : "delay")
const startMark = (s: Start): Mark => (s.type === "event" ? "app" : s.type === "schedule" ? "clock" : "call")

/** Labelled values, for a test's or a run's chips: strings and numbers only, a few. */
export function valuesOf(o: unknown, n = 6): { label: string; value: string }[] {
  if (!o || typeof o !== "object" || Array.isArray(o)) return []
  return Object.entries(o as Record<string, unknown>).filter(([k, v]) => !/^(unsure|why|skipped|error)$/.test(k) && (typeof v === "string" || typeof v === "number") && String(v).trim() && forPerson(k, v)).slice(0, n).map(([k, v]) => ({ label: words(k), value: short(v, 80) }))
}

/** What a held send or change would carry, as a person reads it (live check, 19 Nov: a Sheets row showed "spread sheet
 *  id" and "sheet id 0" instead of the row): ids and settings left out, a row's or a list's first item opened into its
 *  values, the rest as they are. */
export function readable(inputs: Record<string, unknown>, n = 8): { label: string; value: string }[] {
  const out: { label: string; value: string }[] = []
  // a column the person named ("Order ID", walkthrough 23 Nov) is data; an app's own key (spreadsheet_id, sheetId) is not
  const ID = /(^|[._])(id|ids|spreadsheet|sheet|calendar|channel|page|database|folder|list|board|pipeline|grid)(_?id)?$|^(id|ids|spreadsheet|sheet|calendar|channel|page|database|folder|list|board|pipeline|grid)$|[a-z]Id$|^(from|cc|bcc|thread|reply_to|format|mode|search_mode|is_html|content_type)$|column_?selected|columns_?selected|selected_?columns/i
  const walk = (k: string, v: unknown, depth: number): void => {
    if (out.length >= n || v === null || v === undefined || v === "") return
    if (Array.isArray(v) && v.length && v.every(x => x === null || typeof x !== "object")) return walk(k, v.filter(x => x !== null && x !== "").join(" · "), depth)
    if (Array.isArray(v)) return v.length ? walk(k, v[0], depth) : undefined
    if (typeof v === "object") { for (const [kk, vv] of Object.entries(v as Record<string, unknown>)) if (depth < 3) walk(/^\d+$/.test(kk) ? k : kk, vv, depth + 1); return }
    if (ID.test(k) && !/^(to|email)$/i.test(k)) return
    let s = String(v)
    if (/^[\[{]/.test(s.trim())) { try { return walk(k, JSON.parse(s), depth + 1) } catch { /* plain text */ } }
    s = s.trim()
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) s = dateWords(s)
    if (s && forPerson(k, s)) out.push({ label: words(k), value: short(s, 160) })
  }
  for (const [k, v] of Object.entries(inputs)) walk(k, v, 0)
  return out
}

/** The track from a plan (or, before there is one, from the apps found), with the test's result per station when tested. */
export function trackOf(plan: Plan | null, o: { apps?: AppRef[]; appOf?: (slug: string) => AppRef | undefined; test?: TestResult | null; sample?: unknown; tools?: ToolInfo[] } = {}): Track {
  const appOf = o.appOf ?? ((slug: string) => o.apps?.find(a => a.slug === slug) ?? { slug, name: slug })
  if (!plan) return { stations: (o.apps ?? []).map((a, i) => ({ key: `app${i}`, mark: "app", app: a, say: a.name, state: "todo", passes: [], settings: [] })), sample: sampleOf(o.sample) }
  const passes = passesOf(plan)
  const stations: Station[] = plan.starts.map((s, i) => ({ key: `start${i}`, mark: startMark(s), app: s.type === "event" ? appOf(s.app) : undefined, say: s.say, state: "done", passes: i === 0 ? passes.start ?? [] : [], settings: s.type === "event" ? Object.entries(s.inputs ?? {}).filter(([k, v]) => forPerson(k, typeof v === "string" ? v : listWords(v))).slice(0, 6).map(([k, v]) => ({ label: words(k), value: short(typeof v === "string" ? v : listWords(v), 80) })) : [] }))
  for (const s of plan.steps) {
    if (s.name === "not_yours") continue
    const st: Station = { key: s.name, mark: markOf(s), app: s.type === "action" ? appOf(s.app) : undefined, say: s.say, state: "done", passes: passes[s.name] ?? [], settings: settingsOf(s, o.tools), ...((s.type === "action" || s.type === "tool") && s.asks ? { asks: true } : {}), ...(s.type === "action" && !isRead({ ...s, asks: false, each: undefined }) ? { writes: true } : {}),
      ...(s.type === "tool" ? { tool: s.tool, ...(toolWrites(o.tools?.find(x => x.id === s.tool)?.method ?? "POST") ? { writes: true } : {}) } : {}) }
    const t = o.test?.trace.find(x => x.step === s.name)
    if (t) {
      const held = o.test!.held.find(h => h.step === s.name)
      st.test = {
        did: t.did, error: s.type === "api" && t.did === "failed" ? `Read ${(s.each ? "the addresses" : webHostOf(s.url)) || "the page"}: ${t.error || "it could not be read"}` : t.error,
        ...(held ? { held: { app: held.app, action: held.action, inputs: readable(held.inputs) } } : {}),
        ...(s.type === "action" && isRead(s) && t.did === "ran" ? { found: `${countOf(t.output) ?? "an answer"} found` } : {}),
        ...(s.type === "api" && t.did === "ran" ? { found: apiFound(s, t.output) } : {}),
        ...(s.type === "tool" && (t.did === "ran" || t.did === "held") ? { found: t.did === "held" ? `Held: would call ${o.tools?.find(x => x.id === s.tool)?.name ?? s.label ?? "your tool"}` : toolFound(s, t.output, o.tools) } : {}),
        ...(s.type === "ai" || s.type === "set" ? { values: valuesOf(t.output) } : {}),
      }
    }
    stations.push(st)
  }
  const t = o.test
  return {
    stations, sample: sampleOf(o.sample),
    tested: t ? { real: !t.made, ok: t.reachedEnd || !!t.filtered, ran: t.trace.filter(x => x.did === "ran").map(x => x.say), held: t.held.map(h => h.say) } : null,
  }
}

/** The real item the test rode on, in two lines (subject or title, then who and when). */
export function sampleOf(e: unknown): { title: string; sub: string } | null {
  if (!e || typeof e !== "object") return null
  const o = e as Record<string, unknown>
  // one level in too (HubSpot keeps a contact's fields under properties), and never an id or a setting (round, 21 Nov:
  // a HubSpot sample showed "600137579207" and a raw ISO time)
  const bags = [o, o.payload, o.properties, (o.payload as Record<string, unknown> | undefined)?.properties].filter((x): x is Record<string, unknown> => !!x && typeof x === "object")
  const pick = (...ks: string[]) => { for (const k of ks) for (const b of bags) { const v = b[k]; if (typeof v === "string" && v.trim() && forPerson(k, v)) return v.trim() } return "" }
  const from = o.From && typeof o.From === "object" ? String((o.From as Record<string, unknown>).name ?? (o.From as Record<string, unknown>).email ?? "") : pick("from", "sender", "email")
  const person = [pick("firstname", "first_name", "firstName"), pick("lastname", "last_name", "lastName")].filter(Boolean).join(" ")
  const title = pick("subject", "title", "name", "summary", "text") || person
    || bags.flatMap(b => Object.entries(b)).find(([k, v]) => typeof v === "string" && v.trim().length > 3 && forPerson(k, v) && !/date|time|_at$|At$/.test(k))?.[1] as string | undefined || ""
  return title ? { title: short(title, 90), sub: [from === title ? "" : from, dateWords(pick("date", "created_at", "createdAt", "createdate"))].filter(Boolean).join(" · ") } : null
}
/** A date as a person reads it ("3 Apr 2025, 10:20"), keeping the clock time as the app wrote it (with "UTC" only when it
 *  wrote UTC), never converted; anything that is not a date stays as it is. */
export function dateWords(s: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?(.*)$/.exec(s ?? "")
  if (!m) return (s ?? "").slice(0, 40)
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
  const day = `${Number(m[3])} ${months[Number(m[2]) - 1] ?? m[2]} ${m[1]}`
  return m[4] ? `${day}, ${m[4]}:${m[5]}${/^(:\d{2}(\.\d+)?)?Z$/.test(m[6]) ? " UTC" : ""}` : day
}

/** What a change's test ran on, as Care and its chat say it: real data or made-up items in its real shape, what ran for
 *  real and what was held (Care builder, 23 Nov: never call a made-up-items test "real"). */
export type ChangeTest = { real: boolean; ran: string[]; held: string[] }
/** The test of a build, from its track (`track.tested`), or null when it was not tested. Pure, tested. */
export function testOf(track: unknown): ChangeTest | null {
  const t = (track as { tested?: { real?: unknown; ran?: unknown; held?: unknown } } | null)?.tested
  if (!t) return null
  const list = (x: unknown) => (Array.isArray(x) ? x.map(String) : [])
  return { real: t.real === true, ran: list(t.ran), held: list(t.held) }
}
