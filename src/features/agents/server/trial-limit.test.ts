// P91 (live, 23 Nov): Try it first on a web job showed "Trying it…" for 4 minutes with nothing else, then "Stopped by
// you." The time limit is a stop, and the agent's run turns a stop into "The AI could not finish: Stopped by you.", so the
// trial's own reason never showed; its steps were only counted at the end. On a throwaway database with a stand-in run.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "agents-trial-limit-"))
let S: typeof import("./store"), E: typeof import("./engine")

before(async () => {
  const { migrate, db } = await import("@/server/db")
  S = await import("./store")
  migrate("agents", S.MIGRATIONS)
  ;(await import("./deps")).depsForTest({ memory: { setInstructions: async () => {}, instructions: async () => "", removeOwner: async () => {}, afterRun: async () => {} } as never })
  const K = await import("./kinds"), R = await import("@/server/runs")
  E = await import("./engine")
  // the stand-in AI agent: holds one send, then works until it is stopped, and reports the stop the way the real run does
  K.registerKind({ kind: "agent", word: "AI agent", face: "ai", faces: ["writer"], when: "test", async run(_a, run) {
    db.prepare("INSERT INTO agents_step (run, n, tool, input, size, ms, ok, at, note) VALUES (?, 1, 'run_action', ?, 0, 1, 1, ?, 'held: trial')").run(run.id, JSON.stringify({ summary: "Email the founder of Acme" }), new Date().toISOString())
    const key = R.currentRun()
    for (let i = 0; i < 200 && R.stoppedAt(key) === null; i++) await new Promise(r => setTimeout(r, 10))
    return { status: "failed", recap: "The AI could not finish: Stopped by you." }
  } })
  E.trialLimitForTest(300)
})

test("a trial shows its steps and what it held while it runs, and ends with the time limit as its reason, never 'Stopped by you'", async () => {
  const d = S.saveDraft("agent", { name: "Test lead finder", job: "x", steps: ["x"], apps: [], wake: { type: "manual" }, instructions: "x", asksFirst: [] }, null)
  const started = E.tryDraft(d)
  assert.equal(typeof started, "object")
  await new Promise(r => setTimeout(r, 100))
  const running = E.trialOf(d)!
  assert.equal(running.state, "running")
  assert.equal(running.steps, 1, "its steps show while it runs")
  assert.deepEqual(running.held, ["Email the founder of Acme"], "and what it has held so far")
  for (let i = 0; i < 100 && E.trialOf(d)!.state === "running"; i++) await new Promise(r => setTimeout(r, 20))
  const t = E.trialOf(d)!
  assert.equal(t.state, "failed")
  assert.match(t.error ?? "", /took longer than 4 minutes/)
  assert.doesNotMatch(t.error ?? "", /Stopped by you/)
  assert.deepEqual(t.held, ["Email the founder of Acme"], "what it did until then is kept")
})
