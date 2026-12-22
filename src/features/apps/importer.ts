// Bringing data in (the plan: "a big part of v1"): a file or a pasted table becomes records. Pure, shared by the server
// and the screens, tested in importer.test.ts. The AI only proposes which column goes to which field and what each
// odd value means (server/ai.ts); this code reads the table, applies those matches, finds what's odd, and says it.
import { clean, fieldOf, isFileField, type AppSpec, type Field, type FieldType, type List, type Rec } from "./spec"

export const MAX_ROWS = 5000

/** A CSV, TSV, semicolon file or a table pasted from a sheet or a chat (markdown pipes too). The first row names the columns. */
export function readTable(text: string): { columns: string[]; rows: string[][] } {
  const src = text.replace(/^﻿/, "").replace(/\r\n?/g, "\n").trim()
  if (!src) return { columns: [], rows: [] }
  const lines = src.split("\n")
  // a markdown table: | a | b |, with a |---| line
  if (/^\s*\|.*\|\s*$/.test(lines[0])) {
    const cells = (l: string) => l.trim().replace(/^\||\|$/g, "").split("|").map(c => c.trim())
    const rows = lines.filter(l => /\|/.test(l) && !/^\s*\|?\s*:?-{2,}/.test(l)).map(cells)
    return { columns: rows[0] ?? [], rows: rows.slice(1, MAX_ROWS + 1) }
  }
  const first = lines[0]
  const delim = ["\t", ",", ";", "|"].map(d => [d, first.split(d).length] as const).sort((a, b) => b[1] - a[1])[0][0]
  const out: string[][] = []
  let row: string[] = [], cell = "", quoted = false
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i++ }
      else if (ch === '"') quoted = false
      else cell += ch
    } else if (ch === '"' && cell === "") quoted = true
    else if (ch === delim) { row.push(cell.trim()); cell = "" }
    else if (ch === "\n") { row.push(cell.trim()); out.push(row); row = []; cell = ""; if (out.length > MAX_ROWS) break }
    else cell += ch
  }
  if (cell || row.length) { row.push(cell.trim()); out.push(row) }
  const rows = out.filter(r => r.some(c => c !== ""))
  return { columns: (rows[0] ?? []).map((c, i) => c || `Column ${i + 1}`), rows: rows.slice(1, MAX_ROWS + 1) }
}

/** For the AI: each column's name, a few values, and its distinct values when there are few (so it can match a status). */
export function profile(columns: string[], rows: string[][]) {
  return columns.map((c, i) => {
    const vals = rows.map(r => r[i] ?? "").filter(Boolean)
    const distinct = [...new Set(vals)]
    return { column: c, examples: distinct.slice(0, 4), few: distinct.length && distinct.length <= 12 ? distinct : null, filled: vals.length }
  })
}

/** Which column feeds which field (by column index; null leaves it out), and what an odd value means for a choice field. */
export type Matches = { columns: (string | null)[]; values: Record<string, Record<string, string | null>>
  /** Useful columns that fit no field: proposed as new details (mostly filled, 3 at most), each on or off with one tap. */
  add?: Proposed[] }
export type Proposed = { index: number; label: string; type: FieldType; options?: string[]; currency?: string; on: boolean }

/** Exact names first (label or key), so nothing obvious waits on the AI and a missing AI still works. */
export function guess(l: List, columns: string[]): Matches {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "")
  const used = new Set<string>()
  return {
    columns: columns.map(c => {
      const f = l.fields.find(x => !used.has(x.key) && !isFileField(x) && (norm(x.label) === norm(c) || norm(x.key) === norm(c)))
      if (f) used.add(f.key)
      return f?.key ?? null
    }),
    values: {},
  }
}

export type Review = {
  total: number
  /** Rows that come in as new records. */
  ready: number
  /** Rows matching a record already in the list (same email, else same name): skipped or used to fill its gaps. */
  existing: { row: number; record: number; title: string }[]
  /** Rows that repeat an earlier row of the same file: left out. */
  repeats: number
  /** Rows with nothing in the field that names a record: left out. */
  untitled: number
  /** Values that don't fit their field (left empty), per field, with a few examples. */
  odd: { field: string; label: string; count: number; examples: string[] }[]
  /** Choice fields whose values are not all matched yet: the one question to ask. */
  unmatched: { field: string; label: string; options: string[]; values: string[] }[]
  /** The first rows as they would come in. */
  sample: Record<string, unknown>[]
  /** B3: the list's picture and file fields, by label. Not importable: "Files are added on each record". */
  files: string[]
  /** What each mapped column fills. */
  mapped: number
}

/** The same record only on its own id when the list has one (`unique`: an invoice number), else the same person only on an
 *  exact email or phone (Fable review: near matches are never merged). */
const keyOf = (l: List, data: Record<string, unknown>) => {
  if (l.unique) { const v = String(data[l.unique] ?? "").trim().toLowerCase(); return v ? `u:${v}` : null }
  const email = l.fields.find(f => f.type === "email" && data[f.key])
  if (email) return `e:${String(data[email.key]).toLowerCase()}`
  const phone = l.fields.find(f => f.type === "phone" && data[f.key]), digits = phone ? String(data[phone.key]).replace(/\D/g, "") : ""
  return digits.length >= 7 ? `p:${digits.slice(-10)}` : null
}
/** An invoices app built before `unique` existed (P53) has none stored: read as if it had `unique: "number"` when its recipe is
 *  `invoices`, the list is `invoices` and has a `number` field. Read-time only: nothing is written, no version, no migration. */
export const readList = (spec: Pick<AppSpec, "recipe">, l: List): List =>
  !l.unique && spec.recipe === "invoices" && l.key === "invoices" && l.fields.some(f => f.key === "number") ? { ...l, unique: "number" } : l
/** A row repeated in the same file: the same person, or exactly the same values. */
const rowKey = (l: List, data: Record<string, unknown>) => keyOf(l, data) ?? `r:${JSON.stringify(data)}`

const SKIP = /^(id|#|row|no\.?|s\.?no|created|updated|modified|record id)\b|\b(owner|assigned|created by|updated by|id)$|\bowner\b/i
/** Columns that fit no field but are worth keeping: mostly filled (60%+), not an id or an owner; 3 at most, each typed by its values. */
export function propose(l: List, columns: string[], rows: string[][], m: Matches): Proposed[] {
  const out: Proposed[] = []
  columns.forEach((c, i) => {
    if (m.columns[i] || SKIP.test(c.trim()) || out.length >= 3) return
    const vals = rows.map(r => (r[i] ?? "").trim()).filter(Boolean)
    if (!rows.length || vals.length / rows.length < 0.6) return
    const distinct = [...new Set(vals)]
    if (distinct.length === vals.length && vals.every(v => /^\d+$/.test(v))) return // an id
    if (l.fields.some(f => f.label.toLowerCase() === c.trim().toLowerCase())) return
    const num = vals.every(v => /^[₹$€£]?\s?-?[\d,]+(\.\d+)?$/.test(v))
    const date = !num && vals.every(v => /^\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4}$/.test(v) || !Number.isNaN(Date.parse(v)) && /\d/.test(v) && /[a-z]{3}/i.test(v))
    const money = num && (/budget|amount|price|value|cost|revenue|fee|₹|\$|inr|usd/i.test(c) || vals.some(v => /[₹$€£]/.test(v)))
    const type: FieldType = /e-?mail/i.test(c) || vals.every(v => /@/.test(v)) ? "email" : money ? "money" : num ? "number" : date ? "date" : distinct.length <= 8 && vals.length >= 4 ? "choice" : vals.some(v => v.length > 80) ? "long" : "text"
    out.push({ index: i, label: c.trim().replace(/\s*\(.*\)\s*$/, "") || c.trim(), type, ...(type === "choice" ? { options: distinct } : {}), ...(type === "money" ? { currency: /₹|inr/i.test(c + vals[0]) ? "INR" : "USD" } : {}), on: true })
  })
  return out
}
/** Which of an app's lists a file belongs to: the one most of its columns name. */
export function pickList(lists: List[], columns: string[]): List {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "")
  const score = (l: List) => columns.filter(c => l.fields.some(f => norm(f.label) === norm(c) || norm(f.key) === norm(c))).length
  return [...lists].sort((a, b) => score(b) - score(a))[0]
}

/** A multi cell as its picks: "A, B" (or ; or |). */
export const splitPicks = (raw: string) => [...new Set(raw.split(/[,;|]/).map(x => x.trim()).filter(Boolean))]
/** A percent cell: "45%" is 45, a fraction under 1 (0.45) is 45, a number 0 to 100 is itself; anything else is null. */
export function percentOf(raw: string): number | null {
  const s = raw.trim(), pc = s.endsWith("%"), n = Number(s.replace(/%$/, "").trim())
  if (!s || !Number.isFinite(n)) return null
  const v = !pc && n > 0 && n < 1 ? n * 100 : n
  return v >= 0 && v <= 100 ? Math.round(v * 100) / 100 : null
}

/** One row as data for the list, using the matches; odd values are noted and left out. */
/** A relation's cell as a live record id of its linked list, found by our server (an id or an exact title); throws a reason. */
export type LinkOf = (f: Field, raw: string) => number | null
export function rowData(l: List, row: string[], m: Matches, odd?: (f: Field, v: string) => void, link?: LinkOf): Record<string, unknown> {
  const data: Record<string, unknown> = {}
  m.columns.forEach((key, i) => {
    const f = key ? fieldOf(l, key) : undefined
    const raw = (row[i] ?? "").trim()
    if (!f || !raw || data[f.key] != null || isFileField(f)) return // files are added on each record, never from a file (B3, P70)
    let v: string | string[] | number | null = raw
    if (f.type === "choice") {
      const mapped = m.values[f.key]?.[raw]
      if (mapped === null) return // matched to "leave empty"
      if (mapped) v = mapped
    }
    if (f.type === "multi") {
      // each pick on its own, matched like a choice's value; one left empty drops out, an unknown one is the question
      const picks: string[] = []
      for (const p of splitPicks(raw)) { const mapped = m.values[f.key]?.[p]; if (mapped === null) continue; picks.push(mapped ?? p) }
      if (!picks.length) return
      v = picks
    }
    if (f.type === "percent") { const n = percentOf(raw); if (n === null) { odd?.(f, raw); return } v = n }
    // a relation only to a live record its server found (P70); with no lookup given, nothing is linked
    if (f.type === "link") { try { const id = link ? link(f, raw) : null; if (id == null) throw new Error("no lookup"); data[f.key] = id } catch { odd?.(f, raw) } return }
    try { const c = clean(f, v); if (c != null) data[f.key] = c } catch { odd?.(f, raw) }
  })
  return data
}

export function review(spec: AppSpec, list: List, rows: string[][], m: Matches, existing: Rec[], link?: LinkOf): Review {
  const l = readList(spec, list)
  const have = new Map<string, Rec>()
  for (const r of existing) { const k = keyOf(l, r.data); if (k && !have.has(k)) have.set(k, r) }
  const seen = new Set<string>(), oddBy = new Map<string, { count: number; examples: string[] }>()
  const out: Review = { total: rows.length, ready: 0, existing: [], repeats: 0, untitled: 0, odd: [], unmatched: [], sample: [], mapped: m.columns.filter(Boolean).length, files: l.fields.filter(isFileField).map(f => f.label) }
  rows.forEach((row, i) => {
    const data = rowData(l, row, m, (f, v) => { if (f.type === "choice" || f.type === "multi") return /* a choice value not matched yet is the question, not odd */
      const o = oddBy.get(f.key) ?? { count: 0, examples: [] }; o.count++; if (o.examples.length < 3 && !o.examples.includes(v)) o.examples.push(v); oddBy.set(f.key, o) }, link)
    if (data[l.title] == null) { out.untitled++; return }
    const k = keyOf(l, data), rk = rowKey(l, data)
    if (seen.has(rk)) { out.repeats++; return }
    seen.add(rk)
    const old = k ? have.get(k) : undefined
    if (old) { out.existing.push({ row: i, record: old.id, title: String(old.data[l.title] ?? "") }); return }
    out.ready++
    if (out.sample.length < 6) out.sample.push(data)
  })
  out.odd = [...oddBy].map(([field, o]) => ({ field, label: fieldOf(l, field)?.label ?? field, ...o }))
  // a choice column with values that are neither an option nor matched yet
  m.columns.forEach((key, i) => {
    const f = key ? fieldOf(l, key) : undefined
    if (!f || (f.type !== "choice" && f.type !== "multi")) return
    const opts = (f.options ?? []).map(o => o.toLowerCase())
    const cells = rows.map(r => (r[i] ?? "").trim()).filter(Boolean)
    const vals = [...new Set(f.type === "multi" ? cells.flatMap(splitPicks) : cells)].filter(v => !opts.includes(v.toLowerCase()) && !(v in (m.values[f.key] ?? {})))
    if (vals.length) out.unmatched.push({ field: f.key, label: f.label, options: f.options ?? [], values: vals.slice(0, 12) })
  })
  return out
}

/** What the import does, row by row: new records, and rows that match one already there (with what they'd fill). */
export function sortRows(list: List, rows: string[][], m: Matches, existing: Rec[], spec?: Pick<AppSpec, "recipe">, link?: LinkOf) {
  const l = spec ? readList(spec, list) : list
  const have = new Map<string, Rec>()
  for (const r of existing) { const k = keyOf(l, r.data); if (k && !have.has(k)) have.set(k, r) }
  const seen = new Set<string>(), fresh: Record<string, unknown>[] = [], matched: { record: Rec; data: Record<string, unknown> }[] = []
  for (const row of rows) {
    const data = rowData(l, row, m, undefined, link)
    if (data[l.title] == null) continue
    const k = keyOf(l, data), rk = rowKey(l, data)
    if (seen.has(rk)) continue
    seen.add(rk)
    const old = k ? have.get(k) : undefined
    if (old) matched.push({ record: old, data }); else fresh.push(data)
  }
  return { fresh, matched }
}

/** Is it a table, or text that happens to have commas (an email, notes)? Short column names, and most rows as wide as the header. */
export function looksTabular(t: { columns: string[]; rows: string[][] }): boolean {
  if (t.columns.length < 2 || !t.rows.length) return false
  if (t.columns.some(c => c.length > 40) || t.columns.filter(c => /\s\w+\s\w+\s\w+\s/.test(c)).length > 1) return false
  const fit = t.rows.filter(r => Math.abs(r.length - t.columns.length) <= 1).length
  return fit / t.rows.length >= 0.6
}
