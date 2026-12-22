import { test } from "node:test"
import assert from "node:assert/strict"
import { appsNamedButMissing as miss, lackWords } from "./appcheck"

const conn = [{ slug: "gmail", name: "Gmail" }, { slug: "slack", name: "Slack" }, { slug: "google_sheets", name: "Google Sheets" }] // viasocket-check: not an app

test("an app the new instructions name and the agent lacks is flagged", () => {
  assert.deepEqual(miss("Flag urgent mail. DM me on Slack when urgent.", "Flag urgent mail.", ["gmail"], conn), [{ slug: "slack", name: "Slack" }])
})
test("an app the old instructions already named is not flagged", () => {
  assert.deepEqual(miss("Skip emails from Slack. Flag urgent.", "Skip emails from Slack.", ["gmail"], conn), [])
})
test("an app the agent has is not flagged", () => {
  assert.deepEqual(miss("Post urgent mail to Slack.", "x", ["gmail", "SLACK"], conn), [])
})
test("whole words only", () => {
  assert.deepEqual(miss("Avoid slackness and slacker habits.", "x", ["gmail"], conn), [])
})
test("a slug or a spaced slug matches, any case", () => {
  assert.deepEqual(miss("log rows in google_sheets", "x", ["gmail"], conn).map(x => x.slug), ["google_sheets"])
  assert.deepEqual(miss("log rows in google sheets", "x", ["gmail"], conn).map(x => x.slug), ["google_sheets"])
  assert.deepEqual(miss("ping SLACK.", "x", [], conn).map(x => x.slug), ["slack"])
})
test("the words for the person and for Captain", () => {
  const w = lackWords("Mail triage", [{ name: "Slack" }], "Also DM me on Slack  when an email looks urgent")
  assert.equal(w.reply, "That needs Slack, which I don't have. Asking Captain to help here.")
  assert.equal(w.task, "Give Mail triage Slack so it can: Also DM me on Slack when an email looks urgent")
})
