// What the builder (builder.ts) works with: an app's events, actions and fields from viaSocket's catalog, its connection,
// the plan's shape, and our rules on top of a written plan (finalize). The AI never writes the flow's code. Server only.
import { viasocket, workspace, workspaceId } from "@/server/viasocket"
import { versionsWith } from "@/server/catalog"
import type { Requester } from "@/server/feature"
import { accessFor, authFor, accountAddresses, isPinned } from "@/features/connections/server"
import { scriptFor } from "@/features/connections/server"
import { withDefaults } from "@/features/tasks/large"
import { tipsFor } from "@/features/tasks/tips"
import { capSize, check, isRead, READS, type Known, type Plan, type Step } from "./plan"
import { triedWords, type Runner, type Tried } from "./trial"
import { uncomment } from "../when"
import { chargeAction } from "./credits"
import { applyToolAsks, toolLabel, toolWrites } from "./tool"

const cache = new Map<string, { at: number; v: unknown }>()
async function cached<T>(k: string, f: () => Promise<T>): Promise<T> {
  k = `${workspaceId()}:${k}` // per workspace (auth): each has its own viaSocket user
  const hit = cache.get(k)
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.v as T
  const v = await f()
  if (v !== null && v !== undefined) cache.set(k, { at: Date.now(), v }) // a failed read (null) is never kept: a blip must not stay for 10 minutes
  return v
}

export type Field = { key: string; label?: string; type?: string; required?: boolean; help?: string; shownWhen?: string; options?: { label: string; value: string }[]
  /** its options come from the person's account (viaSocket lists them with listOptions): a sheet, a tab, a channel, an audience */
  fromAccount?: boolean
  /** what viaSocket fills in when left alone (a yes or no, a mode) */
  preset?: { label: string; value: unknown }
  /** a long list viaSocket can search (Drive's spreadsheets) */
  searchable?: boolean
  placeholder?: string
  /** the fields its options depend on (a tab needs its spreadsheet), read from viaSocket's own option code */
  needs?: string[]
  /** viaSocket's own condition for showing it, as written (read by when.ts), and whether it is required once shown */
  when?: string; requiredIfShown?: boolean }
export type AppInfo = {
  slug: string; serviceId: string; name: string; authType: string
  /** viaSocket's own icon and brand colour, for the track's cards */
  icon?: string; color?: string
  actions: { key: string; name: string; description: string; actionId: string; version: string; type: "action" | "trigger" }[]
}
export async function appInfo(slug: string): Promise<AppInfo | null> {
  return cached(`app:${slug}`, async () => {
    const l = await workspace().listActions(slug).catch(() => null)
    if (!l) return null
    const cat = await viasocket().catalog.versions(l.serviceId).catch(() => null) as { service?: { name?: string; auth_type?: string; icon_url?: string; brand_color?: string } } | null
    return {
      slug, serviceId: l.serviceId, name: cat?.service?.name ?? slug, authType: cat?.service?.auth_type ?? "Auth2.0",
      ...(cat?.service?.icon_url ? { icon: cat.service.icon_url } : {}), ...(cat?.service?.brand_color ? { color: cat.service.brand_color } : {}),
      actions: l.actions.filter(a => a.version).map(a => ({ key: a.key, name: a.name, description: (a.description ?? "").slice(0, 160), actionId: a.actionId, version: a.version!, type: a.type as "action" | "trigger" })),
    }
  })
}

/** viaSocket's built-in tools (Pause Workflow, Flow in Flow, Memory; read live from the catalog): the action id flows run
 *  them with, and their fields' keys in order. */
export async function builtinOf(key: string): Promise<{ actionId: string; fields: string[] } | null> {
  const all = await cached("builtin", () => viasocket().catalog.listBuiltIn()) as unknown as { slug: string; actions?: { key: string; action_id: string; input_schema?: { steps?: { root?: string[] } } }[] }[]
  for (const app of all) {
    const a = app.actions?.find(x => x.key === key)
    if (!a) continue
    // the id flows take, as for Run AI Model: the person's listing, else the catalog's
    const listed = (await appInfo(app.slug))?.actions.find(x => x.key === key)?.actionId
    return { actionId: listed ?? a.action_id, fields: a.input_schema?.steps?.root ?? [] }
  }
  return null
}

/** An action's or event's fields, from the catalog. */
export async function fieldsOf(serviceId: string, key: string, kind: "action" | "trigger"): Promise<Field[]> {
  // read again past viaSocket's shared copy when it lacks this action (P155: Add Chart was listed days before it was here)
  const cat = await cached(`cat:${serviceId}:${kind}:${key}`, () => versionsWith(serviceId, key, kind)) as { actions?: any[]; triggers?: any[] }
  const row = (kind === "action" ? cat.actions : cat.triggers)?.find(x => x.key === key)
  const s = row?.input_schema as { inputFields?: Field[]; blocks?: Record<string, Field> } | undefined
  // a group of fields ("input groups": Gmail search's Pagination holds maxResults and pageToken) is flattened to dotted keys
  // (pagination.maxResults), which `compile` and the trial nest again: before, the group was one opaque field, so a read
  // step never got its size and the build-time try fetched 200 full emails (31 s of a 52 s draft, P45)
  const flat = (fs: Field[]): Field[] => fs.flatMap(f => { const kids = (f as unknown as { fields?: Field[] })?.fields; return Array.isArray(kids) ? flat(kids).map(c => ({ ...c, key: `${f.key}.${c.key}` })) : [f] })
  const list = flat(s?.inputFields ?? Object.values(s?.blocks ?? {}))
  // a field shown only in one mode (Gmail search: query in "manual", ai_query in "ai") is required only there (P43: both
  // read as required, so the plan filled a mode it did not use); its help says what goes in it (ai_query: Gmail search words)
  return list.filter(f => f && f.type !== "help").map(f => {
    // its comments are no part of it (viaSocket's "// eg:- …" template line; bench C05, 10 Dec): a comment alone is no condition
    const when = uncomment((f as { visibilityCondition?: string }).visibilityCondition) || undefined
    const raw = f as unknown as { optionsGenerator?: unknown; fieldsGenerator?: unknown; defaultValue?: { label?: unknown; value?: unknown }; enableSearchApi?: unknown; placeholder?: unknown }
    const preset = raw.defaultValue && typeof raw.defaultValue === "object" && "value" in raw.defaultValue ? { label: String(raw.defaultValue.label ?? raw.defaultValue.value), value: raw.defaultValue.value } : null
    return { key: f.key, label: f.label, type: f.type, required: !!f.required && !when, ...(when ? { shownWhen: when.replace(/context\.inputData\??\.?/g, "").slice(0, 160) } : {}), ...(f.help ? { help: (String(f.help).length > 240 ? String(f.help).slice(0, 240).replace(/\s+\S*$/, "") + "…" : String(f.help)) } : {}), ...(f.options?.length ? { options: f.options.slice(0, 30).map(o => ({ label: o.label, value: o.value })) } : {}),
      ...(when ? { when: String(when).slice(0, 400), requiredIfShown: !!f.required } : {}),
      ...(raw.optionsGenerator ? { fromAccount: true } : {}), ...(needsOf(raw.optionsGenerator ?? raw.fieldsGenerator, f.key).length ? { needs: needsOf(raw.optionsGenerator ?? raw.fieldsGenerator, f.key) } : {}), ...(preset ? { preset } : {}), ...(raw.enableSearchApi ? { searchable: true } : {}), ...(typeof raw.placeholder === "string" && raw.placeholder ? { placeholder: raw.placeholder.slice(0, 80) } : {}) }
  })
}

/** The other fields a field's options are worked out from: viaSocket's option code reads them as inputData.<key>. */
export function needsOf(code: unknown, self: string): string[] {
  if (typeof code !== "string") return []
  return [...new Set([...code.matchAll(/inputData\??\.\??\[?["']?([A-Za-z_][\w]*)/g)].map(m => m[1]))].filter(k => k !== self)
}

/** viaSocket's example output for an event, from the catalog: what to plan from when no real event exists yet (P34). */
export async function exampleOf(serviceId: string, key: string): Promise<unknown> {
  const cat = await cached(`cat:${serviceId}`, () => viasocket().catalog.versions(serviceId)) as { triggers?: { key: string; sample_output?: unknown }[] }
  return cat.triggers?.find(x => x.key === key)?.sample_output ?? null
}

/** The connection a flow runs with (Connections, 12 Nov: a connection may be limited to chosen agents):
 *  - for a built automation (`agent`): the one Connections picks for it; none when its only connections are for other
 *    agents (Agents' build then asks "Give <name> access"), never another agent's quietly;
 *  - while planning (no automation yet, `planning`): any working connection of the person's, only to read the app's
 *    fields and one real event, so the plan can be checked; the flow itself never runs with it.
 *  An app Connections has not listed yet falls back to its first working connection in viaSocket. */
export async function authOf(slug: string, serviceId: string, o: { agent?: string; planning?: boolean } = {}): Promise<string | null> {
  const lent = authFor(slug, o.agent)
  if (lent) return lent
  if (o.agent && isPinned(o.agent, slug)) return null // its own account is gone: never another one (review, 23 Nov)
  // viaSocket's own list (an account Connections has no row for yet) only while planning a read; a build never runs on an
  // account the person cannot see on Connections (audit, 23 Nov)
  if (!o.planning) return null
  // connected here but only for other agents: never read through it (review, 23 Nov); only an account Connections has
  // no row for yet (not adopted) is read from viaSocket's own list while planning
  if (accessFor(slug, o.agent) === "limited") return null
  const list = await workspace().listConnections() as unknown as { id: string; service_id: string; isExpired?: boolean }[]
  return list.find(c => c.service_id === serviceId && !c.isExpired)?.id ?? null
}

/** The person's own addresses, from their connections' labels ({"Email": …}): sends to these go without asking. */
export async function ownerEmails(): Promise<string[]> {
  const list = await workspace().listConnections().catch(() => []) as unknown as { connection_label?: string }[]
  const out = new Set<string>()
  for (const c of list) for (const m of String(c.connection_label ?? "").matchAll(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g)) out.add(m[0].toLowerCase())
  return [...out]
}

/** Fields that name who a step reaches. A step with none that sends, replies or shares still reaches someone (a reply
 *  goes to the sender); one with none that adds a row, a label or a file works only in the person's own tools. */
const TO = /^(to|cc|bcc|email|emails|recipient|recipients|phone|number|mobile|channel|channel_id|chat_id)$/i
const TO_KEY = (s: Step) => s.type === "action" && Object.keys(s.fields).some(k => TO.test(k.split(".").at(-1)!))
const REACHES = /send|reply|forward|share|invite|post|message|sms|whatsapp|notify|comment/i
/** A step that sends something to someone (an email, a message), rather than adding to the person's own tools. */
export const sends = (s: Step) => s.type === "action" && (TO_KEY(s) || REACHES.test(s.action))
/** A direct message to one person: Slack's Send_Direct_Message, or Send_Message set to a user. */
const isDm = (s: Step) => s.type === "action" && (/direct/i.test(s.action) || Object.entries(s.fields).some(([k, v]) => /messageto$/i.test(k) && "fixed" in v && String(v.fixed).toLowerCase() === "user"))

export type Designed = {
  plan: Plan
  /** What the plan card shows. */
  steps: string[]; asksFirst: string[]; when: string
  /** For checking at build time and for Run now: one real event per event start (never shown). An event start
   *  planned from its shape (no real event yet: an empty sheet) has none, so Run now never sends made-up data. */
  samples: Record<string, unknown>
  /** Its read steps tried on real data now (P43): what each asked and found, for its card, its chat and its record. */
  tried: Tried[]
}

/** The JSON Schema `withDefaults` reads, from catalog fields (dotted keys nest: pagination.maxResults). */
function schemaOf(fields: Field[]) {
  type S = { type?: string; properties?: Record<string, S> }
  const root: S = { type: "object", properties: {} }
  for (const f of fields) {
    const keys = f.key.split(".")
    let at = root
    for (const k of keys.slice(0, -1)) at = (at.properties![k] ??= { type: "object", properties: {} })
    at.properties![keys.at(-1)!] = { ...(at.properties![keys.at(-1)!] ?? {}), type: f.type === "number" || f.type === "integer" ? "number" : at.properties![keys.at(-1)!]?.properties ? "object" : "string" }
  }
  return root
}
/** A read step gets Tasks' sensible size when the plan gave none (one source, P36): never a window here, the plan's own
 *  window says when. */
export function sized(s: Step, fields: Field[]) {
  if (s.type !== "action" || !isRead(s)) return
  const flat = Object.fromEntries(Object.entries(s.fields).filter(([, v]) => "fixed" in v).map(([k, v]) => [k, (v as { fixed: string }).fixed]))
  const nested: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(flat)) { const ks = k.split("."); let at = nested; for (const x of ks.slice(0, -1)) at = (at[x] ??= {}) as Record<string, unknown>; at[ks.at(-1)!] = v }
  const { input } = withDefaults(s.action, schemaOf(fields), nested)
  const walk = (o: Record<string, unknown>, at: string) => {
    for (const [k, v] of Object.entries(o)) {
      const key = at ? `${at}.${k}` : k
      if (v && typeof v === "object") walk(v as Record<string, unknown>, key)
      else if (typeof v === "number" && !s.fields[key] && fields.some(f => f.key === key)) s.fields[key] = { fixed: String(v) }
    }
  }
  walk(input, "")
  capSize(s)
}

export const PLAN_SHAPE = `{
 "starts": [ {"type":"event","app":"<slug>","event":"<event key>","inputs":{<the event's settings>},"say":"<plain words>"} | {"type":"schedule","say":"..."} | {"type":"call","say":"..."} ],
 "title": <Value: the work item's title per run, e.g. {"text":"{event.From.name}: {event.subject}"}>,
 "window": <optional, only when the words name a period: {"hours":24,"say":"the last 24 hours"}, or on a schedule {"last_run":true,"say":"since the last run"}, or before an event with a schedule every 15 minutes {"ahead_minutes":30,"say":"meetings starting 30 to 45 minutes from now"}>,
 "steps": [ <each step's "name": lowercase letters, digits and _, unique, never came_in, report, context, event, window, item or now>
   {"name":"client","type":"filter","say":"From a client","cond":{"path":"event.From.email","op":"ends_with","values":["@acme.com"]}},
   {"name":"gist","type":"ai","say":"Write one line on what they want","ask":"<the question, to the AI>","from":["event.subject","event.bodyPlain"],"out":[{"key":"line","say":"one line"}]},
   {"name":"ping","type":"action","say":"Email you the line","app":"gmail","action":"Send_Email","fields":{"to":{"fixed":"you@x.com"},"subject":{"text":"Client mail: {event.From.name}"},"messageBody":{"from":"gist.line"}},"when":<optional Cond>}
 ]
}
More step types, use them when the words need them:
- {"name":"big","type":"set","say":"Pick the orders over ₹5,000","values":{"list":{"filter":"orders.rows","where":{"path":"item.amount","op":"greater_than","values":["5000"]}},"how_many":{"count":"orders.rows"},"total":{"sum":"orders.rows","field":"amount"},"lines":{"join":"orders.rows","template":"{item.name}: {item.amount}","sep":"\\n"},"today":{"date":"now","format":"date"},"kickoff":{"date":"now","next":"monday","format":"ymd"},"money":{"number":"orders.total","currency":"INR"},"half":{"math":"/","a":"orders.total","b":2}}}: works values out with no app and no AI (formats: date, time, datetime, day, iso, ymd for 2026-12-14 as a calendar takes it; "next":"monday" is the first Monday after the date, "add_days" moves it by whole days; dates in the workspace's zone). Later steps read "<name>.<key>".
- An action or ai step with "each":{"over":"<path to a list>","max":25} runs once per item (when an app step's whole answer is the list, as Google Sheets' row lookups answer, the path is just that step's name: "over":"invoices"); its fields, ask inputs and "when" read the item as "item.<key>". An action done for each answers count, failed, results; an ai step for each answers items.
- {"name":"web","type":"api","say":"Read the Hacker News front page","url":{"fixed":"https://news.ycombinator.com/"},"as":"text"}: reads a public page or address the words name (https only; "json" for data): later steps read web.title and web.text (or web.json).
- An api step with "each":{"over":"<path to a list>","max":25} and "url":{"from":"item.<the key holding the address>"} reads each address in a list an earlier step answered (a sheet's rows, one address each; public https only, 25 at most a run, about 35 seconds in all). A page that fails is that item's error, never the others'. It answers count, failed, total, over and results; each result is {title, text, status, ok} (or json), or {ok:false, error}. To pick things out of each page, follow it with an ai step with "each":{"over":"web.results"} reading "item.text".
- {"name":"status","type":"tool","say":"Get my API's status","tool":"<a live custom tool's id>","values":{"<a field the tool takes>":{"fixed":"..."}}}: calls one of the person's own APIs (a custom tool listed for you) through 50agents, which adds its key; later steps read status.status, status.ok and status.answer. Only a listed live tool's id, values only for its fields.
- {"name":"wait","type":"delay","say":"Wait an hour","minutes":60}: waits before the next step (1 minute to 30 days).
- Any step can have "when": <Cond>, so steps run only on some runs (if/else is two steps with opposite conditions).
Value: {"fixed":"text"} | {"from":"<path>"} | {"text":"words with {path} parts"}. Path: "event.<key>.<key>" (what came in) or "<earlier step name>.<key>"; "item.<key>" only inside "each" or a filter's "where".
Cond: {"path":"<path>","op":"ends_with|starts_with|contains|equals|is_true|not_empty|greater_than|less_than","values":["..."],"not":false}, or {"all":[Cond,...]}, or {"any":[Cond,...]}. greater_than and less_than compare numbers (₹1,450 reads as 1450) or dates ("now" is the run's time); their value may be another value in braces ("{cutoff.iso}", "{window.after_iso}").`

/** Our rules on top of a plan, then the card's words (one source for the planner and the builder): a send to anyone but
 *  the person asks each run; never act on its own sends (`not_yours` on an email start). */
/** Every recipient is fixed and one of `me`; an empty value or list is never "you" (review, 23 Nov). Pure; tested. */
export function onlyToMe(to: unknown[], me: string[]): boolean {
  if (!to.length || !me.length) return false
  return to.every(v => {
    if (!v || typeof v !== "object" || !("fixed" in v)) return false
    const list = String((v as { fixed: unknown }).fixed).split(/[,;\s"[\]]+/).filter(Boolean)
    return list.length > 0 && list.every(x => me.includes(x.toLowerCase()))
  })
}
/** Switching an automation to another account of an app: a send that went on its own because it was to the old account's
 *  own address asks first unless it is to the new one's (review, 23 Nov: it would send from B to A with no card). Only
 *  ever tightens; answers the steps that now ask. Pure; tested. */
export function reaskAfterSwitch(plan: Plan, app: string, me: string[]): string[] {
  const changed: string[] = []
  for (const s of plan.steps) {
    if (s.type !== "action" || s.app !== app || s.asks || READS.test(s.action)) continue
    const to = Object.entries(s.fields).filter(([k]) => TO.test(k.split(".").at(-1)!) && (!k.includes(".") || /^(destination|recipients?|to)$/i.test(k.split(".")[0]))).map(([, v]) => v)
    if (to.length && !onlyToMe(to, me)) { s.asks = true; changed.push(s.say) }
  }
  return changed
}
/** "Email me" on an app the plan also reads or watches (bench A01, 8 Dec): the send goes from the account the plan reads
 *  with, so "me" is that account's own address. With two of the person's accounts (a work and a personal Gmail) the builder
 *  wrote the other one's address, `finalize` rightly counted it as someone else (P87), and it asked every run. Only a
 *  recipient field holding exactly one of the person's addresses moves, and only to the one address of the account it sends
 *  from; anything else stays as written (and asks). A send-only app is `senderFor`'s (it picks the account instead). Pure;
 *  tested in me-sender.test.ts. Answers a note per field moved, for the builder. */
export function meIsSender(plan: Plan, owners: string[], sendAs: (app: string) => string[], said = ""): string[] {
  const watched = new Set([...plan.starts.flatMap(x => (x.type === "event" ? [x.app] : [])), ...plan.steps.flatMap(x => (x.type === "action" && READS.test(x.action) ? [x.app] : []))])
  const mine = owners.map(o => o.toLowerCase()), notes: string[] = [], words = said.toLowerCase()
  // the plan writes two of the person's addresses: it means both inboxes, so none moves
  const named = new Set(plan.steps.flatMap(s => (s.type === "action" ? Object.values(s.fields) : []))
    .flatMap(v => (v && typeof v === "object" && "fixed" in v ? [String(v.fixed).trim().toLowerCase()] : [])).filter(a => mine.includes(a)))
  if (named.size > 1) return notes
  for (const s of plan.steps) {
    if (s.type !== "action" || READS.test(s.action) || !watched.has(s.app)) continue
    const me = sendAs(s.app).map(x => x.toLowerCase())
    if (me.length !== 1) continue
    for (const [k, v] of Object.entries(s.fields)) {
      if (!TO.test(k.split(".").at(-1)!) || (k.includes(".") && !/^(destination|recipients?|to)$/i.test(k.split(".")[0]))) continue
      if (!v || typeof v !== "object" || !("fixed" in v)) continue
      const addr = String(v.fixed).trim().toLowerCase()
      // an address the person wrote or picked themself stays theirs (it asks each run, as P87 says)
      if (addr === me[0] || !mine.includes(addr) || words.includes(addr)) continue
      s.fields[k] = { fixed: me[0] }
      notes.push(`${s.say}: ${addr} is another of the person's accounts; this sends from ${me[0]}, so an email to the person goes to ${me[0]} (to the other one it would ask every run)`)
    }
  }
  return notes
}
/** `sendAs(app)`: the addresses of the account a step sends from; only those count as "you" for that send (review,
 *  23 Nov, P87: another account in the workspace may be a colleague's). Without it, `owners` (every connected account). */
export function finalize(plan: Plan, known: Known, owners: string[], samples: Record<string, unknown>, tried: Tried[], picked: Set<string> = new Set(), sendAs?: (app: string) => string[]): Designed {
  // a tool step asks first unless it is a GET or the person marked the tool their own service: worked out here, never taken
  // from what the plan said
  applyToolAsks(plan, known.tools ?? [])
  for (const s of plan.steps) {
    if (s.type !== "action" || READS.test(s.action)) continue
    // a direct message to the person the owner picked on its set-up card goes on its own ("let the Slack DM
    // send without asking"); a post to a channel still reaches other people and asks
    if (isDm(s) && Object.keys(s.fields).some(k => /user/i.test(k.split(".").at(-1)!) && picked.has(`${s.app}:${s.action}:${k}`))) { s.asks = false; continue }
    // who it reaches: top-level fields (to, cc, a channel) or a destination group, never a row's values (20 Nov: a sheet
    // column named "Email" read as a recipient, and every row asked first)
    const to = Object.entries(s.fields).filter(([k]) => TO.test(k.split(".").at(-1)!) && (!k.includes(".") || /^(destination|recipients?|to)$/i.test(k.split(".")[0]))).map(([, v]) => v)
    const toOwner = onlyToMe(to, sendAs ? sendAs(s.app) : owners)
    s.asks = to.length ? !toOwner : REACHES.test(s.action)
  }
  const fromPath = Object.values(known.events).some(e => e["From.email"]) ? "event.From.email" : null
  if (fromPath && owners.length && !plan.steps.some(s => s.name === "not_yours") && plan.steps.some(s => s.type === "action" && !s.asks)) {
    const guard: Step = { name: "not_yours", type: "filter", say: "Not one of your own emails", cond: { path: fromPath, op: "equals", values: owners, not: true } }
    if (!check({ ...plan, steps: [guard, ...plan.steps] }, known).length) plan.steps.unshift(guard)
  }
  const shown = plan.steps.filter(s => s.name !== "not_yours").map(s => {
    const t = tried.find(x => x.step === s.name)
    return `${s.say}${s.type === "ai" ? " (AI)" : ""}${s.type === "api" ? " (reads the web)" : ""}${s.type === "run" ? ` (starts "${s.label ?? "another automation"}")` : ""}${s.type === "tool" ? ` (calls ${toolLabel(s)})` : ""}${(s.type === "action" || s.type === "tool") && s.asks ? " (asks you first)" : ""}${t ? `. ${triedWords(t, plan.window)}` : ""}`
  })
  if (plan.window) shown.unshift(plan.window.last_run ? `Looks at everything ${plan.window.say.replace(/^everything /i, "")}, from the run before each one` : plan.window.ahead_minutes !== undefined ? `Looks ahead each run: ${plan.window.say}` : `Looks at ${plan.window.say}, counted from each run`)
  const sends = plan.steps.filter(s => (s.type === "action" && !READS.test(s.action)) || (s.type === "tool" && (s.asks || toolWrites(known.tools?.find(t => t.id === s.tool)?.method ?? "POST"))))
  return {
    plan, steps: shown, samples, tried,
    when: plan.starts.map(s => s.say).join(", or "),
    asksFirst: sends.length ? sends.map(s => `${s.say}: ${s.type === "tool" ? (s.asks ? `asks you each time (it changes something in ${toolLabel(s)})` : "on its own (your own service, approved with this plan)") : (s as { asks?: boolean }).asks ? "asks you each time (it reaches other people)" : (s.type === "action" && TO_KEY(s) ? "on its own (only to you), approved with this plan" : "on its own (in your own tools), approved with this plan")}`) : ["Nothing: it only reads"],
  }
}

/** The tips for the apps' read actions (P36, one source with Tasks): how to ask the app the right question. */
export function tips(actions: { app: string; action: string }[]): string {
  const lines = [...new Set(actions.filter(a => READS.test(a.action)).flatMap(a => tipsFor(a.app, a.action)))]
  return lines.length ? `\n\nHow to ask these apps the right question:\n- ${lines.join("\n- ")}` : ""
}

/** Runs one read action on the person's real data, read only, through the connection Connections picks (planning: any of
 *  the workspace's). Charged as a read, like any read. */
/** "+ Make a new one" (20 Nov): runs one create action (a spreadsheet, its tab with columns, a channel, a page) because
 *  the person asked for a new one on its set-up card. Never for anything else; the builder's `make` tool guards it. */
export function maker(by: Requester): Runner {
  return async (app, action, inputs) => {
    if (!/^(create|add)/i.test(action)) throw new Error(`${action} does not make something new`)
    const info = await appInfo(app), act = info?.actions.find(x => x.key === action && x.type === "action")
    const sid = scriptFor(app, by.id) // the account picked for this plan (connections, 23 Nov), else the app's usual one
    if (!info || !act) throw new Error(`${app} has no action ${action}`)
    if (!sid) throw new Error(`${info.name} is not connected`)
    const r = await viasocket().runAction(sid, action, inputs, { version: act.version })
    await chargeAction(by, action, info.name).catch(() => {})
    return r
  }
}

export function runner(by: Requester, agent?: string): Runner {
  return async (app, action, inputs) => {
    if (!READS.test(action)) throw new Error(`${action} changes something, so it is never tried`)
    const info = await appInfo(app), act = info?.actions.find(x => x.key === action && x.type === "action")
    const sid = scriptFor(app, agent ?? by.id)
    if (!info || !act) throw new Error(`${app} has no action ${action}`)
    if (!sid) throw new Error(`${info.name} is not connected`)
    const r = await viasocket().runAction(sid, action, inputs, { version: act.version })
    await chargeAction(by, action, info.name).catch(() => {})
    return r
  }
}
