import test from "node:test"
import assert from "node:assert/strict"
import { columnsAreData, rowOneIsData, ROW_ONE_DATA } from "./options"

const opts = (...l: string[]) => l.map(label => ({ label, value: label }))

test("P159: a row 1 holding an email address is data, not column names", () => {
  assert.equal(columnsAreData("google-sheets", "column_selected", {}, opts("Ava Thompson", "ava.thompson@example.com")), ROW_ONE_DATA)
})
test("real column names are listed as they are", () => {
  assert.equal(columnsAreData("google-sheets", "column_selected", {}, opts("Sender", "Subject", "Received at")), null)
  assert.equal(columnsAreData("google-sheets", "column_selected", {}, opts("Name", "Email", "2024")), null) // a year is a fine name
})
test("a link or a date in row 1 is data too", () => {
  assert.ok(rowOneIsData(["Site", "https://example.com/a"]))
  assert.ok(rowOneIsData(["2026-11-30", "Ava"]))
  assert.ok(rowOneIsData(["30/11/2026"]))
})
test("picking columns by letter is not read as data, and other fields and apps are left alone", () => {
  assert.equal(columnsAreData("google-sheets", "column_selected", { column_key: false }, opts("A", "B")), null)
  assert.equal(columnsAreData("google-sheets", "grid_Id", {}, opts("ava@example.com")), null)
  assert.equal(columnsAreData("gmail", "column_selected", {}, opts("ava@example.com")), null)
})

test("P159 flags 3 and 4: a phone number, an amount or a percentage in row 1 is data, and the new-row start's lists are guarded too", () => {
  assert.ok(rowOneIsData(["Name", "+91 98765 43210"]))
  assert.ok(rowOneIsData(["Total", "$1,250.00"]))
  assert.ok(rowOneIsData(["Rate", "12%"]))
  assert.ok(!rowOneIsData(["Phone", "Amount (USD)", "Q1 2024", "Rate %", "Order 2"]))
  for (const f of ["unique_field", "watch_fields"]) assert.equal(columnsAreData("google-sheets", f, {}, opts("Ava", "ava@example.com")), ROW_ONE_DATA, f)
  assert.equal(columnsAreData("google-sheets", "watch_fields", { column_key: false }, opts("ava@example.com")), null)
})
