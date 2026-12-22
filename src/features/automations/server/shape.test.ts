import { test } from "node:test"
import assert from "node:assert/strict"
import { isEmptyEvent, shapeOf } from "./shape"
import { pathsOf } from "./plan"

// viaSocket's catalog example for Google Sheets' Row_Added_Or_Updated, as read 16 Nov 2026
const SHEETS = { values: { Email: "e@x.com", "Full Name": "A" }, _sheet_id: "sh_1", _rowNumber: 2, _spreadsheet_id: "sp_abc" }

test("an empty sheet or inbox gives no event", () => {
  for (const x of [null, undefined, "", [], {}, { data: [] }, { values: {} }]) assert.equal(isEmptyEvent(x), true, JSON.stringify(x))
  assert.equal(isEmptyEvent({ values: { Email: "a@b.c" } }), false)
  assert.equal(isEmptyEvent([{ id: 1 }]), false)
})

test("the shape takes the person's columns as the row's values", () => {
  const s = shapeOf(SHEETS, ["Name", "Email", "Personalization notes", "Email"])!
  assert.deepEqual(Object.keys(s.values as object), ["Name", "Email", "Personalization notes"])
  const paths = pathsOf(s)
  assert.ok(paths["values.Personalization notes"] && paths["values.Email"] && paths._rowNumber)
  assert.ok(!paths["values.Full Name"]) // the example's own columns are gone
  assert.equal((SHEETS.values as Record<string, string>)["Full Name"], "A") // the example itself is untouched
})

test("with no columns the example's shape is used; nothing to plan from is null", () => {
  assert.ok(pathsOf(shapeOf(SHEETS)!)["values.Full Name"])
  assert.equal(shapeOf(null), null)
  assert.equal(shapeOf([1]), null)
  assert.equal(shapeOf({}), null)
})
