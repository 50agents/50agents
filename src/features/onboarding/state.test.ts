import { test } from "node:test"
import assert from "node:assert/strict"
import { close, next, skip, steps, type Row, type Signals } from "./state"

const empty: Signals = { connected: false, result: false, live: null, anyWork: false }
const live = { id: "agent-1", name: "Inbox" }
const row = (status: Row["status"]): Row => ({ status, agentId: null, agentName: null })

test("an empty workspace starts onboarding; one with work never sees it", () => {
  assert.equal(next(null, empty)?.status, "new")
  assert.equal(next(null, { ...empty, anyWork: true })?.status, "old")
  // a connection alone is not work: the person may have connected first
  assert.equal(next(null, { ...empty, connected: true })?.status, "new")
})

test("the first live agent ends it, once", () => {
  assert.deepEqual(next(row("new"), { ...empty, live, anyWork: true }), { status: "live", agentId: "agent-1", agentName: "Inbox" })
  assert.equal(next(row("new"), { ...empty, result: true }), null)
  assert.equal(next(row("old"), { ...empty, live }), null)
  assert.equal(next(row("skipped"), { ...empty, live }), null)
  assert.equal(close({ status: "live", agentId: "a", agentName: "b" })?.status, "closed")
  assert.equal(close(row("new")), null)
})

test("skip and its undo", () => {
  assert.equal(skip(row("new"), true, empty)?.status, "skipped")
  assert.equal(skip(row("skipped"), false, empty)?.status, "new")
  assert.equal(skip(row("skipped"), false, { ...empty, live })?.status, "live")
  assert.equal(skip(row("live"), true, empty), null)
  assert.equal(skip(row("old"), false, empty), null)
})

test("steps fill from what happened; a live agent counts as a result", () => {
  assert.deepEqual(steps(empty), { connected: false, result: false, live: false })
  assert.deepEqual(steps({ ...empty, live }), { connected: false, result: true, live: true })
})
