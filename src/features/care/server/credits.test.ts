// D214: out of credits, Care opens nothing, mends nothing and asks nothing, and its line says so. A run that failed only
// for credits is never Care's to mend, even after credits come back. Stand-ins, throwaway database.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "care-credits-"))
delete process.env.CREDITS_OFF
const { migrate, db } = await import("@/server/db")
const { onGate } = await import("@/server/ai")
const S = await import("./store")
const { depsForTest } = await import("./deps")
const { watch, mend } = await import("./watch")
const { overview } = await import("./overview")
migrate("care", S.MIGRATIONS)

const ID = "agent-credits00000"
const at = new Date().toISOString()
const noCredits = { id: 3, agent: ID, status: "failed" as const, why: "schedule", recap: "It could not start.", reason: "Out of credits: add the plan or top up in Settings, Usage.", startedAt: at, endedAt: at }
const ownFail = { id: 4, agent: ID, status: "failed" as const, why: "schedule", recap: "The word list was missing.", startedAt: at, endedAt: at }
function world(runs: unknown[]) {
  const log = { needs: [] as string[], reruns: 0 }
  const agent = { id: ID, kind: "agent", name: "Digest", face: "writer", job: "", status: "live" as const, apps: [] as string[] }
  depsForTest({
    agents: { allAgents: () => [agent], getAgent: () => agent, runsOfAgent: () => runs as never, runsSince: () => runs as never, versionsOfAgent: () => [], runAgain: async () => (log.reruns++, { ...ownFail, id: 9 }) },
    connections: { connected: async () => [], accessFor: () => "works", grantAccess: () => false },
    needs: { openNeed: n => (log.needs.push(n.title), `need-${log.needs.length}`), closeNeed: () => true, openNeedsOf: () => [] },
  })
  return log
}

test("out of credits: no issue, no mend, no question, and the line says so", async () => {
  db.exec("DELETE FROM care_issue; DELETE FROM kv WHERE k = 'care:seen'")
  const log = world([noCredits, ownFail])
  const fixing = S.raise({ key: `failing:${ID}`, kind: "failing", agent: ID, title: "Digest did not work", runId: 4 })
  S.claim(fixing.id)
  const off = onGate(() => "Out of credits: add the plan or top up in Settings, Usage.")
  try {
    await watch()
    await mend(fixing.id)
    assert.deepEqual(log.needs, [])
    assert.equal(log.reruns, 0)
    assert.equal(S.getIssue(fixing.id)!.state, "open") // parked, waiting for credits; not "fixing", not asked
    assert.equal(S.getIssue(fixing.id)!.restarts, 0)
    assert.equal(S.openIssues().length, 1)
    const o = await overview()
    assert.equal(o.line, "Everything is paused: out of credits")
    assert.equal(o.tone, "warning") // the sad face
  } finally { off() }
})

test("credits back: a run that failed only for credits is skipped; a real failure is still Care's", async () => {
  db.exec("DELETE FROM care_issue; DELETE FROM kv WHERE k = 'care:seen'")
  world([noCredits])
  await watch()
  assert.equal(S.openIssues().length, 0)
  world([noCredits, ownFail])
  await watch()
  assert.deepEqual(S.openIssues().map(i => i.runId), [4])
})
