import { test } from "node:test"
import assert from "node:assert/strict"
import { failedToday } from "./counts"

test("did not work counts failed runs of the day, from one list (live proofs, 25 Nov)", () => {
  const day = (iso: string) => iso.startsWith("2026-11-25")
  const runs = [
    { status: "failed", startedAt: "2026-11-25T08:00:00Z" }, { status: "failed", startedAt: "2026-11-25T09:00:00Z" },
    { status: "done", startedAt: "2026-11-25T10:00:00Z" }, { status: "failed", startedAt: "2026-11-24T10:00:00Z" },
  ]
  assert.equal(failedToday(runs, day), 2)
  assert.equal(failedToday([], day), 0)
})
