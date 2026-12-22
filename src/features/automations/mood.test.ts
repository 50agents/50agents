import { test } from "node:test"
import assert from "node:assert/strict"
import { buildMood } from "./mood"

test("Captain's face follows the build (walkthrough, 23 Nov)", () => {
  const w = (line: string) => buildMood({ working: true, waiting: false, ready: false, built: false, line })
  assert.equal(w("Finding the apps it needs"), "finding")
  assert.equal(w("Looking at what Gmail can do"), "finding")
  assert.equal(w("Reading what Google Sheets needs"), "reading")
  assert.equal(w("Testing it on your latest email, nothing written or sent"), "testing")
  assert.equal(w("Trying a read in Gmail on your data"), "testing")
  assert.equal(w(""), "reading")
  assert.equal(buildMood({ working: false, waiting: true, ready: false, built: false }), "waiting")
  assert.equal(buildMood({ working: false, waiting: false, ready: true, built: false }), "ready")
  assert.equal(buildMood({ state: "failed", working: false, waiting: true, ready: false, built: false }), "failed", "a failure wins")
})
