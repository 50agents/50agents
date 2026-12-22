import test from "node:test"
import assert from "node:assert/strict"
import { isHeaderRow, madeSheetRow, rowValue } from "./sheet-row"
import { isHollow } from "./progress"

const COLS = ["Employee name", "Employee email", "Start date", "End date", "Status", "Notified"]
const EXAMPLE = { values: { Email: "e@x.com", "Full Name": "A" }, _sheet_id: "sh_1", _rowNumber: 2, _spreadsheet_id: "sp_abc" }

test("P170: a header read as the latest row is not a row", () => {
  assert.ok(isHeaderRow({ _rowNumber: 1, values: Object.fromEntries(COLS.map(c => [c, "x"])) }))
  assert.ok(isHeaderRow({ values: Object.fromEntries(COLS.map(c => [c, c.toUpperCase()])) }))
  assert.ok(!isHeaderRow({ _rowNumber: 2, values: { "Employee name": "Asha Rao", Status: "Pending" } }))
  assert.ok(!isHeaderRow({ values: {} }))
  assert.ok(!isHeaderRow(null))
})
test("the made-up row has the part's columns, plain values, the decision for a status, Notified empty and a row number below the header", () => {
  const row = madeSheetRow(EXAMPLE, COLS) as { values: Record<string, string>; _rowNumber: number; _sheet_id: string }
  assert.deepEqual(row.values, { "Employee name": "Test Employee", "Employee email": "test.employee@example.com", "Start date": "2026-12-15", "End date": "2026-12-16", Status: "Approved", Notified: "" })
  assert.equal(row._rowNumber, 2)
  assert.equal(row._sheet_id, "sh_1")
  assert.equal(isHollow(row), false) // so the test is not refused as hollow
  assert.equal((madeSheetRow({ ...EXAMPLE, _rowNumber: 1 }, COLS) as { _rowNumber: number })._rowNumber, 2)
  assert.deepEqual((madeSheetRow(EXAMPLE, []) as { values: unknown }).values, EXAMPLE.values) // no columns known: the example as it is
  assert.equal(rowValue("Decision"), "Approved")
})
