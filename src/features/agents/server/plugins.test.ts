// The plug-in points other kinds use (Automations first): onChange can refuse or rebuild a change, recordRun records a
// run that started outside our timer. On a throwaway database, with no Memory or Activity on the network.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "agents-test-"))
let S: typeof import("./store"), K: typeof import("./kinds"), E: typeof import("./engine")
const receipts: { agent: string; what: string; ok?: boolean }[] = []

before(async () => {
  const { migrate } = await import("@/server/db")
  S = await import("./store"); K = await import("./kinds"); E = await import("./engine")
  migrate("agents", S.MIGRATIONS)
  ;(await import("./deps")).depsForTest({ activity: { receipt: r => { receipts.push(r) } } })
  K.registerKind({
    kind: "test-auto", word: "automation", face: "flow", faces: ["keeper"], when: "test", ownTimer: true,
    whenWords: a => `On each test event (${String(a.config.event ?? "none")})`,
    async onChange(before, after) {
      if (after.name === "Refused") throw new Error("The flow could not be rebuilt")
      if (after.instructions === "boom") throw new Error("Those steps could not be built")
      return { ...before.config, rebuilt: true }
    },
    async run() { return { status: "done", recap: "unused" } },
  })
})

const make = () => S.createAgent({ kind: "test-auto", name: "Paid to Slack", face: "keeper", job: "Posts each payment", apps: [], wake: { type: "manual" }, config: { event: "stripe" }, build: [] })

test("onChange: a throw cancels the change; a returned config is saved and versioned", async () => {
  const a = make()
  await assert.rejects(S.change(a.id, { name: "Refused" }, "you", "Rename"), /could not be rebuilt/)
  assert.equal(S.getAgent(a.id)!.name, "Paid to Slack")
  await assert.rejects(S.change(a.id, { instructions: "boom" }, "you", "New steps"), /could not be built/) // it sees new instructions
  assert.equal(S.versionsOf(a.id).length, 0)
  const n = await S.change(a.id, { name: "Payments to Slack" }, "you", "Rename")
  const after = S.getAgent(a.id)!
  assert.equal(after.name, "Payments to Slack")
  assert.deepEqual(after.config, { event: "stripe", rebuilt: true })
  assert.equal(S.versionsOf(a.id).find(v => v.n === n)!.snapshot.config.rebuilt, true)
  assert.equal(K.whenOf(after), "On each test event (stripe)")
})

test("recordRun records a run that started elsewhere, with its item and a receipt", async () => {
  const a = make()
  const startedAt = new Date(Date.now() - 5000).toISOString()
  const id = await E.recordRun(a.id, { why: "event", startedAt, result: { status: "done", recap: "Posted 1 payment", item: { title: "Payment from Acme", summary: "$509 posted in #finance", body: "" } } })
  const r = S.getRun(id)!
  assert.equal(r.status, "done")
  assert.equal(r.startedAt, startedAt)
  assert.equal(r.item!.title, "Payment from Acme")
  assert.ok(receipts.some(x => x.agent === "Paid to Slack" && x.what === "Posted 1 payment"))
  await assert.rejects(E.recordRun("agent-nope00000000", { why: "event", startedAt, result: { status: "done", recap: "x" } }))
})

test("ownTimer: the timer never claims it", () => {
  const a = make()
  S.setStatus(a.id, "live")
  S.setNext(a.id, new Date(Date.now() - 60_000).toISOString())
  assert.ok(!S.claimDue().some(x => x.id === a.id))
})

test("a delete while a run is going: the run stops, records nothing, and its app tools refuse every app", async () => {
  const scopes: { owner: string; apps: string[] }[] = [], forgot: string[] = [], alone: string[] = []
  ;(await import("./deps")).depsForTest({
    activity: { receipt: r => { receipts.push(r) } },
    tasks: { actionTools: (owner, o) => { scopes.push({ owner, apps: o.apps }); return [] }, forgetOwner: owner => { forgot.push(owner) } },
    settings: { forgetAutonomy: owner => { alone.push(owner) } },
  })
  let release!: () => void
  const started = new Promise<void>(go => K.registerKind({
    kind: "test-slow", word: "AI agent", face: "ai", faces: ["writer"], when: "test",
    async run() { go(); await new Promise<void>(r => { release = r }); return { status: "done", recap: "Sent the summary", item: { title: "Late", summary: "", body: "" } } },
  }))
  const a = S.createAgent({ kind: "test-slow", name: "Late sender", face: "writer", job: "x", apps: ["gmail"], wake: { type: "manual" }, config: {}, build: [] })
  const before = receipts.length
  const run = E.runAgent(a, "now")
  await started
  await E.removeAgent(a)
  assert.ok(E.isStopped(a.id))
  assert.deepEqual(scopes.at(-1), { owner: a.id, apps: [] }) // Tasks now refuses every app for it
  assert.deepEqual(forgot, [a.id]) // and is asked to close what it left
  assert.deepEqual(alone, [a.id]) // Settings forgets what it may do alone
  release()
  assert.equal(await run, null)
  assert.equal(S.getAgent(a.id), undefined)
  assert.equal(S.runsOf(a.id).length, 0)
  assert.equal(receipts.length, before) // no receipt for a run of a deleted agent
})

test("a kind's chat answers first; its reply is kept in the agent's chat with no version", async () => {
  const heard: string[] = []
  K.registerKind({
    kind: "test-browse", word: "browser agent", face: "browser", faces: ["writer"], when: "test",
    async chat(_a, message) { heard.push(message); return { reply: "Opening the supplier site now." } },
    async run() { return { status: "done", recap: "unused" } },
  })
  const a = S.createAgent({ kind: "test-browse", name: "Price checker", face: "writer", job: "x", apps: [], wake: { type: "manual" }, config: {}, build: [] })
  assert.deepEqual(await E.chat(a, "Check today's price"), { reply: "Opening the supplier site now.", version: null })
  assert.deepEqual(heard, ["Check today's price"])
  assert.deepEqual(S.messagesOf(a.id).map(m => [m.role, m.text]), [["you", "Check today's price"], ["agent", "Opening the supplier site now."]])
})

test("rescheduleAll: a zone change moves every live scheduled agent's next time, and leaves paused, manual and running ones", async () => {
  const W = await import("./wake")
  K.registerKind({ kind: "test-zone", word: "AI agent", face: "ai", faces: ["writer"], when: "test", async run() { return { status: "done", recap: "ok" } } })
  const wake = { type: "schedule" as const, days: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as never, time: "09:00" }
  const make = (status: "live" | "paused", w: typeof wake | { type: "manual" } = wake) => { const a = S.createAgent({ kind: "test-zone", name: "Zone", face: "writer", job: "x", apps: [], wake: w, config: {}, build: [] }); S.setStatus(a.id, status); return a.id }
  W.zoneForTest(() => "Asia/Kolkata")
  const live = make("live"), paused = make("paused"), manual = make("live", { type: "manual" })
  const before = S.getAgent(live)!.nextRunAt!
  assert.equal(new Date(before).getUTCMinutes(), 30) // 9:00 Kolkata is :30 UTC
  W.zoneForTest(() => "Europe/London")
  assert.ok(E.rescheduleAll() >= 1)
  const after = S.getAgent(live)!.nextRunAt!
  assert.equal(new Date(after).getUTCMinutes(), 0); assert.notEqual(after, before) // 9:00 London
  assert.equal(S.getAgent(paused)!.nextRunAt, null); assert.equal(S.getAgent(manual)!.nextRunAt, null)
  assert.equal(E.rescheduleAll(), 0) // nothing left to move
  W.zoneForTest(null)
})

test("a build cut off by a restart is picked up again from its step; after 3 pick-ups it fails with Try again", async () => {
  const { db } = await import("@/server/db")
  const did: string[] = []
  K.registerKind({ kind: "test-resume", word: "AI agent", face: "ai", faces: ["writer"], when: "test",
    build: [{ key: "make", label: "Making its part", do: async () => { did.push("make") } }],
    async run() { return { status: "done", recap: "First run" } } })
  const old = new Date(Date.now() - 3 * 60_000).toISOString()
  const make = () => {
    const a = S.createAgent({ kind: "test-resume", name: "Resumed", face: "writer", job: "x", apps: [], wake: { type: "manual" }, config: {}, build: [
      { key: "name", label: "Name and job", state: "done" }, { key: "make", label: "Making its part", state: "doing" }, { key: "first", label: "First run", state: "todo" }] })
    db.prepare("UPDATE agents_agent SET updated_at = ? WHERE id = ?").run(old, a.id)
    return a.id
  }
  // cut off mid-step: picked up, the step done, live, the first run done
  const id = make()
  E.resumeStuck()
  for (let i = 0; i < 50 && S.getAgent(id)?.build.find(s => s.key === "first")?.state !== "done"; i++) await new Promise(r => setTimeout(r, 20))
  assert.deepEqual(did, ["make"])
  assert.equal(S.getAgent(id)!.status, "live")
  assert.equal(S.getAgent(id)!.build.find(s => s.key === "first")?.state, "done")
  // touched in the last 2 minutes: left alone
  const fresh = make(); db.prepare("UPDATE agents_agent SET updated_at = ? WHERE id = ?").run(new Date().toISOString(), fresh)
  E.resumeStuck()
  assert.equal(S.getAgent(fresh)!.build.find(s => s.key === "make")?.tries, undefined)
  // a fourth pick-up gives up with Try again
  const stuck = make()
  S.setBuild(stuck, S.getAgent(stuck)!.build.map(s => s.key === "make" ? { ...s, tries: 3 } : s)); db.prepare("UPDATE agents_agent SET updated_at = ? WHERE id = ?").run(old, stuck)
  E.resumeStuck()
  const step = S.getAgent(stuck)!.build.find(s => s.key === "make")!
  assert.equal(step.state, "failed"); assert.match(step.note!, /Try again/)
  // Care's one tap: buildAgain clears tries and goes on to live
  const A = await import("../server")
  assert.equal(A.buildAgain(stuck), true)
  for (let i = 0; i < 50 && S.getAgent(stuck)?.status !== "live"; i++) await new Promise(r => setTimeout(r, 20))
  assert.equal(S.getAgent(stuck)!.status, "live"); assert.equal(S.getAgent(stuck)!.build.find(s => s.key === "make")?.tries, undefined)
  for (let i = 0; i < 50 && S.getAgent(stuck)?.build.find(s => s.key === "first")?.state !== "done"; i++) await new Promise(r => setTimeout(r, 20))
  assert.equal(A.buildAgain(stuck), false) // nothing stopped now
  assert.throws(() => A.buildAgain("agent-nope00000000"), /no such agent/)
})
