// Settings' Care rules (rerun, fix, pause), with stand-ins for Settings, Agents, Needs you and Activity, on a throwaway database.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "care-test-"))
const { migrate } = await import("@/server/db")
const S = await import("./store")
const { depsForTest } = await import("./deps")
const { mend } = await import("./watch")
migrate("care", S.MIGRATIONS)

type Rules = { rerun?: boolean; fix?: boolean; pause?: "ask" | "alone" }
function world(rules: Rules) {
  const log = { reruns: 0, changes: 0, paused: [] as string[], needs: [] as string[], receipts: [] as string[] }
  const agent = { id: "agent-aaaaaaaaaaaa", kind: "agent", name: "Test agent", face: "writer", job: "test", status: "live" as const, apps: [] }
  const failed = { id: 1, agent: agent.id, status: "failed" as const, why: "schedule", recap: "viaSocket was busy (503).", startedAt: new Date().toISOString(), endedAt: new Date().toISOString() }
  depsForTest({
    settings: { careRules: () => rules },
    agents: {
      allAgents: () => [agent], getAgent: () => agent, runsOfAgent: () => [failed], versionsOfAgent: () => [],
      runAgain: async () => { log.reruns++; return { ...failed, id: 2 + log.reruns } }, // still fails
      changeAgent: async () => { log.changes++; return 2 }, undoAgent: async () => 3, instructionsOf: async () => "Do it.",
      pauseAgent: async id => void log.paused.push(id),
    },
    needs: { openNeed: n => (log.needs.push(n.title), `need-${log.needs.length}`) },
    activity: { receipt: r => void log.receipts.push(r.what) },
  })
  const i = S.raise({ key: `failing:${agent.id}:${Math.random()}`, kind: "failing", agent: agent.id, title: "It failed", runId: 1 })
  S.claim(i.id)
  return { log, i }
}

test("rerun off: no retry; fix off: asks instead of changing the agent", async () => {
  const { log, i } = world({ rerun: false, fix: false })
  await mend(i.id)
  assert.equal(log.reruns, 0)
  assert.equal(log.changes, 0)
  assert.deepEqual(log.needs, ["Test agent did not work. Try again?"])
  assert.equal(S.getIssue(i.id)!.state, "asks")
  assert.match(S.getIssue(i.id)!.detail!, /off .* in Settings/)
})

test("pause alone: pauses, says so in Activity, opens nothing", async () => {
  const { log, i } = world({ rerun: false, fix: false, pause: "alone" })
  await mend(i.id)
  assert.deepEqual(log.paused, ["agent-aaaaaaaaaaaa"])
  assert.equal(log.needs.length, 0)
  assert.equal(S.getIssue(i.id)!.state, "gone")
  assert.ok(log.receipts.some(r => r.startsWith("Paused Test agent")))
  assert.equal(S.lastChangeOf("agent-aaaaaaaaaaaa")!.kind, "pause")
})

test("rerun on (the default): one retry for a passing cause, then it asks", async () => {
  const { log, i } = world({ fix: false }) // fix off keeps this test off the AI
  await mend(i.id)
  assert.equal(log.reruns, 1)
  assert.equal(log.needs.length, 1)
})

test("pause alone that viaSocket refuses: no \"Paused it\" step, the person is asked with the reason, nothing throws", async () => {
  const { log, i } = world({ rerun: false, fix: false, pause: "alone" })
  const { deps } = await import("./deps"), d = await deps()
  d.agents!.pauseAgent = async () => { throw new Error("It is still running: viaSocket did not pause it.") }
  await mend(i.id)
  assert.deepEqual(log.needs, ["Test agent did not work. Try again?"])
  assert.equal(S.getIssue(i.id)!.state, "asks")
  assert.match(S.getIssue(i.id)!.detail!, /did not pause: It is still running/)
  const steps = S.stepsOf(i.id).map(s => s.text)
  assert.ok(!steps.some(t => t.startsWith("Paused it")), JSON.stringify(steps))
  assert.equal(log.receipts.length, 0)
})

test("recover meets a refused pause: it asks and the watch goes on (never ends Care's check of the workspace)", async () => {
  const { log, i } = world({ rerun: false, fix: false, pause: "alone" })
  const { deps } = await import("./deps"), d = await deps()
  d.agents!.pauseAgent = async () => { throw new Error("It is still running: viaSocket did not pause it.") }
  const { db } = await import("@/server/db")
  db.prepare("UPDATE care_issue SET owner = 'boot-old', lease_until = '2000-01-01T00:00:00.000Z', restarts = 1 WHERE id = ?").run(i.id)
  const { recover } = await import("./watch")
  await assert.doesNotReject(recover(d))
  assert.deepEqual(log.needs, ["Test agent did not work. Try again?"])
})
