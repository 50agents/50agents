// A Sheets row event for a tab with no data yet (P170, rerun 6, 1 Dec, 1 Dec): part 2 starts when part 1's sheet gets a row, and while
// it is built part 1 is not live, so the tab holds only its column names. viaSocket then answers "the latest row" with the header as
// row 1; the builder cannot update row 1 (Update row says row 1 is the header when the first row holds names) and asked the person
// to "fix the row-number validation". The header is not a row: it counts as no real one, and the event to plan and test on is
// made from the columns, with plain test values and a row number below the header. Pure, tested in sheet-row.test.ts.
import { fakeValue } from "./made-entry"

// viaSocket keys a header with its spaces and symbols turned into "_" (Update row's column_name), so "Employee_name" is the header "Employee name"
const norm = (x: unknown) => String(x ?? "").trim().toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()
const same = (a: unknown, b: unknown) => norm(a) === norm(b) && norm(a) !== ""

/** True when what viaSocket answered for a Sheets row event is the header row, not a data row: row 1, or every value is its own column name. */
export function isHeaderRow(event: unknown): boolean {
  if (!event || typeof event !== "object") return false
  const e = event as Record<string, unknown>
  if (typeof e._rowNumber === "number" && e._rowNumber <= 1) return true
  const v = e.values
  if (!v || typeof v !== "object" || Array.isArray(v)) return false
  const entries = Object.entries(v as Record<string, unknown>)
  return entries.length > 0 && entries.every(([k, x]) => same(k, x))
}

/** The value a made-up row has for a column: the usual test value, with the decision a status gets and the column a first part leaves empty. */
export function rowValue(column: string): string {
  if (/^notified$/i.test(column.trim())) return ""
  if (/status|decision|outcome|result/i.test(column)) return "Approved"
  return fakeValue(column)
}

/** The catalog's example of a row event with its `values` made from the columns and its row number below the header. */
export function madeSheetRow(example: Record<string, unknown>, columns: string[]): Record<string, unknown> {
  const cols = [...new Set(columns.map(c => String(c).trim()).filter(Boolean))].slice(0, 40)
  const out = JSON.parse(JSON.stringify(example)) as Record<string, unknown>
  if (cols.length) out.values = Object.fromEntries(cols.map(c => [c, rowValue(c)]))
  if (typeof out._rowNumber !== "number" || out._rowNumber < 2) out._rowNumber = 2
  return out
}
