import { test } from "node:test"
import assert from "node:assert/strict"
import { asTaps, datetimeIn, datetimeOut, joinPicks, picksOut, splitPicks } from "./values"

test("form: short selects are taps, long or many are a list (step 8, D329)", () => {
  assert.equal(asTaps(["#sales", "#general", "#clients"]), true)
  assert.equal(asTaps(["a", "b", "c", "d", "e", "f", "g"]), false)
  assert.equal(asTaps(["A very long option that does not fit as a tap"]), false)
})

test("form: a checklist keeps the options' order and ignores unknown words", () => {
  const opts = ["Name", "Company", "Email", "Status"]
  const kept = joinPicks(opts, new Set(["Email", "Name"]))
  assert.equal(picksOut(opts, kept), "Name, Email")
  assert.deepEqual([...splitPicks(opts, "Email, Name, Phone")], ["Name", "Email"])
  assert.equal(picksOut(opts, joinPicks(opts, splitPicks(opts, ""))), "")
})

test("form: a date and time pick goes out as YYYY-MM-DD HH:MM", () => {
  assert.equal(datetimeOut("2026-12-01T09:00"), "2026-12-01 09:00")
  assert.equal(datetimeIn("2026-12-01 09:00"), "2026-12-01T09:00")
})

test("form: an option with a comma survives the round trip (step 8 seam check)", () => {
  const opts = ["Smith, John", "Doe, Jane", "Lee"]
  const kept = joinPicks(opts, new Set(["Smith, John", "Lee"]))
  assert.deepEqual([...splitPicks(opts, kept)], ["Smith, John", "Lee"])
  assert.equal(picksOut(opts, kept), "Smith, John; Lee")
  assert.deepEqual([...splitPicks(opts, "Smith, John; Lee")], ["Smith, John", "Lee"])
  assert.deepEqual([...splitPicks(opts, "Smith, John")], ["Smith, John"])
})

test("form: a datetime default in other words is kept, never blanked or bent (step 8 seam check)", () => {
  assert.equal(datetimeIn("next Monday 9am"), "next Monday 9am")
  assert.equal(datetimeOut("Tomorrow at 9"), "Tomorrow at 9")
})
