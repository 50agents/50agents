import test from "node:test"
import assert from "node:assert/strict"
import { testedOn } from "./testedon"

test("P160: the card says what the test ran on, an email for a mail start", () => {
  assert.equal(testedOn({ app: { name: "Gmail" } }), "Tested on your latest email")
  assert.equal(testedOn({ app: { name: "Outlook Mail" } }), "Tested on your latest email")
})
test("another start's newest is an item; no start at all still reads", () => {
  assert.equal(testedOn({ app: { name: "HubSpot" } }), "Tested on your latest item")
  assert.equal(testedOn(undefined), "Tested on your latest item")
})

test("latestWord: an email for a mail app by name or slug, an item otherwise", async () => {
  const { latestWord } = await import("./testedon")
  assert.equal(latestWord("gmail"), "email")
  assert.equal(latestWord("outlook"), "email")
  assert.equal(latestWord("hubspot"), "item")
  assert.equal(latestWord(undefined), "item")
})

test("P169 d: a schedule start has no item, so the test says just now", async () => {
  const { isScheduleStart, ranOn, testedOn, testingOn } = await import("./testedon")
  assert.equal(testedOn({ mark: "clock" }), "Tested just now")
  assert.equal(testedOn({ mark: "app", app: { name: "Gmail" } }), "Tested on your latest email")
  assert.equal(isScheduleStart([{ type: "schedule" }]), true)
  assert.equal(isScheduleStart([{ type: "schedule" }, { type: "event" }]), false)
  assert.equal(isScheduleStart([{ type: "call" }]), false)
  assert.equal(isScheduleStart([]), false)
  assert.equal(ranOn("gmail", true), "just now")
  assert.equal(ranOn("gmail"), "on your latest email")
  assert.equal(testingOn(undefined, true), "now")
  assert.equal(testingOn("hubspot"), "on your latest item")
})
