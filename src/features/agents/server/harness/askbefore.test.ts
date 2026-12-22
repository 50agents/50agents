// D300: what the person asked an OK before, read from Captain's or the chat's words, and shown on Setup.
import { test } from "node:test"
import assert from "node:assert/strict"
import { askBeforeOf, cleanAskBefore, factsFor } from "./askbefore"

test("the person's words become sends, changes, both or none", () => {
  assert.deepEqual(cleanAskBefore("sends"), ["sends"])
  assert.deepEqual(cleanAskBefore("send"), ["sends"])
  assert.deepEqual(cleanAskBefore("changes"), ["changes"])
  assert.deepEqual(cleanAskBefore("both"), ["sends", "changes"])
  assert.deepEqual(cleanAskBefore(["changes", "sends"]), ["sends", "changes"])
  assert.deepEqual(cleanAskBefore("none"), [])
  assert.deepEqual(cleanAskBefore(undefined), [])
  assert.deepEqual(cleanAskBefore("delete everything"), [], "nothing else is read in")
  assert.deepEqual(askBeforeOf({ config: { askBefore: ["sends"] } }), ["sends"])
  assert.deepEqual(askBeforeOf({ config: {} }), [])
})

test("Setup moves what they asked an OK before from 'on its own' to 'asks you first'", () => {
  const f = factsFor(["sends"])
  assert.ok(!/sends to you/i.test(f.alone) && /sends to you/i.test(f.asks), JSON.stringify(f))
  assert.match(f.alone, /changes in your own apps/)
  const b = factsFor(["sends", "changes"])
  assert.equal(b.alone, "Reading")
  assert.match(b.asks, /^Every change in your apps, sends to you, messages to anyone else and deletes, money and access$/)
})
