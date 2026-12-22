// P115: a trial agent's app marker is never a Memory owner, so its run and chat read Memory without a crew.
import { test } from "node:test"
import assert from "node:assert/strict"
import { crewOf } from "./store"
import { OWNER } from "@/features/memory/server/store"

test("a trial agent reads Memory with no crew; an app's crew member reads its app's space", () => {
  assert.equal(crewOf({ app: "trial-draft-1a2b3c" }), undefined)
  assert.equal(crewOf({ app: null }), undefined)
  assert.equal(crewOf({}), undefined)
  assert.deepEqual(crewOf({ app: "agent-0123456789ab" }), { crew: "agent-0123456789ab" })
})

test("every crew crewOf gives is an owner Memory accepts (else its context throws and the run has no instructions)", () => {
  for (const app of ["agent-0123456789ab", "app-x1", "trial-d-1", "trial-agent-1"]) {
    const c = crewOf({ app })
    if (c) assert.match(c.crew, OWNER)
  }
})
