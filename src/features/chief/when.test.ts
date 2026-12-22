import { describe, test } from "node:test"
import assert from "node:assert/strict"
import { dateWords, dayLabel, fullWhen, sameDay, timeOf } from "./when"

const now = new Date("2026-11-26T10:00:00Z")
describe("when", () => {
  test("sameDay follows the zone", () => {
    assert.equal(sameDay("2026-11-26T20:00:00Z", "2026-11-26T22:00:00Z", "UTC"), true)
    assert.equal(sameDay("2026-11-26T20:00:00Z", "2026-11-26T22:00:00Z", "Asia/Kolkata"), true) // 01:30 and 03:30 on the 27th
    assert.equal(sameDay("2026-11-26T17:00:00Z", "2026-11-26T19:00:00Z", "Asia/Kolkata"), false) // 22:30 on 26th, 00:30 on 27th
    assert.equal(sameDay("x", "x", "UTC"), false)
  })
  test("dayLabel", () => {
    assert.equal(dayLabel("2026-11-26T01:00:00Z", "UTC", now), "Today")
    assert.equal(dayLabel("2026-11-25T23:00:00Z", "UTC", now), "Yesterday")
    assert.equal(dayLabel("2026-11-23T08:00:00Z", "UTC", now), "Mon 23 Nov")
    assert.equal(dayLabel("2025-11-23T08:00:00Z", "UTC", now), "Sun 23 Nov 2025")
    assert.equal(dayLabel("2026-11-25T20:00:00Z", "Asia/Kolkata", now), "Today") // 26th, 01:30 there
  })
  test("bad zone falls back, bad date is empty", () => {
    assert.ok(dayLabel("2026-11-23T08:00:00Z", "Nowhere/Land", now).includes("23 Nov"))
    assert.equal(timeOf(undefined, "UTC"), "")
    assert.equal(timeOf("nope", "UTC"), "")
    assert.match(timeOf("2026-11-26T11:42:00Z", "UTC"), /11:42/)
  })
  test("dateWords and fullWhen", () => {
    assert.equal(dateWords("2026-11-23T08:00:00Z", "UTC", now), "23 Nov")
    assert.equal(dateWords("2025-11-23T08:00:00Z", "UTC", now), "23 Nov 2025")
    assert.match(fullWhen("2026-11-23T18:14:00Z", "UTC"), /^Monday 23 November 2026, 6:14/)
  })
})
