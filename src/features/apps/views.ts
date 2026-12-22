// The B2 blocks' sums, done in plain code so they are tested apart from the drawing (`blocks-view.tsx`): chart groups and time
// buckets, calendar days, the filter's matching, the form's checks and the numbers' weekly trend. Pure, no React.
//
// Days are "YYYY-MM-DD" keys everywhere. A date field holds a date-only string, which `new Date()` would read as midnight UTC and
// so put on the day before west of Greenwich; it is taken as it is. A full time (`_created`) is read in the person's own zone.
import { clean, fieldOf, filesOf, LIMITS, listOf, meets, picksOf, valueOf, type AppSpec, type Field, type FileSort, type FileValue, type List, type Number_, type Part, type Rec } from "./spec"

// ---------- days ----------

const pad = (n: number) => String(n).padStart(2, "0")
const keyOfUtc = (t: number) => { const d = new Date(t); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}` }
const utcOf = (key: string) => Date.UTC(+key.slice(0, 4), +key.slice(5, 7) - 1, +key.slice(8, 10))

/** A value as the day it falls on, or null. */
export function dayKey(v: unknown): string | null {
  if (typeof v !== "string" && typeof v !== "number") return null
  const s = String(v).trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s
  const d = new Date(s)
  return Number.isFinite(d.getTime()) ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` : null
}
export const todayKey = (now = Date.now()) => dayKey(new Date(now).toISOString())!
export const addDays = (key: string, n: number) => keyOfUtc(utcOf(key) + n * 86_400_000)
/** 0 is Monday. */
export const weekday = (key: string) => (new Date(utcOf(key)).getUTCDay() + 6) % 7
export const weekStart = (key: string) => addDays(key, -weekday(key))
export const monthStart = (key: string) => `${key.slice(0, 7)}-01`
export const addMonths = (key: string, n: number) => { const d = new Date(utcOf(monthStart(key))); d.setUTCMonth(d.getUTCMonth() + n); return keyOfUtc(d.getTime()) }
export const daysBetween = (a: string, b: string) => Math.round((utcOf(b) - utcOf(a)) / 86_400_000)
export const weekOf = (key: string) => Array.from({ length: 7 }, (_, i) => addDays(weekStart(key), i))
/** A month as whole weeks, Monday first: 4 to 6 rows of 7 day keys (days of the months either side included). */
export function monthGrid(key: string): string[][] {
  const first = monthStart(key), last = addDays(addMonths(first, 1), -1)
  const rows: string[][] = []
  for (let d = weekStart(first); d <= last; d = addDays(d, 7)) rows.push(weekOf(d))
  return rows
}

// ---------- calendar ----------

/** How long one record may span on a calendar, so a wrong end date never fills a year. */
export const MAX_SPAN = 62
/** The records of a calendar by day: each on its date, and on every day to its end when it has one. Records with no date are
 *  counted apart (`undated`), so the block can say so. */
export function calendarDays(recs: Rec[], date: string, end?: string): { days: Map<string, Rec[]>; undated: number } {
  const days = new Map<string, Rec[]>()
  let undated = 0
  const put = (k: string, r: Rec) => { const a = days.get(k); if (a) a.push(r); else days.set(k, [r]) }
  for (const r of recs) {
    const from = dayKey(valueOf(r, date))
    if (!from) { undated++; continue }
    const to = end ? dayKey(valueOf(r, end)) : null
    const span = to && to > from ? Math.min(daysBetween(from, to), MAX_SPAN) : 0
    for (let i = 0; i <= span; i++) put(addDays(from, i), r)
  }
  return { days, undated }
}

/** The agenda: today and the next `ahead` days that hold records, in order; the days before today apart, as "Earlier". */
export function agenda(days: Map<string, Rec[]>, today: string, ahead = 30): { next: [string, Rec[]][]; earlier: [string, Rec[]][] } {
  const keys = [...days.keys()].sort(), last = addDays(today, ahead)
  return {
    next: keys.filter(k => k >= today && k <= last).map(k => [k, days.get(k)!]),
    earlier: keys.filter(k => k < today).map(k => [k, days.get(k)!]),
  }
}

/** A day cell holds at most 3 records: more than 3 shows 2 and a "+N" (N the rest, counting the third), which opens that day's list. */
export const DAY_CAP = 3
export function capDay<T>(rs: T[]): { shown: T[]; more: number } {
  return rs.length > DAY_CAP ? { shown: rs.slice(0, DAY_CAP - 1), more: rs.length - (DAY_CAP - 1) } : { shown: rs, more: 0 }
}
/** A list view draws at most `LIST_CAP` rows; the rest is a quiet "and N more" line. */
export const LIST_CAP = 50
export function capList<T>(rs: T[], max = LIST_CAP): { shown: T[]; more: number } {
  return rs.length > max ? { shown: rs.slice(0, max), more: rs.length - max } : { shown: rs, more: 0 }
}

/** Day groups (the agenda's) drawn up to `max` records in all, in order; `more` is the records left out. */
export function capGroups<T>(groups: [string, T[]][], max = LIST_CAP): { shown: [string, T[]][]; more: number } {
  const shown: [string, T[]][] = []
  let left = max, more = 0
  for (const [k, rs] of groups) {
    if (left <= 0) { more += rs.length; continue }
    const take = rs.slice(0, left)
    shown.push([k, take]); left -= take.length; more += rs.length - take.length
  }
  return { shown, more }
}

// ---------- chart ----------

export type { ChartGroup as Group } from "@/widgets/chart-axis"
import type { ChartGroup as Group } from "@/widgets/chart-axis"

/** A chart's bars (or slices, or points): by a choice field, each option in its order (none left out, so a stage with nothing shows
 *  0), then any value that is no option, then "No <field>"; past `LIMITS.chartGroups` the rest are summed as "Other". Over time: the
 *  last 8 weeks (Monday first) or 6 months, oldest left, the current one last; records outside are not counted. `sum` adds a number
 *  field (empty counts 0), else each record counts 1. */
export function chartGroups(part: Extract<Part, { type: "chart" }>, l: List | undefined, recs: Rec[], now = Date.now()): Group[] {
  const rows = recs.filter(r => r.list === part.list && meets(r, part.where, now))
  const amount = (r: Rec) => (part.sum ? Number(valueOf(r, part.sum)) || 0 : 1)
  if (typeof part.by === "string") {
    const f = fieldOf(l, part.by), options = f?.options ?? []
    const out = new Map<string, Group>(options.map(o => [o, { key: o, label: o, value: 0 }]))
    const none: Group = { key: "", label: `No ${(f?.label ?? part.by).toLowerCase()}`, value: 0 }
    let anyNone = false
    for (const r of rows) {
      const v = valueOf(r, part.by)
      if (v === undefined || v === null || v === "") { none.value += amount(r); anyNone = true; continue }
      const k = String(v), hit = options.find(o => o.toLowerCase() === k.toLowerCase()) ?? k
      const g = out.get(hit) ?? { key: hit, label: hit, value: 0 }
      g.value += amount(r)
      out.set(hit, g)
    }
    const all = [...out.values(), ...(anyNone ? [none] : [])]
    if (all.length <= LIMITS.chartGroups) return all
    const keep = all.slice(0, LIMITS.chartGroups - 1)
    return [...keep, { key: "__other", label: "Other", value: all.slice(LIMITS.chartGroups - 1).reduce((t, g) => t + g.value, 0) }]
  }
  const { field, bucket } = part.by
  const today = todayKey(now)
  const starts = bucket === "month"
    ? Array.from({ length: 6 }, (_, i) => addMonths(today, i - 5))
    : Array.from({ length: 8 }, (_, i) => addDays(weekStart(today), (i - 7) * 7))
  const out: Group[] = starts.map(k => ({ key: k, label: bucketLabel(k, bucket), value: 0 }))
  const end = bucket === "month" ? addMonths(today, 1) : addDays(weekStart(today), 7)
  for (const r of rows) {
    const d = dayKey(valueOf(r, field))
    if (!d || d < starts[0] || d >= end) continue
    let i = starts.length - 1
    while (i > 0 && d < starts[i]) i--
    out[i].value += amount(r)
  }
  return out
}
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
/** "Nov" for a month, "24 Nov" (the Monday) for a week. */
export const bucketLabel = (key: string, bucket: "week" | "month") => bucket === "month" ? MONTHS[+key.slice(5, 7) - 1] : `${+key.slice(8, 10)} ${MONTHS[+key.slice(5, 7) - 1]}`

/** The numbers' trend look: each of the last 8 weeks (oldest first), the count or sum of the matching records added that week. */
export function weekly(n: Number_, recs: Rec[], now = Date.now()): number[] {
  return chartGroups({ type: "chart", list: n.list, kind: "bars", by: { field: "_created", bucket: "week" }, sum: n.sum, where: n.where }, undefined, recs, now).map(g => g.value)
}

// ---------- filter ----------

export type When = "" | "week" | "month" | "30"
export const WHENS: { key: When; label: string }[] = [{ key: "", label: "Any time" }, { key: "week", label: "This week" }, { key: "month", label: "This month" }, { key: "30", label: "Last 30 days" }]
export type FilterState = { q: string; chips: string[]; when: When }
export const NO_FILTER: FilterState = { q: "", chips: [], when: "" }
export const filterOn = (s: FilterState | undefined) => !!s && (!!s.q.trim() || s.chips.length > 0 || !!s.when)

/** The days a date range covers, both ends included. */
export function whenRange(when: When, now = Date.now()): [string, string] | null {
  const t = todayKey(now)
  if (when === "week") return [weekStart(t), addDays(weekStart(t), 6)]
  if (when === "month") return [monthStart(t), addDays(addMonths(t, 1), -1)]
  if (when === "30") return [addDays(t, -29), t]
  return null
}

/** Does a record pass a filter bar? Search: every word found in one of the search fields (case ignored). Chips: its choice is one
 *  of the picked ones (none picked is all). Date: its date in the range (no date is out once a range is picked). */
export function passes(r: Rec, f: Extract<Part, { type: "filter" }>, s: FilterState, now = Date.now()): boolean {
  const words = s.q.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length && f.search?.length) {
    const hay = f.search.map(k => String(valueOf(r, k) ?? "")).join(" ").toLowerCase()
    if (!words.every(w => hay.includes(w))) return false
  }
  if (s.chips.length && f.chip) {
    // a choice is one of the picked; a multi (B3) holds at least one of them
    const v = valueOf(r, f.chip), have = (Array.isArray(v) ? picksOf(v) : [String(v ?? "")]).map(x => x.toLowerCase())
    if (!s.chips.some(c => have.includes(c.toLowerCase()))) return false
  }
  const range = f.date ? whenRange(s.when, now) : null
  if (range) {
    const d = dayKey(valueOf(r, f.date!))
    if (!d || d < range[0] || d > range[1]) return false
  }
  return true
}
/** The records with a filter applied to its own list; every other list's records pass untouched. */
export const narrow = (recs: Rec[], f: Extract<Part, { type: "filter" }>, s: FilterState, now = Date.now()) => filterOn(s) ? recs.filter(r => r.list !== f.list || passes(r, f, s, now)) : recs

/** The filter state in a URL query (`?q=`, `?chip=` (comma list), `?when=`), and back. A second filter on a screen keys by its list. */
export function readFilter(search: string, list: string, first: boolean): FilterState {
  const p = new URLSearchParams(search), k = (x: string) => (first ? x : `${x}.${list}`)
  const when = p.get(k("when")) ?? ""
  return { q: p.get(k("q")) ?? "", chips: (p.get(k("chip")) ?? "").split(",").map(x => x.trim()).filter(Boolean), when: (WHENS.some(w => w.key === when) ? when : "") as When }
}
export function writeFilter(search: string, list: string, first: boolean, s: FilterState): string {
  const p = new URLSearchParams(search), k = (x: string) => (first ? x : `${x}.${list}`)
  const set = (x: string, v: string) => (v ? p.set(k(x), v) : p.delete(k(x)))
  set("q", s.q); set("chip", s.chips.join(",")); set("when", s.when)
  const out = p.toString()
  return out ? `?${out}` : ""
}

// ---------- form ----------

/** A form's values checked as the server will: what is still needed (required and empty, by label) and what does not fit its
 *  field (the same `clean()` the records route uses, so the words match), and the cleaned data to send. */
export function formCheck(l: List, fields: string[], required: string[], values: Record<string, unknown>): { missing: string[]; wrong: string[]; data: Record<string, unknown> } {
  const missing: string[] = [], wrong: string[] = [], data: Record<string, unknown> = {}
  const empty = (v: unknown) => v === undefined || v === null || (typeof v === "string" && !v.trim())
  for (const k of fields) {
    const f: Field | undefined = fieldOf(l, k)
    if (!f) continue
    const v = values[k]
    if (empty(v)) { if (required.includes(k) || k === l.title) missing.push(f.label); continue }
    try { const c = clean(f, v); if (c !== null) data[k] = c } catch (e) { wrong.push((e as Error).message) }
  }
  return { missing, wrong, data }
}

// ---------- chart axis ----------

// moved to the kit with the chart drawing (X5, 30 Nov): one chart for app screens and Captain's chat
export { axisTicks } from "@/widgets/chart-axis"

// ---------- form default ----------

/** What a form's field shows: what was typed, else (for the list's stage) the first stage, the value a save fills in when the
 *  stage is left untouched. So what you see is what is saved. */
export function formValue(vals: Record<string, unknown>, f: Field, stage?: Field): unknown {
  if (f.key in vals) return vals[f.key]
  return stage && stage.key === f.key ? stage.options?.[0] : undefined
}

// ---------- relation (B3) ----------

/** What points at a record: for each relation field in any list that links to this record's list, the live records whose value is
 *  this record's id, newest first. Reads every record given (the app's records load whole; fine at today's sizes). */
export function relatedOf(spec: AppSpec, rec: Rec, recs: Rec[]): { list: List; field: Field; rows: Rec[] }[] {
  const out: { list: List; field: Field; rows: Rec[] }[] = []
  for (const l of spec.lists) for (const f of l.fields) {
    if (f.type !== "link" || f.to !== rec.list) continue
    out.push({ list: l, field: f, rows: recs.filter(r => r.list === l.key && r.id !== rec.id && Number(r.data[f.key]) === rec.id) })
  }
  return out
}
/** The record a relation value points at, when it is still there. */
export const linkedRec = (spec: AppSpec, f: Field, v: unknown, recs: Rec[]) => { const to = listOf(spec, f.to ?? ""), id = Number(v); return to && Number.isInteger(id) ? recs.find(r => r.id === id && r.list === to.key) : undefined }

// ---------- record blocks (B4): progress, gallery, contacts, files, comments ----------

/** A value against a target, in plain sums. `pct` is the truth (it can pass 100); `bar` is what is drawn (0 to 100). `warn` is true
 *  when the truth is below `warn_below` percent of the target: amber on the bar, and the words say it too. */
export function progressOf(value: number, target: number, warnBelow?: number): { pct: number; bar: number; warn: boolean; over: boolean } {
  const v = Number.isFinite(value) ? value : 0
  const pct = target > 0 ? Math.round((v / target) * 100) : 0
  return { pct, bar: Math.max(0, Math.min(100, pct)), warn: warnBelow !== undefined && target > 0 && (v / target) * 100 < warnBelow, over: pct > 100 }
}

export type Bar = { key: string; label: string; value: number; target: number } & ReturnType<typeof progressOf>
/** A screen's progress bars: one for the list (the sum of `sum`, else a count, of the records that meet `where`), or with `by` one
 *  per choice option in order (at most 8), each against the same target. */
export function progressBars(part: Extract<Part, { type: "progress" }>, l: List | undefined, recs: Rec[], now = Date.now()): Bar[] {
  const target = Number(part.target) > 0 ? Number(part.target) : 0
  const rows = recs.filter(r => r.list === part.list && meets(r, part.where, now))
  const amount = (r: Rec) => (part.sum ? Number(valueOf(r, part.sum)) || 0 : 1)
  const bar = (key: string, label: string, value: number): Bar => ({ key, label, value, target, ...progressOf(value, target, part.warn_below) })
  if (!part.by) return [bar("", fieldOf(l, part.sum ?? "")?.label ?? l?.name ?? "", rows.reduce((t, r) => t + amount(r), 0))]
  const f = fieldOf(l, part.by)
  return (f?.options ?? []).slice(0, LIMITS.progressBars).map(o => bar(o, o, rows.filter(r => String(valueOf(r, part.by!) ?? "").toLowerCase() === o.toLowerCase()).reduce((t, r) => t + amount(r), 0)))
}

/** A record's own number against its target (a percent field's is 100 when none is given). Null when the field is empty or has no target. */
export function recordProgress(part: Extract<Part, { type: "progress" }>, l: List | undefined, rec: Rec): Bar | null {
  const f = fieldOf(l, part.field ?? ""), v = rec.data[part.field ?? ""]
  if (!f || v === undefined || v === null || v === "" || !Number.isFinite(Number(v))) return null
  const target = Number(part.target) > 0 ? Number(part.target) : f.type === "percent" ? 100 : 0
  if (!target) return null
  return { key: f.key, label: f.label, value: Number(v), target, ...progressOf(Number(v), target, part.warn_below) }
}
/** "62%" with the truth when it is over; "of 50,000 USD" for the target. */
export const progressWords = (b: Pick<Bar, "value" | "target">, unit?: string) => {
  // the percent is already on the bar's right; these words give the two numbers. A symbol unit ($, %) sits against the number, a word goes after it
  const n = (v: number) => {
    const t = v.toLocaleString()
    if (!unit) return t
    if (unit === "%") return `${t}%`
    return unit.length <= 2 && !/[A-Za-z0-9]/.test(unit) ? `${unit}${t}` : `${t} ${unit}`
  }
  return `${n(b.value)} of ${n(b.target)}`
}

/** The first picture (with a link) of each record of a list, newest first, at most `max` (24). A record with no picture, or whose
 *  link is not there, is left out. */
export function galleryPicks(recs: Rec[], list: string, field: string, max: number = LIMITS.gallery): { rec: Rec; file: FileValue }[] {
  return recs.filter(r => r.list === list)
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : b.id - a.id))
    .flatMap(r => { const file = filesOf(r.data[field]).find(f => !!f.url); return file ? [{ rec: r, file }] : [] })
    .slice(0, max)
}
/** Every picture of one record's image field that has a link, in the order they were added. */
export const recordPictures = (rec: Rec, field: string): FileValue[] => filesOf(rec.data[field]).filter(f => !!f.url)

/** A file list in order: newest first (the last added), by name, or largest first. */
export function sortFiles(files: FileValue[], sort: FileSort = "newest"): FileValue[] {
  if (sort === "name") return [...files].sort((a, b) => a.name.localeCompare(b.name))
  if (sort === "size") return [...files].sort((a, b) => b.size - a.size)
  return [...files].reverse()
}

/** A contact button's address from a field value, or null (empty, or not an address): Call `tel:` (digits and a leading + only),
 *  Email `mailto:` (percent-encoded). Never the raw value in a link. */
export function contactHref(type: "email" | "phone", value: unknown): { href: string; label: "Email" | "Call" } | null {
  if (typeof value !== "string") return null
  const v = value.trim()
  if (type === "phone") {
    const n = v.replace(/[^0-9+]/g, "").replace(/(?!^)\+/g, "")
    return n.replace(/\D/g, "").length >= 4 && n.length <= 20 ? { href: `tel:${n}`, label: "Call" } : null
  }
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) && v.length <= 254 ? { href: `mailto:${encodeURIComponent(v)}`, label: "Email" } : null
}

/** A story row that is a comment or crew note, with its text. */
export type Note = { id: number; by: { kind: string; name: string }; text: string; at: string; need?: string }
/** The comment thread of a record: its story's notes, newest first, at most `max`. Plain text only (a note's `after.note`). */
export function notesOf(story: { id: number; by: { kind: string; name: string }; what: string; after: Record<string, unknown> | null; at: string }[], max = 20): Note[] {
  return story.filter(c => c.what === "note" && typeof c.after?.note === "string" && c.after.note.trim())
    .sort((a, b) => b.id - a.id).slice(0, max)
    .map(c => ({ id: c.id, by: c.by, text: String(c.after!.note), at: c.at, ...(typeof c.after!.need === "string" ? { need: c.after!.need } : {}) }))
}
