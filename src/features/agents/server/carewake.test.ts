// Care item 8: a failed run tells Care at once (`careWake`, by path), so its Watch looks within seconds. A done
// run does not, a run that throws does, a later verdict of failed (amendRun) does, and a throwing or missing Care changes
// nothing about the run (P80). Stand-in Care, throwaway database.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "agents-carewake-"))
let S: typeof import("./store"), K: typeof import("./kinds"), E: typeof import("./engine"), D: typeof import("./deps"), srv: typeof import("../server")
const unhandled: unknown[] = []
process.on("unhandledRejection", r => { unhandled.push(r) })
const wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms))
let outcome: "done" | "failed" | "throw" = "done"

before(async () => {
  const { migrate } = await import("@/server/db")
  S = await import("./store"); K = await import("./kinds"); D = await import("./deps")
  const R = await import("@/server/runs")
  migrate("agents", S.MIGRATIONS); migrate("runs", R.RUNS_MIGRATIONS)
  D.depsForTest({
    activity: { receipt: () => {} },
    memory: { setInstructions: async () => {}, instructions: async () => "", afterRun: async () => {}, removeOwner: async () => {} } as never,
    needs: { openNeed: () => "n1", openNeedsOf: () => [], closeNeed: () => false } as never,
  })
  E = await import("./engine")
  srv = await import("../server")
  K.registerKind({ kind: "test-wake", word: "AI agent", face: "ai", faces: ["writer"], when: "test",
    async run() { if (outcome === "throw") throw new Error("viaSocket hiccup"); return { status: outcome, recap: outcome === "done" ? "Did it." : "Not done: Add row failed." } },
  })
})

const agent = () => { const a = S.createAgent({ kind: "test-wake", name: "Waker", face: "writer", job: "x", apps: [], wake: { type: "manual" }, config: {}, build: [] }); S.setStatus(a.id, "live"); return S.getAgent(a.id)! }

test("a failed run wakes Care once; a done run does not; a run that throws does", async () => {
  const calls: [string, number][] = []
  D.careWakeForTest({ runFailed: (a, r) => (calls.push([a, r]), true) })
  const a = agent()
  outcome = "done"; await E.runAgent(a, "now"); await wait(20)
  assert.equal(calls.length, 0)
  // a trial never reaches Care, even when it fails (finish returns first for TRIAL_WHY)
  const { TRIAL_WHY } = await import("./harness/steps")
  outcome = "failed"; await E.runAgent(S.getAgent(a.id)!, TRIAL_WHY); await wait(20)
  assert.equal(calls.length, 0)
  outcome = "failed"; const r = await E.runAgent(S.getAgent(a.id)!, "now"); await wait(20)
  assert.deepEqual(calls, [[a.id, r!.id]])
  outcome = "throw"; const r2 = await E.runAgent(S.getAgent(a.id)!, "now"); await wait(20)
  assert.equal(r2?.status, "failed")
  assert.deepEqual(calls.at(-1), [a.id, r2!.id])
})

test("a later verdict of failed (amendRun) wakes Care; amending to done does not", async () => {
  const calls: number[] = []
  D.careWakeForTest({ runFailed: (_a, r) => (calls.push(r), true) })
  const a = agent()
  outcome = "done"; const r = await E.runAgent(a, "now"); await wait(20)
  assert.equal(srv.amendRun(a.id, r!.id, { status: "done", recap: "Still fine." }), true); await wait(20)
  assert.deepEqual(calls, [])
  assert.equal(srv.amendRun(a.id, r!.id, { status: "failed", recap: "Not done: the new row was wrong." }), true); await wait(20)
  assert.deepEqual(calls, [r!.id])
})

test("a Care that throws changes nothing: the run is recorded as failed and nothing rejects (P80)", async () => {
  D.careWakeForTest({ runFailed: () => { throw new Error("Care broke") } })
  const a = agent()
  outcome = "failed"; const r = await E.runAgent(a, "now"); await wait(30)
  assert.equal(S.getRun(r!.id)?.status, "failed")
  assert.deepEqual(unhandled, [])
  D.careWakeForTest(undefined)
})
