// Task-list runs are never Care's (seam check of AI agents stage 1, 22 Nov). A run doing the person's one-off tasks
// (why TASK_WHY) that ends "Done: no" is recorded as failed, but the agent parks each task with its reason in its own chat.
// Before, Care counted it like any failed run, so one task the agent could not do started a fix of its instructions.
// Follow-up runs (FOLLOWUP_WHY) are the agent's own work and stay watched. Stand-ins, throwaway database.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "care-tasks-"))
process.env.CREDITS_OFF = "1"
const { migrate, db } = await import("@/server/db")
const S = await import("./store")
const { depsForTest } = await import("./deps")
const { watch, catalogForTest, decideForTest } = await import("./watch")
const { TASK_WHY, FOLLOWUP_WHY, CONTINUE_WHY } = await import("@/features/agents/server/harness/inbox")
catalogForTest(async () => true)
migrate("care", S.MIGRATIONS)

const ID = "agent-tasks0000000"
const at = () => new Date().toISOString()
function world(runs: { id: number; why: string; status: "failed" | "done" }[]) {
  const log = { needs: [] as string[], reruns: 0, changes: 0, decided: 0 }
  const agent = { id: ID, kind: "agent", name: "Inbox helper", face: "writer", job: "", status: "live" as const, apps: ["gmail"], app: null }
  const all = runs.map(r => ({ ...r, agent: ID, recap: r.status === "failed" ? "Done: no, the invoice number was not in any email." : "Done: yes", reason: r.status === "failed" ? "Done: no, the invoice number was not in any email." : null, startedAt: at(), endedAt: at() }))
  const newestFirst = [...all].reverse()
  depsForTest({
    taskWhy: TASK_WHY,
    agents: {
      allAgents: () => [agent], getAgent: () => agent, runsOfAgent: (_id: string, n = 10) => newestFirst.slice(0, n), runsSince: () => all,
      versionsOfAgent: () => [], instructionsOf: async () => "Answer invoice questions.",
      changeAgent: async () => (log.changes++, 2), changeAgentAs: async () => (log.changes++, 2), undoAgent: async () => 3,
      runAgain: async () => (log.reruns++, { ...all[0], id: 90 + log.reruns, why: "schedule", status: "done" }),
    },
    connections: { connected: async () => [{ slug: "gmail", name: "Gmail", label: "me", status: "works" }], accessFor: () => "works", grantAccess: () => false },
    needs: { openNeed: (n: { title: string }) => (log.needs.push(n.title), `need-${log.needs.length}`), closeNeed: () => true, openNeedsOf: () => [] },
  } as never)
  decideForTest(async () => (log.decided++, { cause: "x", change: "y", what: "y", instructions: "z", fixable: true }) as never)
  return log
}
const reset = () => db.exec("DELETE FROM care_issue; DELETE FROM care_step; DELETE FROM care_change; DELETE FROM kv WHERE k = 'care:seen'")
const settle = () => new Promise(r => setTimeout(r, 80))
const failing = () => db.prepare("SELECT key, state FROM care_issue WHERE key = ?").all(`failing:${ID}`) as { key: string; state: string }[]

test("a task-list run that ended Done: no: no issue, no question, no rerun, no fix", async () => {
  reset()
  const log = world([{ id: 11, why: TASK_WHY, status: "failed" }])
  await watch(); await settle()
  assert.deepEqual(failing(), []); assert.deepEqual(log.needs, [])
  assert.equal(log.reruns, 0); assert.equal(log.decided, 0); assert.equal(log.changes, 0)
})

test("a follow-up run that failed is the agent's own work: Care still takes it up", async () => {
  reset()
  const log = world([{ id: 21, why: FOLLOWUP_WHY, status: "failed" }])
  await watch(); await settle()
  assert.equal(failing().length, 1)
  assert.ok(log.decided + log.needs.length > 0, "Mend looked at it")
})

test("a carried-on run that failed (CONTINUE_WHY, AI agents stage 4) is the agent's own work: Care takes it up", async () => {
  reset()
  const log = world([{ id: 25, why: CONTINUE_WHY, status: "failed" }])
  await watch(); await settle()
  assert.equal(failing().length, 1)
  assert.ok(log.decided + log.needs.length > 0, "Mend looked at it")
})

test("a real failure, then a task-list run that worked: the issue is not closed by the task run", async () => {
  reset()
  S.seen.set(new Date(Date.now() + 6e4).toISOString()) // nothing new to count; only the closing check runs
  const key = `failing:${ID}`
  db.prepare("INSERT INTO care_issue (key, kind, agent, title, state, run_id, tries, created_at, updated_at) VALUES (?, 'failing', ?, 'Inbox helper did not work', 'asks', 31, 1, ?, ?)").run(key, ID, at(), at())
  world([{ id: 31, why: "schedule", status: "failed" }, { id: 32, why: TASK_WHY, status: "done" }])
  await watch(); await settle()
  assert.equal(failing()[0]?.state, "asks")
})

test("Care loads the marker from Agents' file by path", () => {
  assert.ok(fs.existsSync(path.join(import.meta.dirname, "../../agents/server/harness/inbox.ts")))
  assert.notEqual(TASK_WHY, FOLLOWUP_WHY)
})
