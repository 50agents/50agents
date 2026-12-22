import { describe, test } from "node:test"
import assert from "node:assert/strict"
import { queuedGoes, stepQueue } from "./step-queue"

const WORDS = "[carry on] A plan was built."
const collect = () => { const sent: [string, string][] = []; return { sent, send: (c: string, t: string) => { sent.push([c, t]) } } }

test("step queue: a build from this chat, then close: flush sends the step once (P118)", () => {
  const q = stepQueue(), { sent, send } = collect()
  q.built({ from: "/chief/chief-a" }, "chief-a")
  q.flush(send); q.flush(send)
  assert.deepEqual(sent, [["chief-a", WORDS]])
})

test("step queue: sent at idle, a later close sends nothing (never twice)", () => {
  const q = stepQueue(), { sent, send } = collect()
  q.built({ from: "/chief/chief-a" }, "chief-a")
  assert.equal(q.takeIdle("chief-a", false), WORDS)
  assert.equal(q.takeIdle("chief-a", false), null)
  q.flush(send)
  assert.deepEqual(sent, [])
})

test("step queue: a build from another page queues nothing", () => {
  const q = stepQueue(), { sent, send } = collect()
  q.built({ from: "/agents/x" }, "chief-a")
  q.built({ from: "/chief/chief-b" }, "chief-a")
  assert.equal(q.takeIdle("chief-a", false), null)
  q.flush(send)
  assert.deepEqual(sent, [])
})

test("step queue: the chat changed before idle: dropped", () => {
  const q = stepQueue(), { sent, send } = collect()
  q.built({ from: "/chief/chief-a" }, "chief-a")
  q.drop("chief-b")
  assert.equal(q.takeIdle("chief-b", false), null)
  q.flush(send)
  assert.deepEqual(sent, [])
})

test("step queue: while working nothing is taken, and close still sends it", () => {
  const q = stepQueue(), { sent, send } = collect()
  q.built({ from: "/chief/chief-a" }, "chief-a")
  assert.equal(q.takeIdle("chief-a", true), null)
  q.flush(send)
  assert.deepEqual(sent, [["chief-a", WORDS]])
})

test("step queue: the person's own message clears the step", () => {
  const q = stepQueue(), { sent, send } = collect()
  q.built({ from: "/chief/chief-a" }, "chief-a")
  q.clear(); q.flush(send)
  assert.deepEqual(sent, [])
})

describe("a typed message waits for the last run (X3, D367)", () => {
  const base = { working: false, stepWaiting: false, building: false, now: false }
  test("never while Captain answers, even with Send now", () => {
    assert.equal(queuedGoes({ ...base, working: true }), false)
    assert.equal(queuedGoes({ ...base, working: true, now: true }), false)
  })
  test("behind Captain's own next step and a build tapped here", () => {
    assert.equal(queuedGoes({ ...base, stepWaiting: true }), false)
    assert.equal(queuedGoes({ ...base, building: true }), false)
  })
  test("Send now skips the step and the build", () => assert.equal(queuedGoes({ ...base, stepWaiting: true, building: true, now: true }), true))
  test("all ended: it goes", () => assert.equal(queuedGoes(base), true))
})
