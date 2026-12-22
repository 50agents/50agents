// Places (Slice B of AI agents v2, D408, P189): the things in the person's account an AI agent's job works in (a sheet, its
// tab, a Slack channel, a list) are picked on the plan card from the real list, the way an automation's set-up card picks
// them, and kept in code (`config.places`). Every run is told exactly those, and the step proxy refuses a call that names
// another one. P189: "the customer list in Google Sheets" with no sheet named; the AI agent guessed at run time.
// The cards are Automations' own (`cardsFor`, `missing`, `setupWords` in its setup.ts, and the catalog in its design.ts),
// loaded by path as starts.ts loads the catalog, so Agents runs without Automations (then a plan keeps its places as words).
import path from "node:path"
import { pathToFileURL } from "node:url"
import fs from "node:fs"
import { createHash } from "node:crypto"
import type { Requester } from "@/server/feature"
import type { Answer, Setup, SetupAsk, SetupCard } from "@/features/automations/server/setup"
import { fenced } from "./fence"
import { rank } from "./find"

/** What draft_agent names: a thing in one of its apps, in the person's words ("the customer list"). */
export type PlaceAsk = { app: string; thing: string }
/** A picked place: the app, the thing in the person's words, the action its card was read from, and each pick by its field
 *  key ({ value, label }: the id the app uses and the name the person saw). */
export type Place = { app: string; thing: string; action: string; values: Record<string, Answer> }

type CatalogAction = { key: string; name: string; description: string; type: "action" | "trigger" }
type Field = { key: string; label?: string; required?: boolean; fromAccount?: boolean; needs?: string[] }
type Design = {
  appInfo: (slug: string) => Promise<{ slug: string; serviceId: string; name: string; actions: CatalogAction[] } | null>
  fieldsOf: (serviceId: string, key: string, kind: "action" | "trigger") => Promise<Field[]>
}
type SetupMod = {
  cardsFor: (asks: SetupAsk[], known: { choices: Record<string, { label: string; value: string }[]> }, words?: string, by?: Requester) => Promise<SetupCard[]>
  missing: (setup: Setup, answers: Record<string, Record<string, Answer>>) => string[]
  setupWords: (s: Setup) => string
}
const byPath = <T>(rel: string) => {
  let p: Promise<T | null> | undefined
  return () => (p ??= (async () => {
    const file = path.join(import.meta.dirname, rel)
    if (!fs.existsSync(file)) return null
    try { return (await import(pathToFileURL(file).href)) as T } catch (err) { console.error(`[agents] places: ${rel} did not load`, (err as Error).message); return null }
  })())
}
let design = byPath<Design>("../../../automations/server/design.ts"), setupMod = byPath<SetupMod>("../../../automations/server/setup.ts")
/** For tests: stand-ins for the catalog and the cards. */
export const setPlacesForTest = (d: Design | null, s: SetupMod | null) => { design = () => Promise.resolve(d); setupMod = () => Promise.resolve(s) }

export const PLACES_MAX = 4
const canon = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "")
const READ = /^(get|list|search|find|fetch|read|lookup|retrieve|count|query)/i
/** A field that names where a job works (a container the person picks once), not something each item brings: a message, a label,
 *  a person or a row is picked per item at run time (9 Dec: "Labels each new email as Urgent, Billing or Other" was refused for
 *  Gmail's required message and label picks, and Captain would loop). Matched on the field's key and label, words split. */
const PLACE = /\b(spreadsheets?|sheets?|worksheets?|grid|tabs?|channels?|lists?|boards?|folders?|calendars?|databases?|bases?|tables?|forms?|projects?|pipelines?|notebooks?|spaces?)\b/i
export const isPlace = (f: { key: string; label?: string }) => PLACE.test(`${f.key} ${f.label ?? ""}`.replace(/[_.\-]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2"))

/** draft_agent's `places`, made safe: an array (or JSON text) of { app, thing }, each app one of the plan's, at most 4. A sentence
 *  for Captain when it is not that. */
export function cleanPlaces(raw: unknown, apps: string[]): PlaceAsk[] | string {
  if (raw === undefined || raw === null || raw === "") return []
  let list: unknown = raw
  if (typeof raw === "string") { try { list = JSON.parse(raw) } catch { return 'places must be a list like [{"app": "google-sheets", "thing": "the customer list"}].' } }
  if (!Array.isArray(list)) return 'places must be a list like [{"app": "google-sheets", "thing": "the customer list"}].'
  const out: PlaceAsk[] = []
  for (const p of list.slice(0, PLACES_MAX)) {
    const app = String((p as { app?: unknown })?.app ?? "").trim().toLowerCase(), thing = String((p as { thing?: unknown })?.thing ?? "").trim().slice(0, 80)
    if (!app || !thing) return "Each place needs app (one of its apps) and thing (what it is, in the person's words)."
    const mine = apps.find(a => canon(a) === canon(app))
    if (!mine) return `places names ${app}, which is not in apps (${apps.join(", ") || "none"}). Put it in apps too, or leave it out.`
    out.push({ app: mine, thing })
  }
  return out
}

/** The action a place's card is read from: of the app's actions ranked against the thing and the job, the first (reads first)
 *  that takes something from the person's account as a required field. Null when none does (Gmail's inbox needs no pick). */
async function placeAction(d: Design, app: string, what: string): Promise<{ key: string; fields: Field[] } | null> {
  const info = await d.appInfo(app).catch(() => null)
  if (!info) return null
  const ranked = rank(info.actions.filter(a => a.type === "action"), what) as CatalogAction[]
  const order = [...ranked.filter(a => READ.test(a.key)), ...ranked.filter(a => !READ.test(a.key))].slice(0, 8)
  for (const a of order) {
    const fields = await d.fieldsOf(info.serviceId, a.key, "action").catch(() => [] as Field[])
    if (fields.some(f => f.fromAccount && f.required && isPlace(f))) return { key: a.key, fields }
  }
  return null
}

/** The catalog could not be read, so a plan's places cannot be checked (A7, 10 Dec): the plan is refused, never passed with no
 *  place. Captain gets the sentence and tries again. */
export class CatalogUnread extends Error {
  constructor() { super("The app list could not be read just now, so where its job works cannot be checked. Do not tell the person it is wrong: call draft_agent again with the same plan in a moment.") }
}
/** Two apps that are always in the catalog, asked only to tell "the catalog is down" from "this app is not in it". */
const CANARY = ["gmail", "slack", "google-sheets"]

/** The apps of a plan whose likely action needs a place picked from the person's account (a sheet, a channel) and that no place
 *  names: P189's hole. Only the job's likeliest action is looked at (see below), so an app the job only reads loosely is not asked.
 *  A7 (10 Dec): fails closed. When the catalog cannot be read (the app and a known app both fail to load, or an action's fields
 *  cannot be read) it throws `CatalogUnread`, and the plan is refused to be tried again. An app that is truly not in the catalog
 *  (another app loads, this one does not) is still never refused. Without Automations (no catalog code at all) nothing is checked,
 *  as no card can be made either. */
export async function unplacedApps(apps: string[], places: PlaceAsk[], job: string): Promise<string[]> {
  const d = await design()
  if (!d) return []
  const out: string[] = []
  for (const app of apps.slice(0, 6)) {
    if (places.some(p => canon(p.app) === canon(app))) continue
    const info = await d.appInfo(app).catch(() => null)
    if (!info) {
      const others = [...apps.filter(a => canon(a) !== canon(app)), ...CANARY.filter(c => !apps.some(a => canon(a) === c))]
      let up = false
      for (const o of others.slice(0, 4)) if (await d.appInfo(o).then(x => !!x, () => false)) { up = true; break }
      if (!up) throw new CatalogUnread()
      continue // another app loads: this one is not in the catalog, and is never refused
    }
    // of the three actions the job's words rank first, the first that takes something from the account decides: a listing
    // (List_Spreadsheets ranks first for "the customer list" and takes nothing) is passed over, and an action whose picks are
    // per item (Gmail's email and labels) needs no place
    for (const a of (rank(info.actions.filter(x => x.type === "action"), job) as CatalogAction[]).slice(0, 3)) {
      let fields: Field[]
      try { fields = await d.fieldsOf(info.serviceId, a.key, "action") } catch { throw new CatalogUnread() }
      const mine = fields.filter(f => f.fromAccount && f.required)
      if (!mine.length) continue
      if (mine.some(isPlace)) out.push(info.name)
      break
    }
  }
  return out
}

/** One set-up card per place, built by Automations' own card maker from the app's real fields, keeping only where the job
 *  works (the account's picks and the choices they wait on), and never "Make a new one": an AI agent's plan picks what exists
 *  (Captain makes a new sheet itself before drafting). Null when the cards cannot be made here (no Automations). */
export async function placeCards(asks: PlaceAsk[], job: string, by: Requester): Promise<Setup | null> {
  const [d, s] = await Promise.all([design(), setupMod()])
  if (!d || !s || !asks.length) return null
  const found = await Promise.all(asks.map(async (p, i) => {
    const act = await placeAction(d, p.app, `${p.thing} ${job}`)
    return act ? { ask: { step: `place-${i}`, app: p.app, key: act.key, say: p.thing, ask: act.fields.filter(f => f.fromAccount && f.required && isPlace(f)).map(f => f.key) } as SetupAsk, thing: p.thing } : null
  }))
  const list = found.filter((x): x is NonNullable<typeof x> => !!x)
  if (!list.length) return null
  const cards = await s.cardsFor(list.map(x => x.ask), { choices: {} }, `${job} ${list.map(x => x.thing).join(". ")}`, by).catch(err => { console.error("[agents] places: cards", (err as Error).message); return [] as SetupCard[] })
  const kept = cards.map(c => {
    const picks = c.fields.filter(f => f.fromAccount && isPlace(f) && (f.kind === "pick" || f.required))
    const waits = new Set(picks.flatMap(f => f.needs ?? []))
    return { ...c, fields: c.fields.filter(f => picks.includes(f) || waits.has(f.key)).map(f => (f.fromAccount ? { ...f, makes: false } : f)) }
  }).filter(c => c.fields.some(f => f.fromAccount))
  return kept.length ? { cards: kept, answers: null } : null
}

/** What a replacing plan takes from the plan it replaces: its cards (renumbered, in the new places' words), the picks made on
 *  them, and the places no old card covers (only those get new cards). */
export type Carried = { cards: SetupCard[]; answers: Record<string, Record<string, Answer>>; complete: boolean; rest: PlaceAsk[] }
/** P191 (9 Dec, the P189 walk): a plan that replaces another (Captain's draft_agent with `replaces`, after "Remove Slack") made
 *  its cards again, one AI call each, and asked the person the sheet and tab they had just picked. Now each new place takes the
 *  old plan's card for the same app (the same thing first; each old card once), with what was picked on it, and no AI call.
 *  `keep` says whether an app's old card may come (its account still there). `complete`: every new place came with a card
 *  answered in full, so the new plan needs no card at all. Pure. */
export function carryPlaces(asks: PlaceAsk[], old: Record<string, unknown> | null | undefined, keep: (app: string) => boolean = () => true): Carried {
  const setup = old?.setup as Setup | undefined
  const was = Array.isArray(setup?.cards) ? setup!.cards : []
  const used = new Set<number>(), cards: SetupCard[] = [], answers: Record<string, Record<string, Answer>> = {}, rest: PlaceAsk[] = []
  let complete = true, suggestedOnly = false
  for (const ask of asks) {
    const same = (c: SetupCard, i: number) => !used.has(i) && canon(c.app) === canon(ask.app) && keep(c.app)
    let i = was.findIndex((c, j) => same(c, j) && canon(c.say) === canon(ask.thing))
    if (i < 0) i = was.findIndex(same)
    if (i < 0) { rest.push(ask); continue }
    used.add(i)
    // picks saved before Continue (`suggested`, P192) come too, but only as suggestions: a plan carrying only those is never complete
    const sure = setup?.answers?.[String(i)] ?? {}, maybe = (setup as { suggested?: Record<string, Record<string, Answer>> } | undefined)?.suggested?.[String(i)] ?? {}
    const got = { ...maybe, ...sure }, picked = Object.fromEntries(Object.entries(got).filter(([k]) => was[i].fields.some(f => f.key === k)))
    if (Object.keys(picked).some(k => !sure[k])) suggestedOnly = true
    const at = cards.length
    cards.push({ ...structuredClone(was[i]), step: `place-${at}`, say: ask.thing, why: undefined })
    if (Object.keys(picked).length) answers[String(at)] = structuredClone(picked)
    if (!was[i].fields.every(f => !f.required || picked[f.key] !== undefined)) complete = false
  }
  return { cards, answers, complete: complete && !suggestedOnly && !rest.length && cards.length > 0, rest }
}
/** Carried picks the person still confirms, as each field's suggestion (the card opens with them filled in). */
export const suggested = (cards: SetupCard[], answers: Record<string, Record<string, Answer>>): SetupCard[] =>
  cards.map((c, i) => ({ ...c, fields: c.fields.map(f => (answers[String(i)]?.[f.key] ? { ...f, suggest: answers[String(i)][f.key] } : f)) }))

/** What the card still lacks before the answers can be kept (Automations' `missing`, with its rules for fields a choice hides). */
export async function placesMissing(setup: Setup, answers: Record<string, Record<string, Answer>>): Promise<string[]> {
  const s = await setupMod()
  if (!s) return ["the set-up cards are not in this copy of the app"]
  return s.missing(setup, answers)
}
/** The card's ask in a few words, for the plan's question line. */
export async function placesWords(setup: Setup): Promise<string> { return (await setupMod())?.setupWords(setup) ?? "the places it works in" }

/** The browser's answers cut to the card's own fields (by card index and field key), each at most 2,000 characters as JSON, so
 *  only what the card asked is kept on the plan, never a stray key or a blob. */
export function cardAnswers(setup: Setup, raw: Record<string, Record<string, Answer>>): Record<string, Record<string, Answer>> {
  const out: Record<string, Record<string, Answer>> = {}
  setup.cards.forEach((c, i) => {
    const got = raw[String(i)]
    if (!got || typeof got !== "object") return
    for (const f of c.fields) {
      const a = got[f.key]
      if (!a || typeof a !== "object" || JSON.stringify(a).length > 2000) continue
      ;(out[String(i)] ??= {})[f.key] = { value: a.value, label: typeof a.label === "string" ? a.label.slice(0, 200) : a.label }
    }
  })
  return out
}

/** The picked places from the cards and their answers: only the account's own single picks (a sheet, a tab, a channel), by key. */
export function placesFrom(setup: Setup, answers: Record<string, Record<string, Answer>>): Place[] {
  return setup.cards.map((c, i) => {
    const got = answers[String(i)] ?? {}
    const values: Record<string, Answer> = {}
    for (const f of c.fields) {
      const a = got[f.key]
      if (!f.fromAccount || f.kind === "multi" || !a || a.value === undefined || a.value === null || a.value === "") continue
      if (JSON.stringify(a.value).length > 300) continue // an id or a small object, never a blob from the browser
      values[f.key] = { value: a.value, label: String(a.label ?? a.value).slice(0, 120) }
    }
    return { app: c.app, thing: c.say, action: c.key, values }
  }).filter(p => Object.keys(p.values).length)
}

/** The places as kept on the agent: well-formed ones only (config is JSON the agent's versions carry). */
export function placesOf(config: Record<string, unknown> | undefined | null): Place[] {
  const raw = config?.places
  if (!Array.isArray(raw)) return []
  return raw.filter((p): p is Place => !!p && typeof p === "object" && typeof (p as Place).app === "string" && typeof (p as Place).thing === "string" && !!(p as Place).values && typeof (p as Place).values === "object").slice(0, PLACES_MAX)
}

/** L2 (every run): its places, from config, never from Memory, so an instructions edit or a trim never drops them. The names
 *  are the person's account's own words (a sheet can be called anything), so they go fenced as data, under a marker made
 *  from the lines themselves (DATA-, so the fence neutralises any marker-like text in a name), so the prompt stays the same run
 *  to run and a name cannot know its own marker. */
export function placesBlock(places: Place[]): string {
  if (!places.length) return ""
  const lines = places.map(p => `- ${p.thing}: ${p.app}, ${Object.entries(p.values).map(([k, a]) => `${k} "${a.label}" (${typeof a.value === "string" ? a.value : JSON.stringify(a.value)})`).join(", ")}`)
  return `## Your places
The person picked exactly where this job works. Use these, with these ids, and never another sheet, tab, channel or list. When the job needs a place not listed here, do not look for one or guess: end with Blocked: naming what you need.
${fenced(lines.join("\n"), `DATA-${createHash("sha256").update(lines.join("\n")).digest("hex").slice(0, 12)}`).block}`
}

/** Which kind of container a field holds, from its key and label: a picked spreadsheet and a run's `spreadsheetId` or
 *  `destination_spreadsheet` are the same kind, a tab and a sheet range's tab are another, a channel is a channel whatever the
 *  field is called (`channel_id`, `channel`). Null when it is none of them. */
export function containerKind(f: { key: string; label?: string }): string | null {
  // real keys (captured 10 Dec): `spreadSheet_id` (camel-split to "spread sheet", still a spreadsheet) and `grid_Id`, labelled
  // "Sheet": Google's "grid" is the tab
  const t = `${f.key} ${f.label ?? ""}`.replace(/[_.\-]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().replace(/\bspread sheets?\b/g, "spreadsheet")
  if (/\b(spreadsheets?|workbooks?)\b/.test(t)) return "spreadsheet"
  if (/\b(sheets?|worksheets?|subsheets?|tabs?|grid)\b/.test(t)) return "tab"
  const m = t.match(/\b(channel|list|board|folder|calendar|notebook|space|form|project|pipeline)s?\b/)
  if (m) return m[1]
  if (/\b(databases?|bases?|tables?)\b/.test(t)) return "database"
  return null
}
const same = (x: unknown) => (typeof x === "string" ? x : JSON.stringify(x)).trim().toLowerCase().replace(/^#/, "")
const empty = (x: unknown) => x === undefined || x === null || x === "" || (Array.isArray(x) && !x.length)
/** The run's inputs as dotted keys ({ destination: { channel_id } } is "destination.channel_id"), canonical, leaves only. */
function flatInputs(v: unknown, at = "", depth = 0, out: Record<string, unknown> = {}): Record<string, unknown> {
  if (v && typeof v === "object" && !Array.isArray(v) && depth < 4) { for (const [k, x] of Object.entries(v)) flatInputs(x, at ? `${at}.${k}` : k, depth + 1, out) }
  else if (at) out[canon(at)] = v
  return out
}
/** The text of every input held under a key that says "range" (any depth, lists included): the run's own words, whatever the
 *  catalog calls the field. */
function rangesIn(v: unknown, under = false, depth = 0, out: string[] = []): string[] {
  if (typeof v === "string") { if (under) out.push(v) }
  else if (depth < 5 && v && typeof v === "object") for (const [k, x] of Object.entries(v)) rangesIn(x, Array.isArray(v) ? under : /range/i.test(k), depth + 1, out)
  return out
}
/** The tab an A1 range names ("Sheet1!A1:C", "'My tab'!A:B"), or null when it names none (it then uses the chosen tab). The part
 *  after "!" must look like cells, so a value that ends in "!" ("Hello!") is never read as a tab. */
export const rangeTab = (r: string): string | null => {
  const m = r.trim().match(/^(?:'((?:[^']|'')+)'|([^'!]+))!\$?[A-Za-z]{1,3}\$?\d*(?::\$?[A-Za-z]{0,3}\$?\d*)?$/)
  return m ? (m[1] ?? m[2]).replace(/''/g, "'").trim() : null
}
const say = (p: Place, k: string, a: Answer) => `${k} must be ${p.thing}'s "${a.label}" (${typeof a.value === "string" ? a.value : JSON.stringify(a.value)})`
const TAIL = "Call again with it. If the job truly needs another place, do not use it: end with Blocked: naming it."

/** The step proxy's hard anchor: a run_action in a place's app that names another container than the one picked is refused, with
 *  the right one named. A7 (10 Dec): the comparison is by the picked id wherever the action takes that kind of container, not
 *  only under the pick's own key: the action's real fields (the catalog's, the ones places.ts reads) say which inputs hold a
 *  spreadsheet, a tab or a channel, so `spreadsheetId` under another key, a range's own tab ("Sheet1!A1:C" when the picked tab
 *  is "Active") and `channel` against `channel_id` are all judged. An input left out is judged too when the action requires that
 *  container (the app's own default would pick one): it is refused with the picked place. An action with no such required field
 *  is not judged on an absent input. A run's value is accepted when it is the picked value or its name (case aside), and, with
 *  two places of one kind in an app, when it is any of them. A numeric tab id against a picked tab name cannot be compared and is
 *  not judged. Without the catalog (no Automations, or the app does not load) only the pick's own key is compared, as before. */
export async function placeOff(places: Place[], body: string): Promise<string | null> {
  if (!places.length) return null
  let b: { app?: unknown; action?: unknown; inputs?: unknown }
  try { b = JSON.parse(body) } catch { return null }
  let inputs: Record<string, unknown>
  try { inputs = (typeof b.inputs === "string" ? JSON.parse(b.inputs) : b.inputs ?? {}) as Record<string, unknown> } catch { return null }
  const app = canon(String(b.app ?? "")), mine = places.filter(x => canon(x.app) === app)
  if (!mine.length) return null
  const flat = flatInputs(inputs)
  // the action's real fields, when the catalog has them
  let fields: Field[] = []
  try {
    const d = await design(), info = d ? await d.appInfo(mine[0].app) : null
    const act = info?.actions.find(a => a.type === "action" && canon(a.key) === canon(String(b.action ?? "")))
    if (d && info && act) fields = await d.fieldsOf(info.serviceId, act.key, "action")
  } catch { fields = [] }
  // every pick, by the kind of container it is (a pick whose key says none is judged under its own key only)
  const picks = mine.flatMap(p => Object.entries(p.values).map(([k, a]) => ({ p, k, a, kind: containerKind({ key: k }) })))
  const kinds = [...new Set(picks.map(x => x.kind).filter((x): x is string => !!x))]
  const refuse = (p: Place, k: string, a: Answer) => `Not made: ${say(p, k, a)}, the place the person picked for this job. ${TAIL}`
  // a list ("channel_id": ["C0SALES"], a multi-select) is in the group when every entry is
  const numericTab = (given: unknown, group: typeof picks) => typeof given !== "object" && /^\d+$/.test(String(given).trim()) && group.every(x => !/^\d+$/.test(String(x.a.value).trim()))
  const isIn = (given: unknown, group: typeof picks): boolean => Array.isArray(given) ? given.every(g => isIn(g, group)) : group.some(x => same(given) === same(x.a.value) || same(given) === same(x.a.label))
  // 1. the pick's own key, as before
  for (const x of picks) {
    const given = Object.entries(flat).find(([ik]) => ik === canon(x.k))?.[1]
    if (empty(given)) continue
    const own = picks.filter(y => y.k === x.k || (x.kind && y.kind === x.kind))
    if (x.kind === "tab" && numericTab(given, own)) continue
    if (!isIn(given, own)) return refuse(x.p, x.k, x.a)
  }
  // 2. any other field of the action that holds the same kind of container
  for (const kind of kinds) {
    const group = picks.filter(x => x.kind === kind), first = group[0]
    // only fields the person picks from the account hold a container (a typed "New Sheet Name", "Subsheet Name", a spreadsheet's
    // title are the run's own words, and a template is a source, not the place the job works in)
    const holders = fields.filter(f => f.fromAccount && isPlace(f) && containerKind(f) === kind && ![f.key, ...(f.needs ?? [])].some(k => /template/i.test(k)))
    for (const f of holders) {
      const given = flat[canon(f.key)]
      if (empty(given)) continue
      // a number against a picked tab's name is the tab's id, which cannot be compared here
      if (kind === "tab" && numericTab(given, group)) continue
      if (!isIn(given, group)) return refuse(first.p, first.k, first.a)
    }
    // a sheet range names its own tab
    if (kind === "tab") {
      for (const r of rangesIn(inputs)) {
        const tab = rangeTab(r)
        if (tab && !isIn(tab, group)) return `Not made: the range "${r}" is in another tab than ${first.p.thing}'s "${first.a.label}", the place the person picked for this job. Call again with a range in that tab. If the job truly needs another place, do not use it: end with Blocked: naming it.`
      }
    }
    // required here and left out: the app's default would pick one
    for (const f of holders) if (f.required && empty(flat[canon(f.key)])) {
      return `Not made: ${f.key} is left out, so the app would pick one itself. Use the place the person picked for ${f.key}: ${first.p.thing}'s \"${first.a.label}\" (${typeof first.a.value === "string" ? first.a.value : JSON.stringify(first.a.value)}). ${TAIL}`
    }
  }
  return null
}
