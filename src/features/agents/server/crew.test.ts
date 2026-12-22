// Apps' crew: members owned by an app (drafted, built, off every list, gone with their app), tools lent to a run,
// a run with a reason. On a throwaway database, with a stand-in Memory and Activity.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "agents-crew-"))
await (await import("@/test-stubs")).offline() // viaSocket answers nothing in tests (test-guard: no real network)
let A: typeof import("../server"), S: typeof import("./store"), K: typeof import("./kinds"), E: typeof import("./engine")
const instructions = new Map<string, string>(), runs: { why: string; task?: string }[] = []
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))

before(async () => {
  const { migrate } = await import("@/server/db")
  S = await import("./store"); K = await import("./kinds"); E = await import("./engine")
  migrate("agents", S.MIGRATIONS)
  ;(await import("./deps")).depsForTest({
    activity: { receipt: () => {} },
    memory: { setInstructions: async (o: string, t: string) => { instructions.set(o, t) }, instructions: async (o: string) => instructions.get(o) ?? "", afterRun: async () => {}, removeOwner: async () => {} } as never,
  })
  A = await import("../server")
  K.registerKind({ kind: "test-crew", word: "AI agent", face: "ai", faces: ["writer", "scout"], when: "test", async run(_a, r) { runs.push({ why: r.why, task: r.task }); return { status: "done", recap: "Followed up" } } })
})

test("an app's crew member: drafted and built for the app, off every list, read by app, and gone with its app", async () => {
  const app = S.createAgent({ kind: "test-crew", name: "Leads", face: "writer", job: "The leads app", apps: [], wake: { type: "manual" }, config: {}, build: [] })
  S.setStatus(app.id, "live")
  await assert.rejects(A.draftFor("test-crew", { name: "" }, { app: app.id }), /./)
  const draft = await A.draftFor("test-crew", { name: "Follow-up", job: "Writes to new leads", steps: ["Write"], apps: [], instructions: "Write once.", asks_first: [] }, { app: app.id })
  assert.match(draft, /^draft-/)
  const m = A.buildDraft(draft)
  assert.equal(m.app, app.id)
  assert.throws(() => A.buildDraft(draft), /Already built/)
  for (let i = 0; i < 50 && S.getAgent(m.id)?.status === "building"; i++) await wait(20)

  assert.deepEqual(A.agentsOfApp(app.id).map(x => x.id), [m.id])
  const list = async (q = "") => ((await (await A.default.api!.request(`/${q}`)).json()) as { agents: { id: string; app: string | null }[] }).agents
  assert.ok(!(await list()).some(x => x.id === m.id)) // the sidebar, Home and the board read this
  assert.ok((await list()).some(x => x.id === app.id))
  assert.equal((await list("?all=1")).find(x => x.id === m.id)?.app, app.id)
  assert.equal((await A.default.api!.request(`/${m.id}`)).status, 200)
  assert.ok(!(await A.default.prompt!()).includes(m.id)) // Chief's list leaves it out

  await E.removeAgent(S.getAgent(app.id)!)
  assert.equal(S.getAgent(m.id), undefined)
  assert.equal(A.agentsOfApp(app.id).length, 0)
})

test("runWith: a run with a reason the screen shows and a task in its message; null while one is going", async () => {
  const a = S.createAgent({ kind: "test-crew", name: "Greeter", face: "writer", job: "x", apps: [], wake: { type: "manual" }, config: {}, build: [] })
  S.setStatus(a.id, "live")
  const r = await A.runWith(a.id, { why: "A lead was added", task: "Greet Asha at asha@example.com" })
  assert.equal(r?.why, "A lead was added"); assert.equal(r?.status, "done")
  assert.deepEqual(runs.at(-1), { why: "A lead was added", task: "Greet Asha at asha@example.com" })
  await assert.rejects(A.runWith("agent-nope00000000", { why: "x" }), /no such agent/)
})

test("lendTools: every lender's tools for the agent, a failing lender gives nothing, and it can stop", () => {
  const a = S.createAgent({ kind: "test-crew", name: "Lent", face: "writer", job: "x", apps: [], wake: { type: "manual" }, config: {}, build: [], app: "app-1" })
  const tool = (name: string) => ({ type: "function", name }) as never
  const stop = A.lendTools(x => x.app ? [tool(`records_${x.app}`)] : [])
  const stop2 = A.lendTools(() => { throw new Error("broken") })
  assert.deepEqual(A.lentTools(a).map(t => (t as { name: string }).name), ["records_app-1"])
  assert.deepEqual(A.lentTools({ ...a, app: null }), [])
  stop(); stop2()
  assert.deepEqual(A.lentTools(a), [])
})

test("deleteAgent: one member off its crew, the rest stay; false for no such agent", async () => {
  const mk = (name: string) => S.createAgent({ kind: "test-crew", name, face: "writer", job: "x", apps: [], wake: { type: "manual" }, config: {}, build: [], app: "app-del" })
  const one = mk("One"), two = mk("Two")
  assert.equal(await A.deleteAgent(one.id), true)
  assert.equal(S.getAgent(one.id), undefined)
  assert.deepEqual(A.agentsOfApp("app-del").map(x => x.id), [two.id])
  assert.equal(await A.deleteAgent(one.id), false)
})

test("its chat knows what Memory knows: the business's facts, its lessons, and its crew space (live, 13 Nov)", async () => {
  const D = await import("./deps"), asked: { owner: string; task: string; crew?: string }[] = []
  D.depsForTest({
    activity: { receipt: () => {} },
    memory: { instructions: async () => "Write ideas.", context: async (owner: string, task: string, o?: { crew?: string }) => { asked.push({ owner, task, crew: o?.crew }); return "## What the business has told us\n- Our best seller is the almond croissant" } } as never,
  })
  const a = S.createAgent({ kind: "test-crew", name: "Ideas", face: "writer", job: "x", apps: [], wake: { type: "manual" }, config: {}, build: [], app: "app-9" })
  const p = await E.chatPrompt(a, "What is our best seller?")
  assert.match(p, /almond croissant/)
  assert.deepEqual(asked.at(-1), { owner: a.id, task: "What is our best seller?", crew: "app-9" })
})
