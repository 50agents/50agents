// P80 (22 Nov): nothing in a build or a run may reject into the void, since one unhandled rejection ends the server and
// Embarko answers 502 while it restarts. A rejecting build step, a kind whose run throws, and a failure while recording
// the failure each end as a logged failure: the process keeps running and no run is left open.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "agents-crash-"))
await (await import("@/test-stubs")).offline() // viaSocket answers nothing in tests (test-guard: no real network)
let S: typeof import("./store"), K: typeof import("./kinds"), E: typeof import("./engine"), R: typeof import("@/server/runs")
const unhandled: unknown[] = []
process.on("unhandledRejection", r => { unhandled.push(r) })
const wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms))
const until = async (ok: () => boolean) => { for (let i = 0; i < 2000 && !ok(); i++) await wait(10); assert.ok(ok(), "timed out waiting") }

before(async () => {
  const { migrate } = await import("@/server/db")
  S = await import("./store"); K = await import("./kinds"); R = await import("@/server/runs")
  migrate("agents", S.MIGRATIONS); migrate("runs", R.RUNS_MIGRATIONS)
  ;(await import("./deps")).depsForTest({
    activity: { receipt: () => {} },
    memory: { setInstructions: async () => {}, instructions: async () => "", afterRun: async () => {}, removeOwner: async () => {} } as never,
    needs: { openNeed: () => "n1", openNeedsOf: () => [], closeNeed: () => false } as never,
  })
  E = await import("./engine")
  await import("../server")
  K.registerKind({ kind: "test-crash", word: "AI agent", face: "ai", faces: ["writer"], when: "test",
    async run() { throw new Error("viaSocket hiccup mid-run") },
    build: [{ key: "flow", label: "Its flow", async do() { throw new Error("viaSocket refused the flow") } }],
  })
})

test("a rejecting build step fails that step; the build settles, nothing rejects into the void", async () => {
  const draft = S.saveDraft("test-crash", { name: "Crashy", job: "x", steps: ["x"], apps: [], wake: { type: "manual" }, instructions: "x", asksFirst: [] }, null)
  const a = E.buildFromDraft(draft)
  assert.ok(typeof a !== "string")
  await until(() => S.getAgent(a.id)?.build.some(s => s.state === "failed") ?? false)
  assert.match(S.getAgent(a.id)!.build.find(s => s.key === "flow")!.note ?? "", /refused the flow/)
  await wait(50)
  assert.deepEqual(unhandled, [])
})

test("a kind whose run throws ends as a failed run, never left running; runAgent never rejects", async () => {
  const a = S.createAgent({ kind: "test-crash", name: "Runner", face: "writer", job: "x", apps: [], wake: { type: "manual" }, config: {}, build: [] })
  S.setStatus(a.id, "live")
  const r = await E.runAgent(S.getAgent(a.id)!, "now")
  assert.equal(r?.status, "failed")
  assert.equal(S.runsOf(a.id, 5).filter(x => x.status === "running").length, 0)
  // recording the failure fails too (the database refuses the write): still no rejection, and the sweep ends the run later
  const { db } = await import("@/server/db")
  db.exec("CREATE TRIGGER refuse_fail BEFORE UPDATE ON agents_run WHEN NEW.status = 'failed' BEGIN SELECT RAISE(ABORT, 'disk full'); END")
  try { assert.notEqual(await E.runAgent(S.getAgent(a.id)!, "now").then(() => "settled", () => "rejected"), "rejected") } finally { db.exec("DROP TRIGGER refuse_fail") }
  E.sweep()
  assert.equal(S.runsOf(a.id, 5).filter(x => x.status === "running").length, 0, "the sweep ends what could not be ended")
  await wait(50)
  assert.deepEqual(unhandled, [])
})
