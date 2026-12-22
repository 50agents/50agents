// An app's spec: its lists (records and fields) and its screens (parts bound to a list). Pure data, shared by the
// server and the screens. Nothing here is code an AI wrote: the AI fills this shape, `check()` proves it, and our parts
// draw it. The checks are the review's "must hold" rules too (re-run on every change).
import { BLOCK_TYPES, isLayout, LOOKS } from "./blocks"
import { ACCENT_NAMES, CORNERS, DENSITIES, orList, THEME_KEYS, type Theme } from "./look"

export const FIELD_TYPES = ["text", "long", "number", "money", "date", "choice", "email", "phone", "url", "yesno", "link", "percent", "multi", "image", "file"] as const
export type FieldType = (typeof FIELD_TYPES)[number]
/** B3: fields that hold files kept on the record. Set only by the person's upload route; every other writer refuses them. */
export const FILE_TYPES: FieldType[] = ["image", "file"]
export const isFileField = (f: Pick<Field, "type"> | undefined) => !!f && FILE_TYPES.includes(f.type)
/** One kept file on a record (B3). `url` is added fresh by `GET /:id/records` (1 hour) and never stored. */
export type FileValue = { id: string; name: string; type: string; size: number; url?: string }
/** At most this many files in one image or file field, and image or file fields on one list. */
export const FILE_LIMITS = { perField: 10, perList: 2, bytes: 25 * 1024 * 1024 }
/** The kinds of picture an image field takes (never SVG: it can run script). */
export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"]
/** A file field's value as its files (anything else is read as none). */
export const filesOf = (v: unknown): FileValue[] => (Array.isArray(v) ? v.filter((x): x is FileValue => !!x && typeof x === "object" && typeof (x as FileValue).id === "string" && typeof (x as FileValue).name === "string") : [])
/** A multi value as its picks (a list; a lone string is one pick). */
export const picksOf = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === "string" && v ? [v] : [])
/** A size in words: 12 KB, 3.4 MB. */
export const sizeWords = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1).replace(/\.0$/, "")} MB`)
export type Field = {
  key: string
  label: string
  type: FieldType
  /** choice and multi: its values in order (a board's columns). */
  options?: string[]
  /** money: the currency code (USD, INR). */
  currency?: string
  /** link: the key of the list it points to. */
  to?: string
}
export type List = {
  key: string
  /** Plural, as people say it: "Leads". */
  name: string
  /** One of them: "Lead". */
  one: string
  /** The field that names a record (its title in cards and rows). */
  title: string
  /** The key of the field that is a record's own id (an invoice number, an order id). Optional: with it an import tells two records apart by it, so a second invoice to the same client is kept. Without it, as before: an exact email or phone. */
  unique?: string
  fields: Field[]
  /** B4: the blocks drawn on a record's own page, above its details (record header, file list, comments, progress, gallery, buttons, text and layouts). Absent: the page is as it was. */
  record?: Part[]
}

/** A condition on one field. System fields: `_created`, `_updated` (ISO times). */
export const OPS = ["is", "not", "empty", "filled", "gt", "lt", "within_days", "older_than_days", "before_today", "by_today", "after_today"] as const
export type Op = (typeof OPS)[number]
export type Cond = { field: string; op: Op; value?: string | number }

export type Number_ = { label: string; list: string; sum?: string; where?: Cond[] }
/** A block on a screen (a "part" in the code before blocks). The registry of types and their planner words is `blocks.ts`. */
export type Part =
  /** `look` (B2): strip (today's), big, trend, list. */
  | { type: "numbers"; items: Number_[]; look?: string }
  /** `look` (B2): columns (today's), lanes (rows by the `lanes` choice field), stack, totals (needs `total`). */
  | { type: "board"; list: string; group: string; card: string[]; total?: string; where?: Cond[]; look?: string; lanes?: string }
  | { type: "table"; list: string; columns: string[]; sort?: { field: string; desc?: boolean }; where?: Cond[] }
  /** B2: records as cards. `title` defaults to the list's title; `status` a choice (a tinted badge); `image` a url field. Looks: tile, row, image, compact. */
  | { type: "cards"; list: string; title?: string; fields: string[]; status?: string; image?: string; sort?: { field: string; desc?: boolean }; where?: Cond[]; look?: string }
  /** B2: records on their date (`end` for spans, `color` a choice). Looks: month, week, agenda, strip. */
  | { type: "calendar"; list: string; date: string; end?: string; color?: string; where?: Cond[]; look?: string }
  /** B2: counts (or a sum) by a choice field, or over time by a date field (or `_created`) in weeks or months. Our own SVG. */
  | { type: "chart"; list: string; kind: ChartKind; by: string | { field: string; bucket: "week" | "month" }; sum?: string; where?: Cond[] }
  /** B2: a quick add: the record panel's path and inputs. `button` up to 30 characters (default "Add <one>"). */
  | { type: "form"; list: string; fields: string[]; required?: string[]; button?: string }
  /** B2: narrows the other blocks of the same list on its screen (search, a choice's chips, a date range); state in the URL. */
  | { type: "filter"; list: string; search?: string[]; chip?: string; date?: string }
  /** What the crew asks of the person (the Needs you cards). */
  | { type: "needs"; max?: number }
  /** Who works the app and what each did last. */
  | { type: "crew" }
  /** The app's recent changes; `lists` narrows to some lists. Default 8, at most 20. */
  | { type: "activity"; lists?: string[]; max?: number }
  | { type: "text"; text: string; tone?: "plain" | "note" | "warning" }
  /** B4, a record's page only: its title, a subtitle field, the first picture of an image field, up to 2 contact buttons (email or phone fields). */
  | { type: "record_header"; subtitle?: string; image?: string; contacts?: string[] }
  /** B4, a record's page only: one file or image field's files; `upload` false is read only (default true); `sort` newest (default), name or size. */
  | { type: "file_list"; field: string; upload?: boolean; sort?: FileSort }
  /** B4, a record's page only: its people-and-crew thread (the story's notes); `post` false hides the box (default true); `max` 1 to 50 (default 20). */
  | { type: "comments"; post?: boolean; max?: number }
  /** B4: a value against a target. Screen: `list` + `target` (+ `sum`, `where`, `by`, `unit`, `warn_below`). Record page: `field` (+ `target`, `unit`, `warn_below`). */
  | { type: "progress"; list?: string; sum?: string; where?: Cond[]; target?: number; unit?: string; warn_below?: number; by?: string; field?: string }
  /** B4: pictures of an image field. Screen: `list` (the first picture of each record, 24 at most). Record page: this record's own, no `list`. */
  | { type: "gallery"; list?: string; field: string; title?: string; caption?: string; columns?: 2 | 3 | 4 }
  /** B4: up to 4 buttons. Never starts a crew duty or calls anything outside. */
  | { type: "buttons"; items: ButtonItem[] }
  /** `open`: a screen key; an Open link on the right goes there. */
  | { type: "section"; title: string; note?: string; open?: string; parts: Part[] }
  | { type: "columns"; cols: Part[][] }
  | { type: "tabs"; tabs: { name: string; parts: Part[] }[] }
export const FILE_SORTS = ["newest", "name", "size"] as const
export type FileSort = (typeof FILE_SORTS)[number]
export const BUTTON_ACTIONS = ["add", "set", "link"] as const
export const BUTTON_TONES = ["plain", "primary", "danger"] as const
/** One button (B4). `add`: `list` and `data` (prefilled values); `set` (a record page only): `field` and `value`; `link`: `url`. */
export type ButtonItem = { label: string; action: (typeof BUTTON_ACTIONS)[number]; list?: string; data?: Record<string, unknown>; field?: string; value?: string; url?: string; tone?: (typeof BUTTON_TONES)[number]; confirm?: string }
/** The blocks a record's own page may hold, and the ones only it may hold (B4, D383). */
export const RECORD_BLOCKS = ["record_header", "file_list", "comments", "progress", "gallery", "buttons", "text", "section", "columns"]
export const RECORD_ONLY = ["record_header", "file_list", "comments"]
export const CHART_KINDS = ["bars", "line", "donut", "area"] as const
export type ChartKind = (typeof CHART_KINDS)[number]
/** The blocks that read one list and may carry conditions. */
export type DataPart = Extract<Part, { type: "board" | "table" }>

/** Every block in a list, nested ones included (layouts too, then what they hold), in reading order. */
export function flatParts(parts: Part[] | undefined): Part[] {
  const out: Part[] = []
  const walk = (ps: Part[] | undefined) => {
    for (const p of Array.isArray(ps) ? ps : []) {
      if (!p || typeof p !== "object") continue
      out.push(p)
      if (p.type === "section") walk(p.parts)
      else if (p.type === "columns") for (const c of Array.isArray(p.cols) ? p.cols : []) walk(c)
      else if (p.type === "tabs") for (const t of Array.isArray(p.tabs) ? p.tabs : []) walk(t?.parts)
    }
  }
  walk(parts)
  return out
}
/** The first board or table on a screen's blocks, nested ones included. */
export const firstData = (parts: Part[] | undefined) => flatParts(parts).find((p): p is DataPart => p.type === "board" || p.type === "table")
/** The list a screen is about: its first block that reads one list (board, table, cards, calendar, chart, form, filter). */
export const firstList = (parts: Part[] | undefined) => { const p = flatParts(parts).find(x => "list" in x && typeof x.list === "string"); return p && "list" in p ? p.list : undefined }

export type Screen = { key: string; name: string; parts: Part[] }
/** What starts a crew member: a record added, a field becoming a value, a record left quiet, or a time of day. */
export type Start =
  | { on: "added"; list: string; where?: Cond[] }
  | { on: "changed"; list: string; field: string; to: string }
  | { on: "quiet"; list: string; field: string; days: number; where?: Cond[] }
  | { on: "schedule"; days: string[]; time: string }

/** One job a crew member does: what starts it, what to do, what it asks first. The unit that runs (each run gets only its
 *  own instructions), with its own failure state. */
export type Duty = {
  key: string
  /** Short, for its row: "Follows up quiet leads". */
  title: string
  starts: Start
  /** Its instructions, written to the member: what to do with the records it is given, in which apps, in what tone. */
  does: string
  /** App slugs this duty needs (gmail), only those. */
  apps: string[]
  /** What it asks before doing, in plain words (every change in an outside app asks first, D188). */
  asks: string[]
}
/** One of the crew: an identity (a face, a memory, its access), a real agent (AI agent or browser agent) owned by the
 *  app. Members are split by access, not by theme; each does a few similar duties ("each agent is capable
 *  of doing multiple type of similar things"). */
export type Member = {
  key: string
  name: string
  kind: "agent" | "browser"
  duties: Duty[]
}
export const CREW_LIMITS = { members: 3, duties: 4 }
/** A member's apps: every app its duties use. */
export const appsOf = (m: Member) => [...new Set(m.duties.flatMap(d => d.apps))]
/** A member in a line: its duties' titles. */
export const jobOf = (m: Member) => m.duties.map(d => d.title).join(", ")

/** Crew in the shape before duties (one start per member) read as members with one duty, so older apps still work. */
export function normCrew(crew: unknown[] | undefined): Member[] {
  return (crew ?? []).map(raw => {
    const m = raw as Member & { starts?: Start; does?: string; job?: string; apps?: string[]; asks?: string[] }
    if (Array.isArray(m.duties)) return { key: m.key, name: m.name, kind: m.kind, duties: m.duties.map(d => ({ ...d, apps: d.apps ?? [], asks: d.asks ?? [] })) }
    return { key: m.key, name: m.name, kind: m.kind, duties: m.starts ? [{ key: m.key, title: m.job ?? m.name, starts: m.starts, does: m.does ?? "", apps: m.apps ?? [], asks: m.asks ?? [] }] : [] }
  })
}

export type AppSpec = {
  lists: List[]
  screens: Screen[]
  /** Who works it. Built as real agents owned by the app. */
  crew?: Member[]
  /** The numbers on top of Overview; each opens its rows. */
  overview: Number_[]
  /** The Overview as blocks (B1). Absent on every app made before: then `homeOf` reads it from today's shape. */
  home?: Part[]
  /** The recipe it came from, if any. */
  recipe?: string
  /** Who uses it: roles, and what each sees. Optional and used by nobody yet (stage 2 fills it); kept as it is. */
  people?: Person[]
  /** How it looks (B5, D372): only what the person asked for (accent, density, corners). Absent or empty: the product look. See `look.ts`. */
  theme?: Theme
}
export type Person = { name: string; sees: string }

export const LIMITS = { lists: 8, fields: 30, screens: 8, blocks: 12, depth: 2, text: 300, title: 60, note: 120, max: 20, tabs: 5, numbers: 4, options: 12, columns: 8, cardFields: 4, formFields: 12, chartGroups: 12, button: 30, search: 3, cards: 60, recordBlocks: 6, buttons: 4, buttonData: 6, confirm: 120, unit: 12, comment: 1000, comments: 50, commentsPerHour: 50, progressBars: 8, gallery: 24, contacts: 2, url: 500 }
/** Field types a filter's search reads. */
export const TEXT_LIKE: FieldType[] = ["text", "long", "email", "phone", "url"]
/** Fields a sum or total reads as a number (B3: percent too). */
export const NUMERIC: FieldType[] = ["number", "money", "percent"]
export const SYSTEM = ["_created", "_updated"]
/** Needs, activity: how many to show when `max` is left out. */
export const ACTIVITY_MAX = 8

/** The Overview's blocks: `spec.home` when there is one, else today's page read at load time (nothing is written): the
 *  numbers, what the crew asks, the crew, then the first view with its Open link. */
export function homeOf(s: AppSpec): Part[] {
  if (Array.isArray(s.home)) return s.home
  const first = s.screens?.[0]
  return [
    ...(s.overview?.length ? [{ type: "numbers", items: s.overview } as Part] : []),
    { type: "needs" },
    { type: "crew" },
    ...(first ? [{ type: "section", title: first.name, open: first.key, parts: first.parts.filter(p => p.type !== "numbers") } as Part] : []),
  ]
}

const KEY = /^[a-z][a-z0-9_]{0,31}$/
export const keyOf = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").replace(/^(\d)/, "f$1").slice(0, 32) || "field"

export const listOf = (s: AppSpec, key: string) => s.lists.find(l => l.key === key)
export const fieldOf = (l: List | undefined, key: string) => l?.fields.find(f => f.key === key)

/** Every rule the spec must hold, in plain words for the person (or the AI to fix). Empty means it is sound. */
/** A duty that sends to people outside (an email, a message, a post) in an app that can send (manager, 12 Nov, D188):
 *  it always asks the person first, unless Settings lets that member do it alone. Read from what it does, so a model
 *  can't leave it out. */
const SENDING_APPS = /^(gmail|outlook|slack|whatsapp|sms|telegram|microsoft_?teams|teams|discord|twilio|mailchimp|sendgrid|intercom|brevo)/
const SENDS = /\b(send|sends|sending|sent|post|posts|posting|reply to|replies to|message (them|the|each)|text (them|the|each)|remind (them|the|each)|email (them|the|each|it))\b/i
const NEVER = /\bnever (send|reply|post|message|email|text)/i
export const sendsOut = (d: Pick<Duty, "apps" | "does" | "title">) => d.apps.some(a => SENDING_APPS.test(a)) && SENDS.test(`${d.title} ${d.does}`) && !NEVER.test(d.does)
/** P128: a duty that asks before sending (Sending..., Posting...) but names no app can never send. Refused for a new plan and for
 *  a change that touches that duty (ops.ts, planApp); an app already built with it is never failed by check(): the Review warns. */
export const sendsWithoutApp = (d: Pick<Duty, "apps" | "asks">) => !(d.apps ?? []).length && (d.asks ?? []).some(x => /^(sending|posting)\b/i.test(x))
export const NO_SEND_APP = (title: string) => `Duty "${title}" asks before sending, so it needs the app it sends with (apps, like gmail or slack).`
/** What it asks first, in the person's words, by the app it sends from. */
export const sendAsk = (d: Pick<Duty, "apps">) => d.apps.some(a => /^(gmail|outlook)/.test(a)) ? "Sending any email" : d.apps.includes("slack") ? "Posting in Slack" : d.apps.includes("whatsapp") ? "Sending any WhatsApp message" : "Sending anything"
/** On the crew card: "asks you before emailing". */
export const beforeWords = (d: Pick<Duty, "apps" | "asks">) => !d.asks.length ? null : d.apps.some(a => /^(gmail|outlook)/.test(a)) ? "asks you before emailing" : d.apps.includes("slack") ? "asks you before posting in Slack" : "asks you first"

/** A button's address, or null: https (with a host) or a mailto with an address, no spaces or control characters, at most 500. Never javascript:, data: or anything else (B4). */
export function safeLink(u: unknown): string | null {
  if (typeof u !== "string") return null
  const t = u.trim()
  if (!t || t.length > LIMITS.url || /[\s\u0000-\u001f\u007f]/.test(t)) return null
  try {
    const x = new URL(t)
    if (x.protocol === "https:") return x.host ? x.href : null
    if (x.protocol === "mailto:") return /^mailto:[^\s@?,;]+@[^\s@?,;]+\.[^\s@?,;]+/i.test(t) ? t : null
  } catch { /* not an address */ }
  return null
}
/** "Leads' record page", "Lead's record page" (B4). */
const recordPage = (name: string) => `${/s$/i.test(name) ? `${name}'` : `${name}'s`} record page`
/** A block's name in a sentence. */
const BLOCK_WORDS: Record<string, string> = { record_header: "a record header", file_list: "a file list", comments: "comments", board: "a board", table: "a table", numbers: "numbers", cards: "cards", calendar: "a calendar", chart: "a chart", form: "a form", filter: "a filter", needs: "needs", crew: "the crew", activity: "activity", tabs: "tabs" }
const blockWord = (t: string) => BLOCK_WORDS[t] ?? `a ${t}`

export function check(s: AppSpec): string[] {
  const out: string[] = []
  if (!Array.isArray(s?.lists) || !s.lists.length) return ["An app needs at least one list."]
  if (s.lists.length > LIMITS.lists) out.push(`At most ${LIMITS.lists} lists.`)
  const listKeys = new Set<string>()
  for (const l of s.lists) {
    const where = `List "${l.name || l.key}"`
    if (!KEY.test(l.key ?? "")) out.push(`${where}: its key must be short lowercase words joined by _.`)
    if (listKeys.has(l.key)) out.push(`${where}: two lists share the key "${l.key}".`)
    listKeys.add(l.key)
    if (!l.name?.trim() || !l.one?.trim()) out.push(`${where}: needs a name and the word for one of them.`)
    if (!Array.isArray(l.fields) || !l.fields.length) { out.push(`${where}: needs fields.`); continue }
    if (l.fields.length > LIMITS.fields) out.push(`${where}: at most ${LIMITS.fields} fields.`)
    const keys = new Set<string>()
    for (const f of l.fields) {
      const fw = `${where}, field "${f.label || f.key}"`
      if (!KEY.test(f.key ?? "") || SYSTEM.includes(f.key)) out.push(`${fw}: its key must be short lowercase words joined by _.`)
      if (keys.has(f.key)) out.push(`${fw}: two fields share the key "${f.key}".`)
      keys.add(f.key)
      if (!f.label?.trim()) out.push(`${fw}: needs a label.`)
      if (!FIELD_TYPES.includes(f.type)) out.push(`${fw}: "${f.type}" is not a field type (${FIELD_TYPES.join(", ")}).`)
      if (f.type === "choice" || f.type === "multi") {
        if (!Array.isArray(f.options) || f.options.length < 2) out.push(`${fw}: a ${f.type === "multi" ? "multi" : "choice"} needs at least 2 options.`)
        else if (f.options.length > LIMITS.options) out.push(`${fw}: at most ${LIMITS.options} options.`)
        else if (new Set(f.options.map(o => o.toLowerCase())).size !== f.options.length) out.push(`${fw}: two options are the same.`)
      }
    }
    if (l.fields.filter(isFileField).length > FILE_LIMITS.perList) out.push(`${where}: at most ${FILE_LIMITS.perList} image or file fields.`)
    if (isFileField(fieldOf(l, l.title))) out.push(`${where}: its title can't be an image or file field.`)
    if (!keys.has(l.title)) out.push(`${where}: its title field "${l.title}" is not one of its fields.`)
    if (l.unique != null && !keys.has(l.unique)) out.push(`${where}: its id field "${l.unique}" is not one of its fields.`)
  }
  for (const l of s.lists) for (const f of l.fields ?? []) if (f.type === "link" && !listKeys.has(f.to ?? "")) out.push(`List "${l.name}", field "${f.label}": it links to a list that is not in the app.`)

  const fieldIn = (list: string, key: string, where: string, types?: FieldType[]) => {
    const l = listOf(s, list)
    if (!l) { out.push(`${where}: no list "${list}".`); return }
    if (SYSTEM.includes(key)) {
      if (!types || types.includes("date")) return
      out.push(`${where}: "${key}" is a time the app keeps itself, so it cannot be used as ${types.join(" or ")}.`)
      return
    }
    const f = fieldOf(l, key)
    if (!f) out.push(`${where}: ${l.name} has no field "${key}".`)
    else if (types && !types.includes(f.type)) out.push(`${where}: "${f.label}" must be ${types.join(" or ")}.`)
  }
  /** A field shown as words: any of the list's own fields but a picture or file field (B4). */
  const plain = (list: string, key: unknown, where: string) => {
    if (typeof key !== "string") { out.push(`${where}: name one of the list's fields.`); return }
    if (SYSTEM.includes(key)) { out.push(`${where}: "${key}" is a time the app keeps itself; pick one of the list's own fields.`); return }
    fieldIn(list, key, where)
    const f = fieldOf(listOf(s, list), key)
    if (f && isFileField(f)) out.push(`${where}: "${f.label}" holds files, so it can't be shown as words.`)
  }
  const conds = (list: string, where: Cond[] | undefined, at: string) => {
    for (const c of where ?? []) {
      if (!OPS.includes(c.op)) { out.push(`${at}: "${c.op}" is not a condition.`); continue }
      fieldIn(list, c.field, at)
      if (["within_days", "older_than_days", "gt", "lt"].includes(c.op) && !Number.isFinite(Number(c.value))) out.push(`${at}: "${c.op}" needs a number.`)
    }
  }
  const numbers = (items: Number_[], at: string) => {
    if (items.length > LIMITS.numbers) out.push(`${at}: at most ${LIMITS.numbers} numbers.`)
    for (const n of items) {
      const nw = `${at}, number "${n.label}"`
      if (!n.label?.trim()) out.push(`${at}: a number needs a label.`)
      if (n.sum) fieldIn(n.list, n.sum, nw, NUMERIC)
      else if (!listOf(s, n.list)) out.push(`${nw}: no list "${n.list}".`)
      conds(n.list, n.where, nw)
    }
  }

  const screenNames = new Set((Array.isArray(s.screens) ? s.screens : []).map(x => x?.key))
  /** One block, and what it holds. `level` is how many layouts it sits inside. */
  const block = (p: Part, at: string, level: number, rec?: List) => {
    const type = (p as { type?: string } | null)?.type ?? ""
    if (!p || typeof p !== "object" || !BLOCK_TYPES.includes(type)) { out.push(`${at}: "${type}" is not a part (${BLOCK_TYPES.join(", ")}).`); return }
    // B4: a record's own page holds only some blocks; the record-only ones are refused on a screen
    if (rec && !RECORD_BLOCKS.includes(type)) { out.push(`${at} cannot hold ${blockWord(type)}. Use record header, file list, comments, progress, gallery, buttons or text.`); return }
    if (!rec && RECORD_ONLY.includes(type)) { out.push(`${at}: ${blockWord(type)} belongs on a record's own page, not a screen. Put it in the list's record layout.`); return }
    const count = (n: unknown, what: string) => { if (n !== undefined && (!Number.isInteger(n) || (n as number) < 1 || (n as number) > LIMITS.max)) out.push(`${at}, ${what}: how many must be a whole number from 1 to ${LIMITS.max}.`) }
    const holds = (ps: unknown, what: string) => { if (!Array.isArray(ps) || !ps.length) out.push(`${at}: ${what} is empty, put at least one block in it.`); else for (const q of ps as Part[]) block(q, at, level + 1, rec) }
    if (isLayout(type) && level >= LIMITS.depth) { out.push(`${at}: a ${type} sits too deep. Layouts nest at most ${LIMITS.depth} deep: a section, columns or tabs may hold one more layout, no more.`); return }
    switch (p.type) {
      case "numbers":
        if (!Array.isArray(p.items) || !p.items.length) out.push(`${at}: a numbers block needs its numbers.`)
        else numbers(p.items, at)
        break
      case "board":
        if (!Array.isArray(p.card) || !p.card.length) out.push(`${at}: a board needs at least one field on its cards.`)
        fieldIn(p.list, p.group, `${at}, board`, ["choice"])
        for (const c of p.card ?? []) fieldIn(p.list, c, `${at}, board card`)
        if (p.total) fieldIn(p.list, p.total, `${at}, board total`, NUMERIC)
        conds(p.list, p.where, `${at}, board`)
        break
      case "table":
        if (!Array.isArray(p.columns) || !p.columns.length) out.push(`${at}: a table needs columns.`)
        if ((p.columns ?? []).length > LIMITS.columns) out.push(`${at}: a table shows at most ${LIMITS.columns} columns.`)
        for (const c of p.columns ?? []) fieldIn(p.list, c, `${at}, table`)
        if (p.sort) fieldIn(p.list, p.sort.field, `${at}, table sort`)
        conds(p.list, p.where, `${at}, table`)
        break
      case "cards": {
        const fs = Array.isArray(p.fields) ? p.fields : []
        if (!fs.length || fs.length > LIMITS.cardFields) out.push(`${at}: cards show 1 to ${LIMITS.cardFields} fields.`)
        for (const c of fs) fieldIn(p.list, c, `${at}, cards`)
        if (p.title !== undefined) fieldIn(p.list, p.title, `${at}, cards title`)
        if (p.status !== undefined) fieldIn(p.list, p.status, `${at}, cards status`, ["choice"])
        if (p.image !== undefined) fieldIn(p.list, p.image, `${at}, cards image`, ["url", "image"])
        if (p.sort) fieldIn(p.list, p.sort.field, `${at}, cards sort`)
        conds(p.list, p.where, `${at}, cards`)
        break
      }
      case "calendar":
        fieldIn(p.list, p.date, `${at}, calendar date`, ["date"])
        if (p.end !== undefined) fieldIn(p.list, p.end, `${at}, calendar end`, ["date"])
        if (p.color !== undefined) fieldIn(p.list, p.color, `${at}, calendar colour`, ["choice"])
        conds(p.list, p.where, `${at}, calendar`)
        break
      case "chart": {
        if (!CHART_KINDS.includes(p.kind)) out.push(`${at}, chart: the kind is bars, line, donut or area.`)
        if (typeof p.by === "string") fieldIn(p.list, p.by, `${at}, chart by`, ["choice"])
        else if (p.by && typeof p.by === "object" && typeof p.by.field === "string") {
          if (p.by.field !== "_created") fieldIn(p.list, p.by.field, `${at}, chart by`, ["date"])
          if (!["week", "month"].includes(p.by.bucket)) out.push(`${at}, chart: count by week or by month.`)
        } else out.push(`${at}, chart: "by" is a choice field, or a date field with week or month.`)
        if (p.kind === "donut" && typeof p.by !== "string") out.push(`${at}, chart: a donut shows parts of a whole, so it goes by a choice field, not by time.`)
        if (p.sum !== undefined) fieldIn(p.list, p.sum, `${at}, chart sum`, NUMERIC)
        conds(p.list, p.where, `${at}, chart`)
        break
      }
      case "form": {
        const fs = Array.isArray(p.fields) ? p.fields : [], l = listOf(s, p.list)
        if (!fs.length || fs.length > LIMITS.formFields) out.push(`${at}: a form asks for 1 to ${LIMITS.formFields} fields.`)
        for (const c of fs) { fieldIn(p.list, c, `${at}, form`); if (SYSTEM.includes(c)) out.push(`${at}, form: "${c}" is filled in by itself.`); else if (isFileField(fieldOf(l, c))) out.push(`${at}, form: "${fieldOf(l, c)!.label}" holds files, which are added on the saved ${l!.one.toLowerCase()}, not on a form.`) }
        if (l && fs.length && !fs.includes(l.title)) out.push(`${at}, form: it must ask for ${fieldOf(l, l.title)?.label ?? l.title}, which names each ${l.one.toLowerCase()}.`)
        if (p.required !== undefined && !Array.isArray(p.required)) out.push(`${at}, form: required is a list of its fields.`)
        else for (const r of p.required ?? []) if (!fs.includes(r)) out.push(`${at}, form: "${r}" is required but not on the form.`)
        if (p.button !== undefined && (typeof p.button !== "string" || !p.button.trim() || p.button.length > LIMITS.button)) out.push(`${at}, form: the button's words are 1 to ${LIMITS.button} characters.`)
        break
      }
      case "filter": {
        const fs = p.search === undefined ? [] : Array.isArray(p.search) ? p.search : null
        if (!fs) out.push(`${at}, filter: search is a list of fields.`)
        else {
          if (fs.length > LIMITS.search) out.push(`${at}, filter: search reads at most ${LIMITS.search} fields.`)
          for (const c of fs) fieldIn(p.list, c, `${at}, filter search`, TEXT_LIKE)
        }
        if (p.chip !== undefined) fieldIn(p.list, p.chip, `${at}, filter chips`, ["choice", "multi"])
        if (p.date !== undefined && p.date !== "_created") fieldIn(p.list, p.date, `${at}, filter date`, ["date"])
        if (!fs?.length && p.chip === undefined && p.date === undefined) out.push(`${at}, filter: give it something to filter by (search, chip or date).`)
        break
      }
      case "record_header": {
        const w = `${at}, record header`, lk = rec!.key
        if (p.subtitle !== undefined) plain(lk, p.subtitle, `${w} subtitle`)
        if (p.image !== undefined) fieldIn(lk, p.image, `${w} picture`, ["image"])
        if (p.contacts !== undefined) {
          if (!Array.isArray(p.contacts) || p.contacts.length > LIMITS.contacts) out.push(`${w}: contacts is a list of at most ${LIMITS.contacts} email or phone fields.`)
          else for (const c of p.contacts) fieldIn(lk, c, `${w} contact`, ["email", "phone"])
        }
        break
      }
      case "file_list": {
        const w = `${at}, file list`
        fieldIn(rec!.key, p.field, w, ["file", "image"])
        if (p.upload !== undefined && typeof p.upload !== "boolean") out.push(`${w}: upload is true or false.`)
        if (p.sort !== undefined && !FILE_SORTS.includes(p.sort)) out.push(`${w}: sort is ${FILE_SORTS.join(", ")}.`)
        break
      }
      case "comments": {
        const w = `${at}, comments`
        if (p.post !== undefined && typeof p.post !== "boolean") out.push(`${w}: post is true or false.`)
        if (p.max !== undefined && (!Number.isInteger(p.max) || p.max < 1 || p.max > LIMITS.comments)) out.push(`${w}: how many must be a whole number from 1 to ${LIMITS.comments}.`)
        break
      }
      case "progress": {
        const w = `${at}, progress`, goal = p.target
        if (goal !== undefined && !(typeof goal === "number" && Number.isFinite(goal) && goal > 0 && goal <= 1e12)) out.push(`${w}: the target is a number above 0.`)
        if (p.unit !== undefined && (typeof p.unit !== "string" || !p.unit.trim() || p.unit.length > LIMITS.unit)) out.push(`${w}: the unit is 1 to ${LIMITS.unit} characters.`)
        if (p.warn_below !== undefined && !(typeof p.warn_below === "number" && p.warn_below >= 0 && p.warn_below <= 100)) out.push(`${w}: warn_below is a percent of the target, 0 to 100.`)
        if (rec) {
          if (typeof p.field !== "string") out.push(`${w}: on a record page it needs "field", a number or percent field.`)
          else fieldIn(rec.key, p.field, w, ["number", "percent"])
          if (p.list !== undefined || p.sum !== undefined || p.by !== undefined || p.where !== undefined) out.push(`${w}: on a record page it shows this record's own field; leave out list, sum, by and where.`)
          const f = typeof p.field === "string" ? fieldOf(rec, p.field) : undefined
          if (goal === undefined && f && f.type !== "percent") out.push(`${w}: ${f.label} needs a target, a number above 0.`)
        } else {
          if (typeof p.list !== "string") out.push(`${w}: on a screen it needs "list", the list it counts.`)
          else if (!listOf(s, p.list)) out.push(`${w}: no list "${p.list}".`)
          else {
            if (p.sum !== undefined) fieldIn(p.list, p.sum, `${w} sum`, NUMERIC)
            if (p.by !== undefined) {
              fieldIn(p.list, p.by, `${w} by`, ["choice"])
              const n = fieldOf(listOf(s, p.list), p.by)?.options?.length ?? 0
              if (n > LIMITS.progressBars) out.push(`${w}: it draws up to ${LIMITS.progressBars} bars and ${fieldOf(listOf(s, p.list), p.by)!.label} has ${n} options.`)
            }
            conds(p.list, p.where, w)
          }
          if (goal === undefined) out.push(`${w}: on a screen it needs a target, a number above 0.`)
          if (p.field !== undefined) out.push(`${w}: "field" is for a record page; on a screen use list, sum and target.`)
        }
        break
      }
      case "gallery": {
        const w = `${at}, gallery`, lk = rec ? rec.key : p.list
        if (rec) { if (p.list !== undefined && p.list !== rec.key) out.push(`${w}: on a record page it shows this record's pictures; leave "list" out.`) }
        else if (typeof p.list !== "string") out.push(`${w}: on a screen it needs "list".`)
        if (typeof lk === "string") {
          fieldIn(lk, p.field, `${w} pictures`, ["image"])
          if (p.title !== undefined) plain(lk, p.title, `${w} title`)
          if (p.caption !== undefined) plain(lk, p.caption, `${w} caption`)
        }
        if (p.columns !== undefined && ![2, 3, 4].includes(p.columns as number)) out.push(`${w}: columns is 2, 3 or 4.`)
        break
      }
      case "buttons": {
        const w = `${at}, buttons`, items: unknown = p.items
        if (!Array.isArray(items) || !items.length || items.length > LIMITS.buttons) { out.push(`${w}: 1 to ${LIMITS.buttons} buttons.`); break }
        if (items.filter(x => x?.tone === "primary").length > 1) out.push(`${w}: only one button is primary.`)
        for (const it of items as ButtonItem[]) {
          if (!it || typeof it !== "object") { out.push(`${w}: each button is an object with a label and an action.`); continue }
          const bw = `${w}, "${typeof it.label === "string" ? it.label : ""}"`
          if (typeof it.label !== "string" || !it.label.trim() || it.label.length > LIMITS.button) out.push(`${w}: a button's label is 1 to ${LIMITS.button} characters.`)
          if (it.tone !== undefined && !BUTTON_TONES.includes(it.tone)) out.push(`${bw}: the tone is ${BUTTON_TONES.join(", ")}.`)
          if (it.confirm !== undefined && (typeof it.confirm !== "string" || !it.confirm.trim() || it.confirm.length > LIMITS.confirm)) out.push(`${bw}: what it asks first is 1 to ${LIMITS.confirm} characters.`)
          if (it.action === "add") {
            const bl = typeof it.list === "string" ? listOf(s, it.list) : undefined
            if (!bl) { out.push(`${bw}: "add" needs a list in the app.`); continue }
            const data = it.data === undefined ? {} : it.data
            if (!data || typeof data !== "object" || Array.isArray(data)) { out.push(`${bw}: data is the values to fill in, by field.`); continue }
            if (Object.keys(data).length > LIMITS.buttonData) out.push(`${bw}: it fills in at most ${LIMITS.buttonData} fields.`)
            for (const [k, v] of Object.entries(data).slice(0, LIMITS.buttonData)) {
              const f = fieldOf(bl, k)
              if (!f || SYSTEM.includes(k)) { out.push(`${bw}: ${bl.name} has no field "${k}".`); continue }
              if (isFileField(f)) { out.push(`${bw}: "${f.label}" holds files, which are added on the saved ${bl.one.toLowerCase()}.`); continue }
              try { clean(f, v) } catch (e) { out.push(`${bw}: ${(e as Error).message}`) }
            }
          } else if (it.action === "set") {
            if (!rec) { out.push(`${bw}: "set" changes a record, so it belongs on a record's page, not a screen.`); continue }
            const f = typeof it.field === "string" ? fieldOf(rec, it.field) : undefined
            if (!f || SYSTEM.includes(it.field!)) { out.push(`${bw}: ${rec.name} has no field "${it.field ?? ""}".`); continue }
            if (isFileField(f) || f.type === "link" || f.type === "multi") { out.push(`${bw}: a button can't set ${f.label}, a ${f.type === "link" ? "relation" : f.type === "multi" ? "multi" : "file"} field.`); continue }
            if (typeof it.value !== "string" || !it.value.trim() || it.value.length > 200) { out.push(`${bw}: "set" needs the value as words, up to 200 characters.`); continue }
            try { clean(f, it.value) } catch (e) { out.push(`${bw}: ${(e as Error).message}`) }
          } else if (it.action === "link") {
            if (!safeLink(it.url)) out.push(`${bw}: a link is an address that starts with https:// or mailto:.`)
          } else out.push(`${bw}: "${String((it as { action?: unknown }).action ?? "")}" is not something a button does. Buttons add (opens a new record), set (one field of this record) or link; they never start the crew.`)
        }
        break
      }
      case "needs": count(p.max, "needs"); break
      case "crew": break
      case "activity":
        count(p.max, "activity")
        if (p.lists !== undefined && !Array.isArray(p.lists)) out.push(`${at}, activity: lists is a list of list keys.`)
        else for (const k of p.lists ?? []) if (!listOf(s, k)) out.push(`${at}, activity: no list "${k}".`)
        break
      case "text":
        if (typeof p.text !== "string" || !p.text.trim()) out.push(`${at}: a text block needs words.`)
        else if (p.text.length > LIMITS.text) out.push(`${at}: a text block holds at most ${LIMITS.text} characters.`)
        if (p.tone !== undefined && !["plain", "note", "warning"].includes(p.tone)) out.push(`${at}, text: the tone is plain, note or warning.`)
        break
      case "section":
        if (typeof p.title !== "string" || !p.title.trim()) out.push(`${at}: a section needs a title.`)
        else if (p.title.length > LIMITS.title) out.push(`${at}: a section title holds at most ${LIMITS.title} characters.`)
        if (p.note !== undefined && typeof p.note !== "string") out.push(`${at}, section: its note is words.`)
        else if ((p.note?.length ?? 0) > LIMITS.note) out.push(`${at}, section "${p.title ?? ""}": its note holds at most ${LIMITS.note} characters.`)
        if (p.open !== undefined && !screenNames.has(p.open)) out.push(`${at}, section "${p.title}": it opens a screen that is not in the app ("${p.open}").`)
        holds(p.parts, `section "${p.title ?? ""}"`)
        break
      case "columns":
        if (!Array.isArray(p.cols) || p.cols.length < 2 || p.cols.length > 3) out.push(`${at}: columns needs 2 or 3 columns.`)
        else for (const c of p.cols) holds(c, "a column")
        break
      case "tabs":
        if (!Array.isArray(p.tabs) || p.tabs.length < 2 || p.tabs.length > LIMITS.tabs) out.push(`${at}: tabs needs 2 to ${LIMITS.tabs} tabs.`)
        else for (const t of p.tabs) { if (typeof t?.name !== "string" || !t.name.trim()) out.push(`${at}: every tab needs a name.`); else if (t.name.length > LIMITS.title) out.push(`${at}: a tab name holds at most ${LIMITS.title} characters.`); holds(t?.parts, `tab "${t?.name ?? ""}"`) }
        break
    }
    // looks (B2): only a look of that type, and only one that fits the block
    const look = (p as { look?: unknown }).look
    if (look !== undefined) {
      const named = LOOKS[type]
      if (!named) out.push(`${at}: a ${type} has one look; leave "look" out.`)
      else if (!named.includes(String(look))) out.push(`${at}: "${String(look)}" is not a ${type} look (${named.join(", ")}).`)
      else if (p.type === "board" && look === "lanes" && !p.lanes) out.push(`${at}, board: the lanes look needs "lanes", a choice field to make the rows.`)
      else if (p.type === "board" && look === "totals" && !p.total) out.push(`${at}, board: the totals look needs a total.`)
      else if (p.type === "cards" && look === "image" && !p.image) out.push(`${at}, cards: the image look needs "image", an image or url field.`)
    }
    if (p.type === "board" && p.lanes !== undefined) {
      fieldIn(p.list, p.lanes, `${at}, board lanes`, ["choice"])
      if (p.lanes === p.group) out.push(`${at}, board: lanes and columns are the same field; pick another for the lanes.`)
    }
  }
  /** A screen's (or the Overview's) blocks: at most 12 counting every block, layouts too. */
  const blocksIn = (parts: Part[], at: string) => {
    const all = flatParts(parts)
    if (all.length > LIMITS.blocks) out.push(`${at}: at most ${LIMITS.blocks} blocks (counting the ones inside sections, columns and tabs).`)
    const filtered = all.flatMap(p => (p.type === "filter" ? [p.list] : []))
    for (const k of new Set(filtered)) if (filtered.filter(x => x === k).length > 1) out.push(`${at}: one filter for ${listOf(s, k)?.name ?? k} on a screen, not two.`)
    for (const p of parts) block(p, at, 0)
  }

  if (!Array.isArray(s.screens) || !s.screens.length) out.push("An app needs at least one screen.")
  if ((s.screens ?? []).length > LIMITS.screens) out.push(`At most ${LIMITS.screens} screens.`)
  const screenKeys = new Set<string>(["", "overview", "crew", "data", "setup", "memory", "chat", "review"])
  for (const sc of s.screens ?? []) {
    const at = `Screen "${sc.name || sc.key}"`
    if (!KEY.test(sc.key ?? "") || screenKeys.has(sc.key)) out.push(`${at}: its key must be new, short lowercase words joined by _.`)
    screenKeys.add(sc.key)
    if (!sc.name?.trim()) out.push(`${at}: needs a name.`)
    if (!Array.isArray(sc.parts) || !sc.parts.length) { out.push(`${at}: needs at least one part.`); continue }
    blocksIn(sc.parts, at)
  }
  if (s.home !== undefined) {
    if (!Array.isArray(s.home) || !s.home.length) out.push("Overview: needs at least one block.")
    else blocksIn(s.home, "Overview")
  }
  // B4: each list's record layout (its own page's blocks)
  for (const l of s.lists) {
    if (l?.record === undefined || !Array.isArray(l.fields)) continue
    const at = recordPage(l.name || l.key)
    if (!Array.isArray(l.record) || !l.record.length) { out.push(`${at}: its layout needs at least one block. Leave it out for the plain page.`); continue }
    if (l.record.length > LIMITS.recordBlocks) out.push(`${at}: at most ${LIMITS.recordBlocks} blocks at the top (a section or columns can hold more).`)
    const all = flatParts(l.record)
    if (all.length > LIMITS.blocks) out.push(`${at}: at most ${LIMITS.blocks} blocks (counting the ones inside sections and columns).`)
    for (const t of ["record_header", "comments"]) if (all.filter(x => x.type === t).length > 1) out.push(`${at}: one ${t === "comments" ? "comments block" : "record header"}, not two.`)
    for (const p of l.record) block(p, at, 0, l)
  }
  numbers(s.overview ?? [], "Overview")
  const crew = normCrew(s.crew), memberKeys = new Set<string>(), dutyKeys = new Set<string>()
  if (crew.length > CREW_LIMITS.members) out.push(`At most ${CREW_LIMITS.members} in a crew: give a new duty to someone already on it.`)
  for (const m of crew) {
    const at = `Crew member "${m.name || m.key}"`
    if (!KEY.test(m.key ?? "") || memberKeys.has(m.key)) out.push(`${at}: its key must be new, short lowercase words joined by _.`)
    memberKeys.add(m.key)
    if (!m.name?.trim()) out.push(`${at}: needs a name.`)
    if (!["agent", "browser"].includes(m.kind)) out.push(`${at}: its kind is a AI agent or a browser agent.`)
    if (!m.duties.length) out.push(`${at}: has nothing to do.`)
    if (m.duties.length > CREW_LIMITS.duties) out.push(`${at}: at most ${CREW_LIMITS.duties} duties each.`)
    for (const d of m.duties) {
      const dw = `${at}, duty "${d.title || d.key}"`
      if (!KEY.test(d.key ?? "") || dutyKeys.has(d.key)) out.push(`${dw}: its key must be new, short lowercase words joined by _.`)
      dutyKeys.add(d.key)
      if (!d.title?.trim() || !d.does?.trim()) out.push(`${dw}: needs a title and what to do.`)
      else if (sendsOut(d) && !d.asks?.length) out.push(`${dw}: it sends to people, so it must ask first (asks).`)
      const st = d.starts
      if (!st) { out.push(`${dw}: needs what starts it.`); continue }
      if (st.on === "schedule") { if (!Array.isArray(st.days) || !st.days.length || !/^\d{1,2}:\d{2}$/.test(st.time ?? "")) out.push(`${dw}: a schedule needs days and a time like 09:00.`) }
      else if (!listOf(s, st.list)) out.push(`${dw}: starts on a list the app does not have.`)
      else if (st.on === "changed") fieldIn(st.list, st.field, `${dw}, starts`)
      else if (st.on === "quiet") { fieldIn(st.list, st.field, `${dw}, starts`, ["date"]); if (!(st.days > 0)) out.push(`${dw}: quiet for how many days?`) }
      if ("where" in st) conds(st.list, st.where, `${dw}, starts`)
    }
  }
  // stages 2 and 3 fill these; for now they are accepted and kept (never migrated later), so only their shape is held
  if (s.people !== undefined) {
    if (!Array.isArray(s.people)) out.push("People: a list of roles, each with a name and what they see.")
    else for (const p of s.people) if (typeof p?.name !== "string" || !p.name.trim() || typeof p.sees !== "string") out.push("People: each role needs a name and what they see.")
  }
  if (s.theme !== undefined) {
    const t: unknown = s.theme
    if (typeof t !== "object" || t === null || Array.isArray(t)) out.push("Theme: it is a set of choices, not a list or a word.")
    else for (const [k, v] of Object.entries(t)) {
      if (!(THEME_KEYS as readonly string[]).includes(k)) out.push(`Theme: "${k}" is not a look setting. Use ${orList(THEME_KEYS)}.`)
      else if (k === "accent" && !ACCENT_NAMES.includes(v as string)) out.push(`Theme: "${String(v)}" is not an accent. Pick ${orList(ACCENT_NAMES)}.`)
      else if (k === "density" && !(DENSITIES as readonly string[]).includes(v as string)) out.push(`Theme: "${String(v)}" is not a density. Pick ${orList(DENSITIES)}.`)
      else if (k === "corners" && !(CORNERS as readonly string[]).includes(v as string)) out.push(`Theme: "${String(v)}" is not a corner style. Pick ${orList(CORNERS)}.`)
    }
  }
  return [...new Set(out)]
}

// ---------- records against the spec ----------

export type Rec = { id: number; list: string; data: Record<string, unknown>; createdAt: string; updatedAt: string; source: string | null }

const DAY = 86_400_000
const startOfToday = (now: number) => { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime() }
export function valueOf(r: Rec, key: string): unknown {
  if (key === "_created") return r.createdAt
  if (key === "_updated") return r.updatedAt
  return r.data[key]
}
const isEmpty = (v: unknown) => v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length)
const time = (v: unknown) => { const t = typeof v === "string" || typeof v === "number" ? new Date(v).getTime() : NaN; return Number.isFinite(t) ? t : null }

const same = (v: unknown, want: unknown) => { const w = String(want ?? "").toLowerCase(); return Array.isArray(v) ? v.some(x => String(x).toLowerCase() === w) : String(v ?? "").toLowerCase() === w }
/** Does the record meet every condition? `now` is passed in so tests are steady. */
export function meets(r: Rec, where: Cond[] | undefined, now = Date.now()): boolean {
  for (const c of where ?? []) {
    const v = valueOf(r, c.field)
    switch (c.op) {
      // a multi (a list) "is" a value when it holds it
      case "is": if (!same(v, c.value)) return false; break
      case "not": if (same(v, c.value)) return false; break
      case "empty": if (!isEmpty(v)) return false; break
      case "filled": if (isEmpty(v)) return false; break
      case "gt": if (!(Number(v) > Number(c.value))) return false; break
      case "lt": if (!(Number(v) < Number(c.value))) return false; break
      case "within_days": { const t = time(v); if (t === null || now - t > Number(c.value) * DAY || t > now + DAY * 366) return false; break }
      case "older_than_days": { const t = time(v); if (t === null || now - t <= Number(c.value) * DAY) return false; break }
      case "before_today": { const t = time(v); if (t === null || t >= startOfToday(now)) return false; break }
      case "by_today": { const t = time(v); if (t === null || t >= startOfToday(now) + DAY) return false; break }
      case "after_today": { const t = time(v); if (t === null || t < startOfToday(now) + DAY) return false; break }
    }
  }
  return true
}

/** A number on a screen: a count, or a sum of a field, over the records that meet its conditions. */
export function figure(n: Number_, recs: Rec[], now = Date.now()) {
  const rows = recs.filter(r => r.list === n.list && meets(r, n.where, now))
  const value = n.sum ? rows.reduce((t, r) => t + (Number(valueOf(r, n.sum!)) || 0), 0) : rows.length
  return { value, rows }
}

/** A value made fit for its field (what the person typed, what an import or the AI gave). Throws a plain reason. */
export function clean(f: Field, v: unknown): unknown {
  // B3 (P70): files reach a record only through the person's upload on it; no other writer may point a record at a file
  if (isFileField(f)) throw new Error(`${f.label} holds ${f.type === "image" ? "pictures" : "files"}, which are added on the record itself, one upload at a time. It can't be set here.`)
  if (isEmpty(v)) return null
  if (f.type === "multi") {
    const parts = (Array.isArray(v) ? v.map(x => String(x ?? "")) : String(v).split(",")).map(x => x.trim()).filter(Boolean)
    const out: string[] = []
    for (const p of parts) {
      const o = f.options?.find(x => x.toLowerCase() === p.toLowerCase())
      if (!o) throw new Error(`${f.label} takes only: ${f.options?.join(", ")}.`)
      if (!out.includes(o)) out.push(o)
    }
    return out.length ? out : null
  }
  if (typeof v === "object") throw new Error(`${f.label} takes one value, not a list.`)
  const s = String(v).trim()
  switch (f.type) {
    case "percent": {
      const n = Number(s.replace(/%$/, "").trim())
      if (!/[0-9]/.test(s) || !Number.isFinite(n) || n < 0 || n > 100) throw new Error(`${f.label} must be a number from 0 to 100.`)
      return Math.round(n * 100) / 100
    }
    case "number": case "money": {
      const n = Number(s.replace(/[^0-9.\-]/g, ""))
      if (!Number.isFinite(n) || !/[0-9]/.test(s)) throw new Error(`${f.label} must be a number.`)
      return n
    }
    case "yesno": return /^(yes|y|true|1|on)$/i.test(s)
    case "date": {
      if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10)
      const pad = (n: number) => String(n).padStart(2, "0")
      // 3/11/2026: day first (as most of the world writes it), unless the second part can only be a day
      const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/.exec(s)
      if (m) {
        let [d, mo] = [+m[1], +m[2]]
        if (mo > 12 && d <= 12) [d, mo] = [mo, d]
        const y = m[3].length === 2 ? 2000 + +m[3] : +m[3]
        if (mo < 1 || mo > 12 || d < 1 || d > 31) throw new Error(`${f.label} must be a date.`)
        return `${y}-${pad(mo)}-${pad(d)}`
      }
      const t = new Date(s)
      if (!Number.isFinite(t.getTime())) throw new Error(`${f.label} must be a date.`)
      return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`
    }
    case "choice": {
      const o = f.options?.find(x => x.toLowerCase() === s.toLowerCase())
      if (!o) throw new Error(`${f.label} must be one of: ${f.options?.join(", ")}.`)
      return o
    }
    case "email": if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) throw new Error(`${f.label} must be an email address.`); return s.toLowerCase()
    case "link": { const n = Number(s); if (!Number.isInteger(n)) throw new Error(`${f.label} must point to a record.`); return n }
    case "long": return s.slice(0, 20_000)
    default: return s.slice(0, 2_000)
  }
}

/** A value in words, for cards, tables and the story. */
export function shown(f: Field | undefined, v: unknown): string {
  if (isEmpty(v)) return ""
  if (!f) return String(v)
  switch (f.type) {
    case "money": return new Intl.NumberFormat(undefined, { style: "currency", currency: f.currency || "USD", maximumFractionDigits: 0 }).format(Number(v))
    case "number": return Number(v).toLocaleString()
    case "yesno": return v ? "Yes" : "No"
    case "percent": return `${Number(v).toLocaleString(undefined, { maximumFractionDigits: 1 })}%`
    case "multi": return picksOf(v).join(", ")
    case "image": { const n = filesOf(v).length; return n ? `${n} picture${n === 1 ? "" : "s"}` : "" }
    case "file": { const n = filesOf(v).length; return n ? `${n} file${n === 1 ? "" : "s"}` : "" }
    case "date": { const d = new Date(String(v)); return Number.isFinite(d.getTime()) ? d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: new Date().getFullYear() === d.getFullYear() ? undefined : "numeric" }) : String(v) }
    default: return String(v)
  }
}

// ---------- in words, for the plan and the app (never "screen", "record", "field") ----------

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1)
/** The conditions as a short phrase: "with a next follow-up, not Won or Lost". */
export function condWords(l: List | undefined, where: Cond[] | undefined): string {
  const out: string[] = [], nots = new Map<string, string[]>()
  for (const c of where ?? []) {
    const label = c.field === "_created" ? "added" : c.field === "_updated" ? "changed" : lower(fieldOf(l, c.field)?.label ?? c.field)
    switch (c.op) {
      case "not": nots.set(label, [...(nots.get(label) ?? []), String(c.value)]); break
      case "is": out.push(String(c.value)); break
      case "filled": out.push(`with a ${label}`); break
      case "empty": out.push(`with no ${label}`); break
      case "gt": out.push(`with ${label} over ${c.value}`); break
      case "lt": out.push(`with ${label} under ${c.value}`); break
      case "within_days": out.push(c.field.startsWith("_") ? `${label} in the last ${c.value} days` : `with ${label} within ${c.value} days`); break
      case "older_than_days": out.push(`with ${label} more than ${c.value} days ago`); break
      case "before_today": out.push(`with ${label} before today`); break
      case "by_today": out.push(`with ${label} today or earlier`); break
      case "after_today": out.push(`with ${label} after today`); break
    }
  }
  for (const [, vs] of nots) out.push(`not ${vs.join(" or ")}`)
  return out.join(", ")
}

/** One view in words: "Leads by stage", "Leads with a next follow-up, not Won or Lost, soonest first". */
export function viewWords(s: AppSpec, sc: Screen): string {
  const p = firstData(sc.parts)
  if (!p) {
    const all = flatParts(sc.parts), b = all.find(x => x.type === "cards" || x.type === "calendar" || x.type === "chart" || x.type === "form")
    if (b && "list" in b) {
      const l = listOf(s, b.list), name = l?.name ?? b.list
      if (b.type === "calendar") return `${name} by ${lower(fieldOf(l, b.date)?.label ?? b.date)}`
      if (b.type === "chart") return typeof b.by === "string" ? `${name} by ${lower(fieldOf(l, b.by)?.label ?? b.by)}` : `${name} by ${b.by?.bucket ?? "week"}`
      if (b.type === "form") return `Add ${l?.one.toLowerCase() ?? "one"}`
      return [name, condWords(l, b.where)].filter(Boolean).join(", ")
    }
    const n = all.find(x => x.type === "numbers"); return n?.type === "numbers" ? n.items.map(x => x.label).join(", ") : ""
  }
  const l = listOf(s, p.list), name = l?.name ?? p.list
  if (p.type === "board") return [`${name} by ${lower(fieldOf(l, p.group)?.label ?? p.group)}`, condWords(l, p.where)].filter(Boolean).join(", ")
  const sort = p.sort ? (() => {
    const f = fieldOf(l, p.sort.field), date = p.sort.field.startsWith("_") || f?.type === "date"
    return date ? (p.sort.desc ? "newest first" : "soonest first") : f && ["number", "money"].includes(f.type) ? (p.sort.desc ? "largest first" : "smallest first") : "A to Z"
  })() : ""
  const cond = condWords(l, p.where)
  return [cond ? `${name} ${/^(with|not|added|changed)\b/.test(cond) ? "" : "that are "}${cond}`.replace("  ", " ") : `Every ${l?.one.toLowerCase() ?? "one"}`, sort].filter(Boolean).join(", ")
}

/** The list's main choice field (its stages), if any: the board's group, else the first choice. */
export function stagesOf(s: AppSpec, l: List): Field | undefined {
  const board = flatParts(s.screens.flatMap(x => x.parts)).find(p => p.type === "board" && p.list === l.key) as { group: string } | undefined
  return fieldOf(l, board?.group ?? "") ?? l.fields.find(f => f.type === "choice")
}

/** When a member starts, in words: "When a lead is added", "When a lead's next follow-up is 3 days past". */
export function startWords(s: AppSpec, st: Start): string {
  if (st.on === "schedule") {
    const all = ["mon", "tue", "wed", "thu", "fri"]
    const days = st.days.length === 7 ? "Every day" : all.every(d => st.days.includes(d)) && st.days.length === 5 ? "Every weekday" : `Every ${st.days.join(", ")}`
    return `${days} at ${st.time}`
  }
  const l = listOf(s, st.list), where = "where" in st ? st.where ?? [] : []
  // "is" conditions read best before the word: "a Contacted lead"; any others go after it in brackets
  const is = where.filter(c => c.op === "is").map(c => String(c.value)), rest = where.filter(c => c.op !== "is")
  const one = `${is.length ? `${is.join(" ")} ` : ""}${l?.one.toLowerCase() ?? "item"}`
  const extra = rest.length ? ` (${condWords(l, rest)})` : ""
  const a = /^[aeiou]/i.test(one) ? "an" : "a"
  if (st.on === "added") return `When ${a} ${one} is added${extra}`
  if (st.on === "changed") return `When ${a} ${one}'s ${lower(fieldOf(l, st.field)?.label ?? st.field)} becomes ${st.to}`
  return `When ${a} ${one}'s ${lower(fieldOf(l, st.field)?.label ?? st.field)} is ${st.days} days past${extra}`
}
