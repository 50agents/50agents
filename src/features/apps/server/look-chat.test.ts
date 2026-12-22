// Apps: the look is set only by asking (the app's chat, which is where Captain's change_app also lands), and the two B5 routes are
// gone (1 Dec: no Change mode, no Look picker). The chat's model is stubbed (`chatDeps.chatApp`): no model, no network.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "apps-look-"))
let AS: typeof import("@/features/agents/server/store"), Apps: typeof import("../server"), AI: typeof import("./ai")
import { check, type AppSpec } from "../spec"

before(async () => {
  const m = await import("@/server/db")
  AS = await import("@/features/agents/server/store"); m.migrate("agents", AS.MIGRATIONS)
  ;(await import("@/features/agents/server/deps")).depsForTest({})
  const S = await import("./store"); m.migrate("apps", S.MIGRATIONS)
  const act = await import("@/features/activity/server"); m.migrate("activity", (act.default as { migrations: string[] }).migrations)
  AI = await import("./ai")
  Apps = await import("../server")
})

const SPEC = (): AppSpec => ({
  lists: [{ key: "leads", name: "Leads", one: "Lead", title: "name", fields: [{ key: "name", label: "Name", type: "text" }, { key: "stage", label: "Stage", type: "choice", options: ["New", "Won"] }] }],
  screens: [{ key: "pipeline", name: "Pipeline", parts: [{ type: "table", list: "leads", columns: ["name"] }] }],
  overview: [],
})
const newApp = async () => { const a = AS.createAgent({ kind: "app", name: "Shop", face: "sorter", job: "Shop", apps: [], wake: { type: "manual" }, config: structuredClone(SPEC()) as unknown as Record<string, unknown>, build: [] }); await AS.firstVersion(a, "you"); return a }
const api = () => Apps.default.api as { request: (u: string, init?: RequestInit) => Response | Promise<Response> }
const post = async (url: string, body: unknown) => {
  const r = await api().request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
  return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, any> }
}
const specNow = (id: string) => AS.getAgent(id)!.config as unknown as AppSpec

test("the Change-block route and the look route no longer exist", async () => {
  const a = await newApp()
  const before = JSON.stringify(specNow(a.id)), n0 = AS.versionsOf(a.id).length
  assert.equal((await post(`/${a.id}/screens/pipeline/blocks`, { path: [0], set: { columns: ["name"] } })).status, 404)
  assert.equal((await post(`/${a.id}/look`, { accent: "Forest" })).status, 404)
  assert.equal(JSON.stringify(specNow(a.id)), before); assert.equal(AS.versionsOf(a.id).length, n0)
})

test("asking the app's chat for a look saves the theme as one version by the person, and Undo takes it back", async () => {
  const a = await newApp(), was = JSON.stringify(specNow(a.id))
  const asked: string[] = []
  Apps.chatDeps.chatApp = (async (_app: unknown, message: string) => {
    asked.push(message)
    return { reply: "Done, greener and roomier.", what: "Set the look: accent Forest, density roomy", ops: [{ op: "set_look", accent: "Forest", density: "roomy", corners: null }], missing: null, problem: null }
  }) as unknown as typeof AI.chatApp
  const out = await post(`/${a.id}/chat`, { message: "make it greener, roomier" })
  assert.equal(out.status, 200, JSON.stringify(out.body))
  assert.deepEqual(asked, ["make it greener, roomier"])
  assert.deepEqual(specNow(a.id).theme, { accent: "Forest", density: "roomy" })
  assert.deepEqual(check(specNow(a.id)), [])
  const v = AS.versionsOf(a.id)[0]
  assert.equal(v.n, out.body.version); assert.equal(v.by, "you")
  assert.equal(typeof await AS.undo(a.id, out.body.version), "number")
  assert.equal(JSON.stringify(specNow(a.id)), was, "Undo puts back exactly what was there")
})
