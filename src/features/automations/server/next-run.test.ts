// P184: what Agents shows as an automation's next run. Every 15 minutes is the next quarter hour, every N hours the
// next local hour divisible by N at :00 (as viaSocket's cron fires in the workspace's zone), a start by event or call has
// none, and a schedule of days and a time is left to Agents' own wake. Pure.
import { it } from "node:test"
import assert from "node:assert/strict"
import { nextTick, planNextRun, type Plan, type Start } from "./plan"

const at = (iso: string) => new Date(iso).getTime()
const plan = (...starts: Start[]): Plan => ({ starts, title: { text: "Test" }, steps: [] })

it("every 15 minutes: the next quarter hour, strictly after now", () => {
  assert.equal(nextTick({ every_minutes: 15 }, at("2026-12-09T10:07:00Z"), "UTC"), "2026-12-09T10:15:00.000Z")
  assert.equal(nextTick({ every_minutes: 15 }, at("2026-12-09T10:15:00Z"), "UTC"), "2026-12-09T10:30:00.000Z", "on the tick: the one after")
  assert.equal(nextTick({ every_minutes: 15 }, at("2026-12-09T23:59:30Z"), "Asia/Kolkata"), "2026-12-10T00:00:00.000Z", "any zone on a 15-minute offset shares the quarter hours")
  assert.equal(nextTick({ every_minutes: 30 }, at("2026-12-09T10:07:00Z"), "UTC"), null, "only 15 is a minute schedule")
})

it("every N hours: the next local hour divisible by N, at :00, in the workspace's zone", () => {
  assert.equal(nextTick({ every_hours: 1 }, at("2026-12-09T10:07:00Z"), "UTC"), "2026-12-09T11:00:00.000Z")
  assert.equal(nextTick({ every_hours: 3 }, at("2026-12-09T10:07:00Z"), "UTC"), "2026-12-09T12:00:00.000Z")
  assert.equal(nextTick({ every_hours: 2 }, at("2026-12-09T12:00:00Z"), "UTC"), "2026-12-09T14:00:00.000Z", "on the tick: the one after")
  // 05:00 UTC is 10:30 in Kolkata: the next even local hour is 12:00 IST, 06:30 UTC
  assert.equal(nextTick({ every_hours: 2 }, at("2026-12-09T05:00:00Z"), "Asia/Kolkata"), "2026-12-09T06:30:00.000Z")
  // 05:00 UTC is 10:45 in Kathmandu (+5:45): 12:00 there is 06:15 UTC
  assert.equal(nextTick({ every_hours: 2 }, at("2026-12-09T05:00:00Z"), "Asia/Kathmandu"), "2026-12-09T06:15:00.000Z")
  // every 12 hours from 13:10 IST: midnight IST, 18:30 UTC
  assert.equal(nextTick({ every_hours: 12 }, at("2026-12-09T07:40:00Z"), "Asia/Kolkata"), "2026-12-09T18:30:00.000Z")
  assert.equal(nextTick({ every_hours: 13 }, at("2026-12-09T10:07:00Z"), "UTC"), null, "1 to 12 only")
})

it("planNextRun: none for an event or call start, the tick for every N, undefined for days and a time", () => {
  const now = at("2026-12-09T10:07:00Z")
  assert.equal(planNextRun(plan({ type: "event", app: "gmail", event: "New_Email_Arrives", inputs: {}, say: "A new email" }), now, "UTC"), null)
  assert.equal(planNextRun(plan({ type: "call", say: "When asked" }), now, "UTC"), null)
  assert.equal(planNextRun(plan({ type: "schedule", say: "Every 15 minutes", every_minutes: 15 }), now, "UTC"), "2026-12-09T10:15:00.000Z")
  assert.equal(planNextRun(plan({ type: "schedule", say: "Every 2 hours", every_hours: 2 }), now, "UTC"), "2026-12-09T12:00:00.000Z")
  assert.equal(planNextRun(plan({ type: "schedule", say: "Weekdays at 9" }), now, "UTC"), undefined, "Agents' wake keeps days and a time")
  assert.equal(planNextRun(plan({ type: "event", app: "gmail", event: "New_Email_Arrives", inputs: {}, say: "A new email" }, { type: "schedule", say: "Every 3 hours", every_hours: 3 }), now, "UTC"), "2026-12-09T12:00:00.000Z", "a schedule among two starts still has a next run")
  assert.equal(planNextRun({ starts: undefined, title: { text: "x" }, steps: [] } as unknown as Plan, now, "UTC"), null, "a plan with no starts has none")
})
