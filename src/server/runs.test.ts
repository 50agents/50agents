// Stop: a stopped run's tool calls do nothing, at the /hooks gate, while other runs' calls go through.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Hono } from "hono"

// stops are kept in the workspace's database now: a throwaway one, so a run of this test never reads the last
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "runs-"))
const { okRunId, RUN_HEADER, STOPPED_ANSWER, stopRun, stoppedAt } = await import("./runs")

test("a run is stopped once; the first stop's time wins", () => {
  assert.equal(stoppedAt("run-aaaaaaaa"), null)
  assert.equal(stopRun("run-aaaaaaaa", 1000), 1000)
  assert.equal(stopRun("run-aaaaaaaa", 2000), 1000)
  assert.equal(stoppedAt("run-aaaaaaaa"), 1000)
  assert.equal(stoppedAt(undefined), null)
})

test("run ids from the browser are checked", () => {
  assert.ok(okRunId("run-abc12345"))
  assert.ok(!okRunId("short") && !okRunId("has space here") && !okRunId(42) && !okRunId("x".repeat(65)))
})

test("the gate answers a stopped run's tool call with JSON and never runs the tool", async () => {
  let ran = 0
  const app = new Hono()
  app.use("/hooks/*", async (c, next) => { if (stoppedAt(c.req.header(RUN_HEADER))) return c.json(STOPPED_ANSWER); return next() }) // as in index.ts
  app.post("/hooks/tasks/run_action", c => { ran++; return c.json({ ok: true }) })
  stopRun("run-stopped01", Date.now())
  const call = (run?: string) => app.request("/hooks/tasks/run_action", { method: "POST", headers: run ? { [RUN_HEADER]: run } : {} })
  const r = await call("run-stopped01")
  assert.equal(r.headers.get("content-type")?.startsWith("application/json"), true)
  assert.equal((await r.json()).stopped, true)
  assert.equal(ran, 0)
  await call("run-going0001"); await call()
  assert.equal(ran, 2, "other runs, and calls with no run (agents, the eval), go through")
})
