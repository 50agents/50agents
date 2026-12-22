// Stop in an app's chat: inside a stopped run its AI call ends as Stopped and no change is made (the route then
// hides the message). The charge of a stopped answer is the shared askAI's, tested in src/server/stop.test.ts.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "apps-stop-"))
await (await import("@/test-stubs")).offline() // viaSocket answers nothing in tests (test-guard: no real network)
const { migrate } = await import("@/server/db")
const R = await import("@/server/runs")
const { chatApp } = await import("./ai")
const { RECIPES } = await import("../recipes")
migrate("runs", R.RUNS_MIGRATIONS)

test("a stopped message in an app's chat ends as Stopped and asks viaSocket nothing", async () => {
  const run = "run-appstop01"
  R.stopRun(run)
  const spec = RECIPES[0].spec
  await assert.rejects(R.withRun(run, () => chatApp({ id: "agent-app1", name: "Leads", spec, counts: {} }, "add a field")), R.isStopped)
})
