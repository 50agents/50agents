import { test } from "node:test"
import assert from "node:assert/strict"
import { cleanWake, nextRun, wakeWords } from "./wake"

test("cleanWake keeps a real schedule and refuses the rest", () => {
  assert.deepEqual(cleanWake({ type: "schedule", days: ["Friday", "mon", "mon"], time: "9:00" }), { type: "schedule", days: ["mon", "fri"], time: "09:00" })
  assert.equal(cleanWake({ type: "schedule", days: [], time: "09:00" }), null)
  assert.equal(cleanWake({ type: "schedule", days: ["mon"], time: "25:00" }), null)
  assert.deepEqual(cleanWake({ type: "manual" }), { type: "manual" })
})

test("nextRun finds the next weekday at 9 in Kolkata", () => {
  const w = { type: "schedule" as const, days: ["mon", "tue", "wed", "thu", "fri"] as any, time: "09:00" }
  // Wed 12 Nov 2026, 10:00 Kolkata = 04:30 UTC: next is Thu 13 Nov 09:00 Kolkata = 03:30 UTC
  assert.equal(nextRun(w, new Date("2026-11-12T04:30:00Z"), "Asia/Kolkata"), "2026-11-13T03:30:00.000Z")
  // Fri 13 Nov 10:00 Kolkata: next is Mon 16 Nov
  assert.equal(nextRun(w, new Date("2026-11-13T04:30:00Z"), "Asia/Kolkata"), "2026-11-16T03:30:00.000Z")
  // Wed 8:00 Kolkata: today at 9
  assert.equal(nextRun(w, new Date("2026-11-12T02:30:00Z"), "Asia/Kolkata"), "2026-11-12T03:30:00.000Z")
  assert.equal(nextRun({ type: "manual" }), null)
})

test("wakeWords reads plainly", () => {
  assert.equal(wakeWords({ type: "schedule", days: ["mon", "tue", "wed", "thu", "fri"], time: "09:00" }), "Weekdays at 9:00")
  assert.equal(wakeWords({ type: "schedule", days: ["mon", "thu"], time: "08:30" }), "Monday and Thursday at 8:30")
})

test("the zone comes from Settings when it is there, else WORKSPACE_TZ or Kolkata", async () => {
  const { zone, zoneForTest } = await import("./wake")
  const fallback = process.env.WORKSPACE_TZ || "Asia/Kolkata"
  zoneForTest(() => "Europe/London"); assert.equal(zone(), "Europe/London")
  const w = { type: "schedule" as const, days: ["mon" as const], time: "09:00" }
  // Mon 16 Nov 2026 08:00 London (UTC+0): today at 9 London
  assert.equal(nextRun(w, new Date("2026-11-16T08:00:00Z")), "2026-11-16T09:00:00.000Z")
  zoneForTest(() => "Not/AZone"); assert.equal(zone(), fallback)
  zoneForTest(() => { throw new Error("broken") }); assert.equal(zone(), fallback)
  zoneForTest(null); assert.equal(zone(), fallback)
})

test("a watching AI agent is woken by viaSocket (no timer) and says how often viaSocket checks", () => {
  const w = cleanWake({ type: "watch", app: "Gmail" })
  assert.deepEqual(w, { type: "watch", app: "gmail", minutes: 15 })
  assert.equal(nextRun(w!, new Date("2026-11-19T08:00:00Z")), null)
  assert.equal(wakeWords(w!), "New email, checked about every 15 minutes")
  assert.equal(cleanWake({ type: "watch", app: "" }), null)
})
