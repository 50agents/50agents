// What starts a crew member and which records it is given. Run with `npm test`.
import { test } from "node:test"
import assert from "node:assert/strict"
import { baseline, due } from "./crew"
import { recipeOf } from "./recipes"
import type { Rec } from "./spec"

const duties = recipeOf("leads")!.spec.crew!.flatMap(m => m.duties), by = (k: string) => duties.find(d => d.key === k)!
const NOW = new Date("2026-11-12T10:00:00Z").getTime()
const rec = (id: number, data: Record<string, unknown>, createdAt = "2026-11-11T00:00:00Z"): Rec => ({ id, list: "leads", data, createdAt, updatedAt: createdAt, source: null })

test("added: only records made after the member, meeting its conditions, once", () => {
  const recs = [rec(1, { name: "A", company: "Acme" }), rec(2, { name: "B" }), rec(3, { name: "C", company: "Old" }, "2026-11-01T00:00:00Z")]
  const d = due(by("research"), recs, new Map(), "2026-11-10T00:00:00Z", NOW)
  assert.deepEqual(d.map(x => x.rec.id), [1])
  assert.deepEqual(due(by("research"), recs, new Map([[1, "added"]]), "2026-11-10T00:00:00Z", NOW), [])
})

test("quiet: once per date it goes quiet on, only in the right stage", () => {
  const chaser = by("follow_up")
  const recs = [rec(1, { name: "A", stage: "Contacted", last_contact: "2026-11-08" }), rec(2, { name: "B", stage: "Contacted", last_contact: "2026-11-11" }), rec(3, { name: "C", stage: "New", last_contact: "2026-11-01" })]
  const d = due(chaser, recs, new Map(), "2026-11-01T00:00:00Z", NOW)
  assert.deepEqual(d.map(x => [x.rec.id, x.mark]), [[1, "quiet:2026-11-08"]])
  assert.deepEqual(due(chaser, recs, new Map([[1, "quiet:2026-11-08"]]), "", NOW), [])
  // a follow-up moved its last contact on: once that goes quiet again, it is due again
  recs[0].data.last_contact = "2026-11-09"
  assert.deepEqual(due(chaser, recs, new Map([[1, "quiet:2026-11-08"]]), "", NOW).map(x => x.rec.id), [1])
})

test("changed: each time the field becomes the value, not for what was already so", () => {
  const m = { ...by("research"), starts: { on: "changed" as const, list: "leads", field: "stage", to: "Won" } }
  const recs = [rec(1, { name: "A", stage: "Won" }), rec(2, { name: "B", stage: "New" })]
  const seen = new Map(baseline(m, recs).map(b => [b.record, b.mark]))
  assert.deepEqual(due(m, recs, seen, "", NOW), [])
  recs[1].data.stage = "Won"
  assert.deepEqual(due(m, recs, seen, "", NOW).map(x => x.rec.id), [2])
})

test("a scheduled duty is due once a day, on its days, after its time", async () => {
  const { scheduleDue } = await import("./crew")
  const d = by("bring_in") // weekdays 09:00
  const thu10 = new Date("2026-11-12T04:30:00Z") // 10:00 Kolkata, a Thursday
  assert.equal(scheduleDue(d, null, thu10), "2026-11-12")
  assert.equal(scheduleDue(d, "2026-11-12", thu10), null)
  assert.equal(scheduleDue(d, null, new Date("2026-11-12T02:30:00Z")), null) // 8:00
  assert.equal(scheduleDue(d, null, new Date("2026-11-15T04:30:00Z")), null) // Sunday
})
