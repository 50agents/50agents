import { test } from "node:test"
import assert from "node:assert/strict"
import { outcomeOf, sourcesOf, weekOf } from "./outcome"

const OUT = `Title: Three new startups
Summary: Found 3 Indian SaaS startups that raised this week.

Items:
- Bitscale | added a row, intro held for you | raised this week, Inc42 https://inc42.com/buzz/bitscale-raises
- Everstage | added a row | SaaS, Bengaluru, https://www.yourstory.com/2026/11/everstage
- Kris@Work | added a row | (From: "Lead list rules")
- 11 more | skipped | older or not SaaS

Covered: looked at 14 stories
Recap: 3 found`

test("outcomeOf reads what it found, the counted rest and its sources", () => {
  const o = outcomeOf({ output: OUT, item: null, waits: [{ status: "done" }, { status: "done" }, { status: "needs" }, { status: "failed" }] })
  assert.equal(o.found, 3)
  assert.deepEqual(o.names, ["Bitscale", "Everstage", "Kris@Work"])
  assert.deepEqual(o.rows[0], { what: "Bitscale", did: "added a row, intro held for you", why: "raised this week, Inc42 https://inc42.com/buzz/bitscale-raises" })
  assert.deepEqual(o.rest, ["11 more · skipped · older or not SaaS"])
  assert.equal(o.done, 2); assert.equal(o.waiting, 1); assert.equal(o.failed, 1)
  assert.equal(outcomeOf({ output: OUT, item: null, waits: [{ status: "done" }] }, 0).done, 0) // reads only: nothing done in your apps
  assert.deepEqual(o.sources, ["inc42.com", "yourstory.com", "Lead list rules"])
})

test("a run with no Items lines has no found count, never 0", () => {
  const o = outcomeOf({ output: "Recap: nothing new", item: null, waits: [] })
  assert.equal(o.found, null); assert.deepEqual(o.names, []); assert.deepEqual(o.sources, [])
  assert.equal(outcomeOf({ output: null, item: null, waits: [] }).found, null)
})

test("sourcesOf keeps each host once, at most 6", () => {
  assert.deepEqual(sourcesOf("see https://a.com/x and https://a.com/y, http://www.b.org"), ["a.com", "b.org"])
  assert.equal(sourcesOf(Array.from({ length: 9 }, (_, i) => `https://s${i}.com/`).join(" ")).length, 6)
})

test("weekOf adds up the last 7 days only, and no credits without Settings", () => {
  const now = Date.parse("2026-11-24T12:00:00Z"), o = outcomeOf({ output: OUT, item: null, waits: [{ status: "done" }] })
  const runs = [
    { startedAt: "2026-11-24T09:00:00Z", status: "done", outcome: o, credits: 14 },
    { startedAt: "2026-11-20T09:00:00Z", status: "failed", outcome: outcomeOf({ output: "Items:\n- Gmail | not checked | connection failed", item: null, waits: [] }), credits: 2 },
    { startedAt: "2026-11-10T09:00:00Z", status: "done", outcome: o, credits: 99 },
    { startedAt: "2026-11-24T11:59:00Z", status: "running", outcome: o, credits: 1 },
  ]
  assert.deepEqual(weekOf(runs, now), { runs: 2, found: 3, done: 1, credits: 16 })
  assert.equal(weekOf(runs.map(r => ({ ...r, credits: null })), now).credits, null)
})

test("an id where a name belongs reads as plain words, never the id (P150)", () => {
  const o = outcomeOf({ output: "Items:\n- 1a22a5a6ebb86d51 | drafted a reply | asks for a quote\n- Ravi: Invoice 1043 | drafted a reply | due Friday\n- Kris@Work | skipped | newsletter", item: null, waits: [] })
  assert.deepEqual(o.rows.map(x => x.what), ["An item the run did not name", "Ravi: Invoice 1043", "Kris@Work"])
  assert.ok(!o.names.some(n => n.includes("1a22a5a6")))
  assert.equal(o.found, 3)
})
