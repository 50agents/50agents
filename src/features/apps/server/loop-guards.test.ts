// Loop audit (24 Nov, after a Care and automations loop burned 1,860 credits): a failed crew member is built again at most
// CREW_RETRIES times by the timer, and an app chat's "problem" starts no fix without the person's Approve.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "apps-loop-"))
const { migrate } = await import("@/server/db")
migrate("agents", (await import("@/features/agents/server/store")).MIGRATIONS)
const apps = await import("../server")

test("a failed member is tried again only 10 minutes on, and at most CREW_RETRIES times", () => {
  const now = Date.parse("2026-11-24T10:00:00Z"), old = "2026-11-24T09:40:00Z", fresh = "2026-11-24T09:55:00Z"
  assert.deepEqual(apps.retryable([{ key: "a", at: old, tries: 0 }, { key: "b", at: fresh, tries: 0 }, { key: "c", at: old, tries: apps.CREW_RETRIES }], now), ["a"])
  assert.deepEqual(apps.retryable([{ key: "a", at: old, tries: apps.CREW_RETRIES - 1 }], now), ["a"])
})

test("the fix card's answer: only Approve acts, and a gone app says so", async () => {
  const onNeed = apps.default.onNeed!
  await onNeed({ id: "need-1", kind: "fix", choice: "no", fields: {}, payload: { fix: { app: "agent-nope", problem: "x" } } })
  await onNeed({ id: "need-1", kind: "fix", choice: "dismissed", fields: {}, payload: { fix: { app: "agent-nope", problem: "x" } } })
  await assert.rejects(onNeed({ id: "need-1", kind: "fix", choice: "approve", fields: {}, payload: { fix: { app: "agent-nope", problem: "x" } } }), /gone/)
})
