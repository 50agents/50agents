import { test } from "node:test"
import assert from "node:assert/strict"
import { QUICK, SCENARIOS, locksOf } from "./scenarios"

// D352: copies of one scenario and scenarios seeding the same AI agent never run together; the quick set names real scenarios.
test("locks: its own id, plus every agent id its seed makes", () => {
  const byId = Object.fromEntries(SCENARIOS.map(s => [s.id, s]))
  assert.deepEqual(locksOf(byId.K3), ["K3", "agent-evalquote"])
  const shared = (a: string, b: string) => locksOf(byId[a]).some(l => l.startsWith("agent-") && locksOf(byId[b]).includes(l))
  assert.ok(shared("K4", "K4b") && shared("S13", "D5"), "scenarios that seed one agent share its lock")
  assert.deepEqual(locksOf({ id: "X" }), ["X"])
})

test("the quick set is 16 real scenarios", () => {
  const ids = new Set(SCENARIOS.map(s => s.id))
  assert.equal(QUICK.length, 16)
  for (const q of QUICK) assert.ok(ids.has(q), `${q} is a scenario`)
})
