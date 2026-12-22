// D214: at 0 credits no run starts (scheduled, Run now, a retry): no failed run, no charge; the card reads "Paused: out of credits".
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "agents-credits-"))
delete process.env.CREDITS_OFF // credits count here, as on the hosted app
let A: typeof import("../server"), S: typeof import("./store"), K: typeof import("./kinds"), E: typeof import("./engine"), D: typeof import("./deps"), AI: typeof import("@/server/ai")
let ran = 0, out = false
const items: unknown[] = []
const needs = { openNeed: (n: unknown) => { items.push(n); return `need-${items.length}` }, openNeedsOf: () => [], closeNeed: () => true }
const memory = { setInstructions: async () => {}, instructions: async () => "", afterRun: async () => {}, removeOwner: async () => {}, ownerTools: () => [], context: async () => "" }
let day: string | null = null, perRun: string | null = null
const settings = { capOf: (_o: string, start?: string) => start ? perRun ?? day : day }

before(async () => {
  const { migrate } = await import("@/server/db")
  S = await import("./store"); K = await import("./kinds"); E = await import("./engine"); D = await import("./deps"); AI = await import("@/server/ai")
  migrate("agents", S.MIGRATIONS)
  D.depsForTest({ activity: { receipt: () => {} }, needs: needs as never, care: false, memory: memory as never, settings: settings as never })
  await import("./normal")
  A = await import("../server")
  AI.onGate(() => out ? "Out of credits: add the plan or top up in Settings, Usage." : null)
  K.registerKind({ kind: "test-credits", word: "AI agent", face: "ai", faces: ["writer"], when: "test", async run() { ran++; return { status: "done", recap: "Done" } } })
})

const card = async (id: string) => ((await (await A.default.api!.request("/")).json()) as { agents: { id: string; held: string | null }[] }).agents.find(x => x.id === id)!

test("at 0 credits: no run starts, nothing fails, the card is held; when credits come back it runs as normal", async () => {
  const a = S.createAgent({ kind: "test-credits", name: "Daily digest", face: "writer", job: "x", apps: [], wake: { type: "manual" }, config: {}, build: [] })
  S.setStatus(a.id, "live")
  out = true
  assert.equal(await E.runAgent(S.getAgent(a.id)!, "schedule"), null)
  assert.equal(ran, 0)
  assert.equal(A.runsOfAgent(a.id).length, 0) // no failed run for Care to "fix"
  assert.equal(items.length, 0) // nobody is told something broke
  await assert.rejects(A.runAgain(a.id), /Out of credits/)
  await assert.rejects(A.runWith(a.id, { why: "A lead was added" }), /Out of credits/)
  const r = await A.default.api!.request(`/${a.id}/run`, { method: "POST" })
  assert.equal(r.status, 409)
  assert.equal(A.runsOfAgent(a.id).length, 0)
  assert.equal((await card(a.id)).held, "Paused: out of credits")
  // the person's own pause stays plain Paused
  S.setStatus(a.id, "paused"); assert.equal((await card(a.id)).held, null); S.setStatus(a.id, "live")
  out = false
  assert.equal((await card(a.id)).held, null)
  const done = await E.runAgent(S.getAgent(a.id)!, "schedule")
  assert.equal(done?.status, "done"); assert.equal(ran, 1)
})

test("a build's first run at 0 credits waits with the reason, it is not marked done", async () => {
  const a = S.createAgent({ kind: "test-credits", name: "Weekly note", face: "writer", job: "x", apps: [], wake: { type: "manual" }, config: {}, build: [
    { key: "name", label: "Name and job", state: "done" }, { key: "first", label: "First run", state: "todo" }] })
  out = true
  await E.continueBuild(a.id)
  const first = S.getAgent(a.id)!.build.find(s => s.key === "first")!
  assert.equal(first.state, "failed"); assert.match(first.note ?? "", /Out of credits/)
  assert.equal(ran, 1)
  out = false
})

test("a spending limit stops the run with its reason: stopped, not failed; nobody is told it broke", async () => {
  const { statusLine } = await import("../status")
  const a = S.createAgent({ kind: "test-credits", name: "Lead sorter", face: "writer", job: "x", apps: [], wake: { type: "manual" }, config: {}, build: [] })
  S.setStatus(a.id, "live")
  day = "Stopped: Lead sorter reached its 1,000-credit limit for today. It picks up again tomorrow, or raise it in Settings, Autonomy."
  const before = ran, r = await E.runAgent(S.getAgent(a.id)!, "schedule")
  assert.equal(r?.status, "stopped"); assert.equal(r?.recap, day); assert.equal(ran, before) // the kind never ran
  assert.equal(items.length, 0)
  const c = (await (await A.default.api!.request("/")).json() as { agents: (Parameters<typeof statusLine>[0] & { id: string })[] }).agents.find(x => x.id === a.id)!
  assert.deepEqual(statusLine(c), { text: day, tone: "warning" })
  day = null
  // an AI agent's run: its own limit, looked at before its AI step (no AI is called)
  const n = S.createAgent({ kind: "agent", name: "Big run", face: "writer", job: "x", apps: [], wake: { type: "manual" }, config: {}, build: [] })
  S.setStatus(n.id, "live")
  perRun = "Stopped: this run reached its 200-credit limit. You can raise it in Settings, Autonomy."
  const s = await E.runAgent(S.getAgent(n.id)!, "now")
  assert.equal(s?.status, "stopped"); assert.equal(s?.recap, perRun)
  assert.equal(items.length, 0)
  perRun = null
})

test("an AI agent that works only when asked has no first run at build: nothing to do yet, so nothing reads as failed (23 Nov)", async () => {
  const a = S.createAgent({ kind: "agent", name: "Test asked only", face: "writer", job: "x", apps: [], wake: { type: "manual" }, config: {}, build: [
    { key: "name", label: "Name and job", state: "done" }, { key: "first", label: "First run", state: "todo" }] })
  await E.continueBuild(a.id)
  const b = S.getAgent(a.id)!, first = b.build.find(s => s.key === "first")!
  assert.equal(first.state, "done"); assert.match(first.note ?? "", /Ready\. Ask it in its chat/)
  assert.equal(b.status, "live")
  assert.equal(A.runsOfAgent(a.id).length, 0, "no run, so no \"Last run did not work\"")
})
