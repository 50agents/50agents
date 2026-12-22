// Stop everywhere in Agents: a stopped chat message leaves the chat and changes nothing; a stopped run ends as
// Stopped (never failed, no Needs you item, nothing for Care); a stopped Build it leaves the plan open and nothing live.
// On a throwaway database with stand-ins; the charge of a stopped answer is tested in src/server/stop.test.ts.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "agents-stop-"))
await (await import("@/test-stubs")).offline() // viaSocket answers nothing in tests (test-guard: no real network)
let S: typeof import("./store"), K: typeof import("./kinds"), E: typeof import("./engine"), R: typeof import("@/server/runs")
const needs: string[] = [], deleted: string[] = []
const wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms))
let release: () => void = () => {}
const gate = () => new Promise<void>(r => { release = r })
// up to 20 s: under the full suite's load a build's earlier steps took longer than the old 4 s (manager, 22 Nov: one flake)
const until = async (ok: () => boolean) => { for (let i = 0; i < 2000 && !ok(); i++) await wait(10); assert.ok(ok(), "timed out waiting") }

before(async () => {
  const { migrate } = await import("@/server/db")
  S = await import("./store"); K = await import("./kinds"); R = await import("@/server/runs")
  migrate("agents", S.MIGRATIONS); migrate("runs", R.RUNS_MIGRATIONS)
  ;(await import("./deps")).depsForTest({
    activity: { receipt: () => {} },
    memory: { setInstructions: async () => {}, instructions: async () => "", afterRun: async () => {}, removeOwner: async () => {} } as never,
    needs: { openNeed: (n: { kind: string }) => { needs.push(n.kind); return "n1" }, openNeedsOf: () => [], closeNeed: () => false } as never,
  })
  E = await import("./engine")
  await import("../server")
  // a kind whose run waits until the test lets it go, then answers as a run cut off midway would (a failure)
  K.registerKind({ kind: "test-stop", word: "AI agent", face: "ai", faces: ["writer"], when: "test",
    async run() { await gate(); return { status: "failed", recap: "It was cut off" } },
    // its own build step waits too (an automation's flow being made), and what it made goes with a delete
    build: [{ key: "flow", label: "Its flow", async do() { await gate(); return "made" } }],
    onDelete(a) { deleted.push(a.id) },
  })
})

const live = () => { const a = S.createAgent({ kind: "test-stop", name: "Stopper", face: "writer", job: "Waits", apps: [], wake: { type: "manual" }, config: {}, build: [] }); S.setStatus(a.id, "live"); return S.getAgent(a.id)! }

test("a stopped chat message leaves the chat, sends nothing and changes nothing", async () => {
  const a = live(), run = "run-chatstop01"
  R.stopRun(run)
  await assert.rejects(R.withRun(run, () => E.chat(a, "run at 9 instead")), R.isStopped)
  assert.equal(S.messagesOf(a.id).length, 0, "its message is hidden")
  assert.equal(S.versionsOf(a.id).length, 0, "no change was made")
})

test("Run now, then Stop: the run ends as Stopped, not failed, and nothing reaches the person or Care", async () => {
  const a = live()
  const p = E.runAgent(a, "now")
  await wait(20)
  assert.equal(S.runsOf(a.id, 1)[0].status, "running")
  assert.ok(E.stopAgentRun(a))
  assert.ok(E.stopping(S.runsOf(a.id, 1)[0]), "the screen shows Stopping until its step ends")
  release()
  const r = await p
  assert.equal(r?.status, "stopped")
  assert.equal(r?.recap, "Stopped by you.")
  assert.equal(needs.filter(k => k === "failed_run").length, 0, "no Needs you item")
  assert.equal(E.failureOf(a, r!), null, "Care finds nothing to fix")
  assert.ok(!E.stopAgentRun(a), "nothing left to stop")
})

test("Stop during Build it: the plan is open again, the half-built agent and what its kind made are gone, nothing live", async () => {
  const draft = S.saveDraft("test-stop", { name: "Half built", job: "Waits", steps: ["wait"], apps: [], wake: { type: "manual" }, instructions: "Wait.", asksFirst: [] }, null)
  const a = E.buildFromDraft(draft)
  assert.ok(typeof a !== "string")
  await until(() => S.getAgent(a.id)?.build.find(s => s.key === "flow")?.state === "doing")
  const now = S.getAgent(a.id)!
  assert.ok(E.buildStoppable(now))
  assert.equal(now.build.find(s => s.key === "flow")?.state, "doing")
  assert.equal(await E.stopBuild(a.id), null)
  release() // the step that was running in viaSocket finishes, then the build is undone
  await until(() => !S.getAgent(a.id))
  assert.equal(S.getAgent(a.id), undefined, "no agent left, so nothing half-built is live")
  assert.equal(S.getDraft(draft)?.status, "open", "the plan is as it was before Build it")
  assert.equal(S.getDraft(draft)?.agent, null)
  assert.ok(deleted.includes(a.id), "its kind cleaned up what it made (an automation's flow)")
  // it builds again from the same plan
  const again = E.buildFromDraft(draft)
  assert.ok(typeof again !== "string")
  await until(() => S.getAgent(again.id)?.build.find(s => s.key === "flow")?.state === "doing")
  assert.equal(await E.stopBuild(again.id), null); release()
  await until(() => !S.getAgent(again.id))
})

test("when its kind cannot follow a status change (viaSocket refused to switch a flow on), it never reads live", async () => {
  K.registerKind({ kind: "test-refuse", word: "automation", face: "flow", faces: ["writer"], when: "test",
    async run() { return { status: "done", recap: "ok" } },
    onStatus(_a, status) { if (status === "live") throw new Error("viaSocket did not switch it on") },
  })
  const a = S.createAgent({ kind: "test-refuse", name: "Refuser", face: "writer", job: "x", apps: [], wake: { type: "manual" }, config: {}, build: [] })
  S.setStatus(a.id, "paused")
  await assert.rejects(E.setStatus(S.getAgent(a.id)!, "live"), /did not switch it on/)
  assert.equal(S.getAgent(a.id)!.status, "paused") // put back
  await E.setStatus(S.getAgent(a.id)!, "paused") // pausing still works
  assert.equal(S.getAgent(a.id)!.status, "paused")
})
