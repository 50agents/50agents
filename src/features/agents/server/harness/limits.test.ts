// A11: a run's total wait for its AI is bounded, and an hour that costs about 3 times the usual says so once a day.
import { test } from "node:test"
import assert from "node:assert/strict"
import { callLimit, timeForFallback, RUN_WAIT_MS, spendAlert, spendAlerts, SPEND_FLOOR } from "./limits"
import { limitsLine, RUN_STEPS } from "../../limits"
import { STEP_CAP } from "./core"

test("the step cap and the card say the same number", () => {
  assert.equal(STEP_CAP, RUN_STEPS)
  assert.equal(limitsLine(12.5), "At most 24 steps and 10 minutes a run, about 12.5 credits.")
  assert.equal(limitsLine(null), "At most 24 steps and 10 minutes a run.")
})

test("a stalled first call and its fallback together stay within the run's wait", () => {
  const t0 = 1_000_000
  // the first call waits half; it stalls to its limit, then the fallback gets what is left
  const first = Math.round(callLimit(t0, t0) / 2)
  assert.equal(first, RUN_WAIT_MS / 2)
  const after = t0 + first
  assert.ok(timeForFallback(t0, after))
  // the next model's call waits half of what is left, as askAI may try it twice (Captain's model has its own fallback)
  const second = Math.round(callLimit(t0, after) / 2)
  assert.ok(first + 2 * second <= RUN_WAIT_MS, "the worst case is the run's wait, not 4 times 8 minutes")
  assert.equal(timeForFallback(t0, t0 + RUN_WAIT_MS - 30_000), false, "no next model in the last minute")
  assert.equal(callLimit(t0, t0 + RUN_WAIT_MS + 5_000), 30_000, "a late call still gets a fair look")
})

test("the spend alert: 3 times the usual hour and over the floor", () => {
  assert.equal(spendAlert(SPEND_FLOOR - 1, 0), false, "under the floor, never")
  assert.equal(spendAlert(40, 40 + 167 * 1), true, "40 in an hour against about 1 an hour")
  assert.equal(spendAlert(20, 20 + 167 * 10), false, "20 against about 10 an hour")
  assert.equal(spendAlert(30, 30), false, "no week behind it: judged at 3 times the floor")
  assert.equal(spendAlert(50, 50), true)
})

test("spendAlerts tells each live AI agent once a day, never an app's crew or another kind", () => {
  const told = new Map<string, number>(), said: string[] = [], receipts: string[] = []
  const d = {
    agents: () => [
      { id: "a1", name: "Test hungry", kind: "agent", status: "live", app: null },
      { id: "a2", name: "Test crew", kind: "agent", status: "live", app: "app-1" },
      { id: "a3", name: "Test flow", kind: "automation", status: "live", app: null },
      { id: "a4", name: "Test paused", kind: "agent", status: "paused", app: null },
    ],
    spentBy: (_id: string, from: string) => Date.now() - Date.parse(from) < 2 * 3600_000 ? 60 : 70,
    told: (id: string) => told.get(id) ?? null,
    setTold: (id: string, at: number) => { told.set(id, at) },
    say: (id: string, text: string) => { said.push(`${id}: ${text}`) },
    receipt: (name: string) => { receipts.push(name) },
  }
  assert.deepEqual(spendAlerts(d), ["a1"])
  assert.match(said[0], /^a1: I spent about 60 credits in the last hour/)
  assert.deepEqual(receipts, ["Test hungry"])
  assert.deepEqual(spendAlerts(d), [], "once a day")
  assert.deepEqual(spendAlerts(d, Date.now() + 25 * 3600_000), ["a1"], "the next day it can tell again")
})
