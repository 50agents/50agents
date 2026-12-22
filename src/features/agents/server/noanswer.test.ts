// A8: an AI agent's setting for a card nobody answers in a day ("skip" by default, or "wait"), who may change it, and
// which runs count as ones the person did not start.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "agents-noanswer-"))
await (await import("@/test-stubs")).offline()
let A: typeof import("../server"), S: typeof import("./store"), W: typeof import("@/server/workspace"), St: typeof import("./harness/steps"), AB: typeof import("./harness/askbefore")
const asked: { owner: string; hours?: number }[] = []

before(async () => {
  const { migrate } = await import("@/server/db")
  S = await import("./store"); W = await import("@/server/workspace"); St = await import("./harness/steps"); AB = await import("./harness/askbefore")
  const R = await import("@/server/runs")
  migrate("agents", S.MIGRATIONS); migrate("runs", R.RUNS_MIGRATIONS)
  ;(await import("./deps")).depsForTest({ activity: { receipt: () => {} }, tasks: { skipUnanswered: (owner: string, hours?: number) => { asked.push({ owner, hours }); return [`Forward ${owner}`] } } as never,
    needs: { openNeed: () => "n1", openNeedsOf: () => [], closeNeed: () => true } as never, memory: { setInstructions: async () => {}, instructions: async () => "", afterRun: async () => {}, removeOwner: async () => {}, ownerTools: () => [] } as never })
  A = await import("../server")
})
const make = (name: string, config: Record<string, unknown> = {}) => { const a = S.createAgent({ kind: "agent", name, face: "writer", job: "x", apps: [], wake: { type: "manual" }, config, build: [] }); S.setStatus(a.id, "live"); return S.getAgent(a.id)! }
const as = <T,>(role: "Owner" | "Admin" | "Member", fn: () => T | Promise<T>) => W.inWorkspace(W.legacy(), { id: `p-${role}`, name: "P", email: "p@example.com", role }, async () => await fn())
const post = (path: string, body: unknown = {}) => A.default.api!.request(path, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } })

test("which runs the person did not start", () => {
  for (const why of ["schedule", "first", "watch", "Continued from its last run", "Care fixed it"]) assert.equal(St.unattendedRun(why), true, why)
  for (const why of ["now", "Work from your task list", "Asked from Captain", St.TRIAL_WHY]) assert.equal(St.unattendedRun(why), false, why)
})

test("the default is skip, and wait only when the person set it", () => {
  assert.equal(AB.ifNoAnswerOf({ config: {} }), "skip"); assert.equal(AB.ifNoAnswerOf({ config: { ifNoAnswer: "wait" } }), "wait"); assert.equal(AB.ifNoAnswerOf({ config: { ifNoAnswer: "junk" } }), "skip")
})

test("an Owner or an Admin changes it as a version with Undo; a Member is refused; the rules switches stay as they were", async () => {
  for (const role of ["Owner", "Admin"] as const) {
    const a = make(`Setting ${role}`, { askBefore: ["sends"] }); await S.change(a.id, { job: "y" }, "you", "first version")
    const r = await as(role, () => post(`/${a.id}/rules`, { ifNoAnswer: "wait" }))
    assert.equal(r.status, 200); assert.ok(((await r.json()) as { version: number | null }).version)
    assert.equal(S.getAgent(a.id)!.config.ifNoAnswer, "wait"); assert.deepEqual(S.getAgent(a.id)!.config.askBefore, ["sends"])
    assert.deepEqual((await as(role, async () => (await (await post(`/${a.id}/rules`, { ifNoAnswer: "wait" })).json()))), { version: null }, "no change, no version")
    assert.equal((await as(role, () => post(`/${a.id}/undo`, { n: S.versionsOf(a.id)[0].n }))).status, 200)
    assert.equal(S.getAgent(a.id)!.config.ifNoAnswer, undefined, "Undo brings the old setting back")
  }
  const a = make("Setting Member")
  const r = await as("Member", () => post(`/${a.id}/rules`, { ifNoAnswer: "wait" }))
  assert.equal(r.status, 403); assert.match(((await r.json()) as { error: string }).error, /Only an Owner or an Admin/)
  assert.equal(S.getAgent(a.id)!.config.ifNoAnswer, undefined)
  const bad = await as("Owner", () => post(`/${a.id}/rules`, { ifNoAnswer: "approve" }))
  assert.equal(bad.status, 400, "never an 'approve' option")
  // a Member cannot undo an Admin's change of it either
  const b = make("Setting Undo"); await S.change(b.id, { job: "y" }, "you", "first version"); await as("Admin", () => post(`/${b.id}/rules`, { ifNoAnswer: "wait" }))
  assert.equal((await as("Member", () => post(`/${b.id}/undo`, { n: S.versionsOf(b.id)[0].n }))).status, 403)
})

test("the timer skips for an AI agent set to skip, leaves one set to wait, and says it in one line in the chat", async () => {
  asked.length = 0
  const skip = make("Skips"), wait = make("Waits", { ifNoAnswer: "wait" })
  await A.default.tick!()
  assert.ok(asked.some(x => x.owner === skip.id), "the default skips")
  assert.ok(!asked.some(x => x.owner === wait.id), "a wait is never asked")
  const line = []
  assert.equal(line.length, 0)
  const said = S.messagesOf(skip.id).filter(m => /I skipped 1 thing no one answered in a day \(see Activity\)/.test(m.text))
  assert.equal(said.length, 1); assert.doesNotMatch(said[0].text, /Forward/, "no task title in its chat"); assert.match(said[0].text, /Nothing was sent or changed/)
  assert.ok(!S.messagesOf(wait.id).some(m => /No one answered/.test(m.text)))
})

test("a batch holding a follow-up is not the person's own; a pure task batch is", async () => {
  const I = await import("./harness/inbox"), { db } = await import("@/server/db")
  const a = make("Batch task"), b = make("Batch mixed")
  I.addTasks(a.id, [{ title: "Do the thing", ask: "Do the thing" }])
  assert.equal(I.nextBatch(a.id)?.why, I.TASK_WHY, "a pure task batch stays the person's")
  I.addTasks(b.id, [{ title: "Do the thing", ask: "Do the thing" }])
  assert.ok(I.setFollowup(b.id, new Date(Date.now() + 3_600_000).toISOString(), "check it"))
  db.prepare("UPDATE agents_followup SET due = ? WHERE agent = ?").run(new Date(Date.now() - 1000).toISOString(), b.id)
  assert.deepEqual(I.dueFollowups(), [b.id])
  const batch = I.nextBatch(b.id)!
  assert.equal(batch.items.length, 2, "the task and the follow-up run together")
  assert.notEqual(batch.why, I.TASK_WHY); assert.equal(St.unattendedRun(batch.why), true)
})

test("a task skipped after a day settles its run's wait as skipped, not declined", async () => {
  const I = await import("./harness/inbox")
  const a = make("Settle")
  const [t] = I.addTasks(a.id, [{ title: "Forward it", ask: "x" }])
  I.setTask(t.id, "waiting", null, 77)
  assert.deepEqual(I.settleWaiting(a.id, () => [{ status: "cancelled", skipped: true }]), ["Forward it: dropped, skipped: no one answered in a day."])
  const [u] = I.addTasks(a.id, [{ title: "Other", ask: "y" }])
  I.setTask(u.id, "waiting", null, 78)
  assert.deepEqual(I.settleWaiting(a.id, () => [{ status: "declined" }]), ["Other: dropped, you declined it."])
})
