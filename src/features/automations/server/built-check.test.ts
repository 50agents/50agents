// C2: the build's own check in words, from its test and its tried read steps. Pure, no database.
import { test } from "node:test"
import assert from "node:assert/strict"
import { checkOf, testedOf } from "./built-check"

const note = (o: Partial<import("./run").TriedNote>) => ({ step: "s", say: "Look in Gmail", inputs: {}, ok: true, empty: false, count: 3, at: "", ...o })

test("a passing test says what ran and what was held", () => {
  const t = testedOf({ tested: { real: true, ran: ["Read email", "Pull out"], held: ["Slack you"], ok: true } })
  assert.deepEqual(checkOf(t), { ok: true, words: "Tested on a real event, 2 steps ran, nothing sent: its send was held", held: ["Slack you"] })
})
test("a test whose only step was its held send never says no steps ran", () => {
  assert.deepEqual(checkOf({ real: true, ran: [], held: ["Slack you: Test"], ok: true }), { ok: true, words: "Tested on a real event, nothing sent: its send was held", held: ["Slack you: Test"] })
})

test("a failed test names the failing read step's own error, else the last step that ran", () => {
  const t = testedOf({ tested: { real: false, ran: ["Read sheet"], held: [], ok: false } })
  assert.deepEqual(checkOf(t, [note({ ok: false, error: "channel_not_found" })]), { ok: false, words: "Test failed on a sample event: Look in Gmail: channel_not_found" })
  assert.equal(checkOf(t)?.words, "Test failed on a sample event: last step that ran: Read sheet")
})
test("without a test, the tried read steps speak; with neither, null", () => {
  assert.deepEqual(checkOf(null, [note({}), note({ say: "Look in Sheets", empty: true, count: 0 })]), { ok: true, words: "Look in Gmail: found 3; Look in Sheets: found nothing" })
  assert.equal(checkOf(null, [note({ ok: false, error: "no access" })])?.ok, false)
  assert.equal(checkOf(null, []), null)
  assert.equal(testedOf({ stations: [] }), null)
  assert.equal(testedOf(null), null)
})
