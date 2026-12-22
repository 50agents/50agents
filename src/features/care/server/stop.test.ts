// Stop in Care's chat: a stopped message leaves the chat, nothing is sent and no fix starts. The charge of a
// stopped answer (its share up to the stop) is the shared askAI's, tested in src/server/stop.test.ts.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "care-stop-"))
const { migrate } = await import("@/server/db")
const R = await import("@/server/runs")
const S = await import("./store")
const { depsForTest } = await import("./deps")
const { chat } = await import("./chat")
migrate("care", S.MIGRATIONS); migrate("runs", R.RUNS_MIGRATIONS)
depsForTest({ agents: { allAgents: () => [], runsOfAgent: () => [] } as never })

test("a stopped message in Care's chat leaves the chat and starts no fix", async () => {
  const run = "run-carestop1"
  R.stopRun(run)
  await assert.rejects(chat("why did my agent fail? fix it", run), R.isStopped)
  assert.equal(S.messages().length, 0)
})
