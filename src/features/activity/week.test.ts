import { test } from "node:test"
import assert from "node:assert/strict"
import { weekRange, weekStart } from "./week"

test("a week starts Monday 00:00 in the workspace's zone", () => {
  // Thu 12 Nov 2026, 10:00 Kolkata (04:30 UTC) → Mon 9 Nov 00:00 Kolkata = Sun 8 Nov 18:30 UTC
  assert.equal(weekStart(new Date("2026-11-12T04:30:00Z"), "Asia/Kolkata").toISOString(), "2026-11-08T18:30:00.000Z")
  // Mon 9 Nov 00:10 Kolkata is already the new week
  assert.equal(weekStart(new Date("2026-11-08T18:40:00Z"), "Asia/Kolkata").toISOString(), "2026-11-08T18:30:00.000Z")
  // Sun 8 Nov 23:50 Kolkata still belongs to the week before
  assert.equal(weekStart(new Date("2026-11-08T18:20:00Z"), "Asia/Kolkata").toISOString(), "2026-11-01T18:30:00.000Z")
  // New York, UTC-5 in November: Mon 9 Nov 00:00 = 05:00 UTC
  assert.equal(weekStart(new Date("2026-11-12T15:00:00Z"), "America/New_York").toISOString(), "2026-11-09T05:00:00.000Z")
  const last = weekRange(new Date("2026-11-12T04:30:00Z"), "Asia/Kolkata", "last")
  assert.deepEqual([last.since.toISOString(), last.until.toISOString()], ["2026-11-01T18:30:00.000Z", "2026-11-08T18:30:00.000Z"])
})
