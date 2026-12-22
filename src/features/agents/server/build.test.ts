// agent_plan's useBuild: when Chief is in build mode for a plan.
import { test } from "node:test"
import assert from "node:assert/strict"
import { isBuild } from "../build"

test("a plan is a build while it waits for Build or its agent is being built, not once live or replaced", () => {
  assert.equal(isBuild(undefined), false) // not loaded: no flash in an old chat
  assert.equal(isBuild({ status: "open", agent: null }), true)
  assert.equal(isBuild({ status: "built", agent: { status: "building" } }), true)
  for (const s of ["live", "paused", "broken"]) assert.equal(isBuild({ status: "built", agent: { status: s } }), false)
  assert.equal(isBuild({ status: "dropped", agent: null }), false)
})
