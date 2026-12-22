import { test } from "node:test"
import assert from "node:assert/strict"
import { fixOf, needsAnApp } from "./fix"

const works = () => "works" as const
test("a failed run's reason and its one fix", () => {
  assert.equal(fixOf({ apps: [] }, { status: "done", recap: "ok" }, works), null)
  // P6: the agent named the app it lacked, which it does not list: connect it and add it
  assert.deepEqual(fixOf({ apps: [] }, { status: "failed", recap: "Needs gmail: I could not share the note for review" }, works),
    { reason: "I could not share the note for review", fix: { kind: "connect", app: "gmail", add: true } })
  // an app it lists is not connected: connect it, nothing to add
  assert.deepEqual(fixOf({ apps: ["gmail"] }, { status: "failed", recap: "Could not reach Gmail" }, s => s === "gmail" ? "missing" : "works"),
    { reason: "Could not reach Gmail", fix: { kind: "connect", app: "gmail", add: false } })
  // it needed an app it never named: open the agent
  assert.equal(fixOf({ apps: [] }, { status: "failed", recap: "Unable to share the draft: no workspace app is connected" }, works)?.fix.kind, "open")
  // anything else: try again; no recap still has a reason
  assert.deepEqual(fixOf({ apps: [] }, { status: "failed", recap: "Stopped before it finished: the app restarted." }, works)?.fix, { kind: "retry" })
  assert.equal(fixOf({ apps: [] }, { status: "failed", recap: null }, works)?.reason, "It stopped without saying why.")
})

test("a plan that sends or works in another tool must name its app", () => {
  assert.equal(needsAnApp({ job: "Writes a weekly note for my staff", instructions: "Write a short note and send it to the team by email." }), "send")
  assert.equal(needsAnApp({ job: "Posts the menu to Slack every Monday" }), "Slack")
  assert.equal(needsAnApp({ job: "Writes a weekly note for my staff", instructions: "Write a short note. Show it to the owner." }), null)
  assert.equal(needsAnApp({ job: "Emails me a summary", apps: ["gmail"] }), null)
})
