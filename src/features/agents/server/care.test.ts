// What Care uses (server only): read every agent and its runs, run one again, change it as "care" and Undo it.
// On a throwaway database, with a stand-in Memory and Activity.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "agents-care-"))
let A: typeof import("../server"), S: typeof import("./store"), K: typeof import("./kinds")
const instructions = new Map<string, string>()

before(async () => {
  const { migrate } = await import("@/server/db")
  S = await import("./store"); K = await import("./kinds")
  migrate("agents", S.MIGRATIONS)
  ;(await import("./deps")).depsForTest({
    activity: { receipt: () => {} },
    memory: { setInstructions: async (o: string, t: string) => { instructions.set(o, t) }, instructions: async (o: string) => instructions.get(o) ?? "", afterRun: async () => {} } as never,
  })
  A = await import("../server")
  K.registerKind({ kind: "test-care", word: "AI agent", face: "ai", faces: ["writer"], when: "test", async run() { return { status: "done", recap: "Wrote the line" } } })
})

test("Care reads every agent and its runs, runs one again, and changes it as a version it can undo", async () => {
  const a = S.createAgent({ kind: "test-care", name: "Line writer", face: "writer", job: "Writes a line", apps: [], wake: { type: "manual" }, config: {}, build: [] })
  S.setStatus(a.id, "live")
  const since = new Date(Date.now() - 1000).toISOString()
  assert.ok(A.allAgents().some(x => x.id === a.id))

  const r = await A.runAgain(a.id)
  assert.equal(r?.status, "done"); assert.equal(r?.recap, "Wrote the line"); assert.equal(r?.agent, a.id)
  assert.deepEqual(A.runsSince(since).map(x => x.id), [r!.id])
  assert.deepEqual(Object.keys(A.runsOfAgent(a.id)[0]).sort(), ["agent", "endedAt", "id", "recap", "startedAt", "status", "why"])
  assert.equal(A.runsSince(new Date(Date.now() + 60_000).toISOString()).length, 0)

  await S.change(a.id, { instructions: "Write one line." }, "chief", "Built")
  const n = await A.changeAgent(a.id, { instructions: "Write one short line." }, "Shorter lines")
  assert.equal(await A.instructionsOf(a.id), "Write one short line.")
  const v = A.versionsOfAgent(a.id)[0]
  assert.equal(v.n, n); assert.equal(v.by, "care"); assert.ok(!("snapshot" in v))
  assert.equal(typeof await A.undoAgent(a.id, n), "number")
  assert.equal(await A.instructionsOf(a.id), "Write one line.")
  assert.match(String(await A.undoAgent(a.id, n)), /Only the latest/)

  await A.pauseAgent(a.id)
  assert.equal(A.allAgents().find(x => x.id === a.id)?.status, "paused")
  await assert.rejects(A.runAgain("agent-nope00000000"), /no such agent/)
})

test("a kind that builds itself makes a live agent with version 1, and changes it as anyone", async () => {
  K.registerKind({ kind: "test-app", word: "app", face: "ai", faces: ["writer"], when: "test", async run() { return { status: "done", recap: "ok" } } })
  const a = await A.addAgent("test-app", { name: "Orders", job: "Keeps orders", face: "writer", apps: ["Gmail"], config: { board: 1 }, instructions: "Keep orders tidy." }, "chief")
  assert.equal(a.kind, "test-app"); assert.equal(a.status, "live"); assert.deepEqual(a.build, []); assert.deepEqual(a.config, { board: 1 })
  assert.equal(await A.instructionsOf(a.id), "Keep orders tidy.")
  const [v1] = A.versionsOfAgent(a.id)
  assert.equal(v1.n, 1); assert.equal(v1.by, "chief"); assert.equal(v1.what, "Made")
  const n = await A.changeAgentAs(a.id, { name: "Order desk" }, "you", "Renamed")
  const v = A.versionsOfAgent(a.id)[0]
  assert.equal(v.n, n); assert.equal(v.by, "you"); assert.equal(A.getAgent(a.id)?.name, "Order desk")
  await assert.rejects(A.addAgent("test-nokind", { name: "x", job: "x", face: "writer", apps: [], config: {} }, "chief"), /not in this copy/)
})

test("model: new agents run on gpt-6-luna; Setup and change_agent change it as a version, Undo brings it back", async () => {
  const { modelOf, EARLIER_MODEL } = await import("./models")
  const a = S.createAgent({ kind: "agent", name: "Unread mail summary", face: "writer", job: "x", apps: [], wake: { type: "manual" }, config: {}, build: [] })
  assert.equal(a.model, "gpt-6-luna"); assert.equal(modelOf(a).service, "openai")
  assert.equal(modelOf({ model: null }).id, EARLIER_MODEL) // made before 13 Nov
  await S.change(a.id, { instructions: "Summarise." }, "chief", "Built")
  const post = (body: unknown) => A.default.api!.request(`/${a.id}/model`, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } })
  assert.equal((await post({ model: "gpt-9-made-up" })).status, 400)
  const r = await (await post({ model: "claude-sonnet-5-5" })).json() as { version: number }
  assert.equal(S.getAgent(a.id)!.model, "claude-sonnet-5-5")
  assert.equal(A.versionsOfAgent(a.id)[0].what, "Model: Claude Sonnet 5.5")
  const hook = (body: unknown) => A.default.hooks!.request("/change_agent", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } })
  assert.match(((await (await hook({ agent: a.id, model: "nope" })).json()) as { error: string }).error, /model must be one of/)
  const h = await (await hook({ agent: a.id, model: "gpt-6.1-terra", what: "Model changed" })).json() as { version: number }
  assert.equal(S.getAgent(a.id)!.model, "gpt-6.1-terra")
  await A.undoAgent(a.id, h.version)
  assert.equal(S.getAgent(a.id)!.model, "claude-sonnet-5-5")
  assert.ok(r.version < h.version)
  // automations round (22 Nov): Captain's apps: [] means no change, never "no apps"
  S.change(a.id, { apps: ["slack"] }, "you", "Slack")
  await new Promise(res => setTimeout(res, 50))
  await (await hook({ agent: a.id, apps: [], time: "10:00", days: ["mon"], what: "Send at 10am" })).json()
  assert.deepEqual(S.getAgent(a.id)!.apps, ["slack"])
  assert.equal((S.getAgent(a.id)!.wake as { time: string }).time, "10:00")
})
