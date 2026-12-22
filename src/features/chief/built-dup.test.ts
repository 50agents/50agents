import test from "node:test"
import assert from "node:assert/strict"
import { ownBuiltName, savedHasBuilt } from "./built-dup"

test("a screen-made built line is known by its name", () => {
  assert.equal(ownBuiltName("Notify leave decisions is built.\n\n```widget\n{}\n```"), "Notify leave decisions")
  assert.equal(ownBuiltName("Something else was said"), null)
})

test("it is a duplicate only when the server's built line for that name is saved", () => {
  const saved = [
    { role: "note", kind: "built", content: "Notify leave decisions is built as a draft: it stays off until you tap Make it live on its screen." },
    { role: "note", kind: "built", content: "Log leave requests is built as a draft: it stays off." },
    { role: "assistant", content: "Other is built." },
  ]
  assert.equal(savedHasBuilt("Notify leave decisions is built.", saved), true)
  assert.equal(savedHasBuilt("Log leave requests is built.\n\n```widget```", saved), true)
  assert.equal(savedHasBuilt("Other is built.", saved), false, "only a server note counts")
  assert.equal(savedHasBuilt("Invoice chaser is built.", saved), false)
  assert.equal(savedHasBuilt("Notify leave decisions is built.", []), false, "a single automation with no server line keeps its own")
})
