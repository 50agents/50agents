import { test } from "node:test"
import assert from "node:assert/strict"
import { itemOf, outcomeOf } from "./normal"

test("itemOf reads the title, summary and body", () => {
  const out = "Title: Your mail, Wed 12 Nov\nSummary: Two need you.\n\n```widget\n{\"type\":\"list\",\"props\":{}}\n```"
  assert.deepEqual(itemOf(out, "Read 14"), { title: "Your mail, Wed 12 Nov", summary: "Two need you.", body: "```widget\n{\"type\":\"list\",\"props\":{}}\n```" })
  assert.equal(itemOf("**Title:** X\nhello", "r").title, "X")
  assert.equal(itemOf("**Title**: Y\nhello", "r").title, "Y")
  assert.equal(itemOf("Title page is here", "the recap").title, "the recap")
})

test("outcomeOf: its own Done line, else done only when it needed no apps or an app call went through", () => {
  const none: { status: string }[] = []
  assert.equal(outcomeOf("Done: yes", { apps: 1, waits: none }), null)
  assert.equal(outcomeOf("**Done:** no, Gmail unavailable.", { apps: 1, waits: none }), "Gmail unavailable.")
  assert.equal(outcomeOf("Done: no", { apps: 0, waits: none }), "It could not do its job.")
  // a write waiting in Needs you is not a failure, even when the model says "Done: no" (P39)
  assert.equal(outcomeOf("Done: no, The summary email is awaiting approval.", { apps: 1, waits: [{ status: "needs" }] }), null)
  assert.equal(outcomeOf("Done: no, Gmail unavailable.", { apps: 1, waits: [{ status: "failed" }] }), "Gmail unavailable.")
  // no Done line
  assert.equal(outcomeOf(undefined, { apps: 0, waits: none }), null)
  assert.equal(outcomeOf(undefined, { apps: 1, waits: none }), "No result reported.")
  assert.equal(outcomeOf(undefined, { apps: 1, waits: [{ status: "failed" }] }), "No result reported.")
  assert.equal(outcomeOf(undefined, { apps: 1, waits: [{ status: "done" }] }), null)
  assert.equal(outcomeOf(undefined, { apps: 1, waits: [{ status: "needs" }] }), null)
})

test("a run's Covered and Handled lines are read and kept out of its work item", async () => {
  const { lineOf, valueOf } = await import("./normal")
  const text = "Title: Mail\nSummary: One needs you\n**Covered:** Looked at 20 of 75 unread; 1 needs you\nHandled: m1, m2\nRecap: did it"
  assert.equal(valueOf(lineOf(text, "covered")!, "covered"), "Looked at 20 of 75 unread; 1 needs you")
  assert.equal(valueOf(lineOf(text, "handled")!, "handled"), "m1, m2")
  assert.equal(lineOf("no lines here", "covered"), undefined)
})

test("lineOf needs the colon: a sentence that starts with a marker word is no marker (D387 review)", async () => {
  const { lineOf } = await import("./normal")
  assert.equal(lineOf("Learned a lot today\nOutcomes were good", "learned"), undefined)
  assert.equal(lineOf("Done with the pages\nDone: yes", "done"), "Done: yes")
  assert.equal(lineOf("**Recap:** did it", "recap"), "**Recap:** did it")
  assert.equal(lineOf("**Recap**: did it", "recap"), "**Recap**: did it")
})
