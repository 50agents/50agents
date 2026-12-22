// lookAt and the person's fix leave task-list runs out (manager's review of batch 2, 22 Nov): the person's one-off asks
// are said in the agent's own chat and are never part of what broke. Stand-ins; no AI call.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "care-looktasks-"))
process.env.WORKSPACE_ID = "ws-test-care-looktasks-never-real"
const { migrate } = await import("@/server/db")
const S = await import("./store")
const { depsForTest } = await import("./deps")
const { lookAt } = await import("./fix")
const { TASK_WHY } = await import("@/features/agents/server/harness/inbox")
migrate("care", S.MIGRATIONS)

test("lookAt shows the agent's own runs, never its task-list runs", async () => {
  const at = new Date().toISOString(), a = { id: "agent-lt", kind: "agent", name: "Helper", face: "writer", job: "j", status: "live", apps: [], app: null }
  const runs = [
    { id: 3, agent: a.id, status: "failed", why: TASK_WHY, recap: "Done: no, SECRET-TASK could not be found", startedAt: at, endedAt: at },
    { id: 2, agent: a.id, status: "failed", why: "schedule", recap: "Done: no, Gmail said 500", startedAt: at, endedAt: at },
  ]
  depsForTest({ taskWhy: TASK_WHY, agents: { getAgent: () => a, runsOfAgent: () => runs, versionsOfAgent: () => [], instructionsOf: async () => "i" } } as never)
  const l = (await lookAt(a.id)) ?? ""
  assert.match(l, /Gmail said 500/); assert.doesNotMatch(l, /SECRET-TASK/)
})
