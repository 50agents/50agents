// P15 (live, 13 Nov): crew members were made for an app already deleted. Crew work under way must stop when its app goes:
// no member is built for it, and one made just as it went is taken back. On a throwaway database; Agents' draft and build
// are stubbed so nothing reaches viaSocket.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "apps-gone-test-"))
let AS: typeof import("@/features/agents/server/store"), A: typeof import("@/features/agents/server")
let Apps: typeof import("../server"), S: typeof import("./store"), api: typeof import("./agents-api")
let R: typeof import("../recipes")

before(async () => {
  const { migrate } = await import("@/server/db")
  AS = await import("@/features/agents/server/store")
  migrate("agents", AS.MIGRATIONS)
  ;(await import("@/features/agents/server/deps")).depsForTest({})
  A = await import("@/features/agents/server")
  S = await import("./store"); migrate("apps", S.MIGRATIONS)
  Apps = await import("../server") // registers the "app" kind
  api = await import("./agents-api")
  R = await import("../recipes")
})

const newApp = () => AS.createAgent({ kind: "app", name: "Leads", face: "sorter", job: "Leads", apps: [], wake: { type: "manual" }, config: structuredClone(R.recipeOf("leads")!.spec) as unknown as Record<string, unknown>, build: [] })

test("an app deleted while its crew's first draft is made gets no members", async () => {
  const app = newApp()
  let built = 0
  api.agentsApi.draftFor = async () => { await A.deleteAgent(app.id); return "draft-1" }
  api.agentsApi.buildDraft = () => { built++; return AS.createAgent({ kind: "agent", name: "Closer", face: "closer", job: "x", apps: [], wake: { type: "manual" }, build: [], app: app.id }) as never }
  await Apps.buildCrew(app)
  assert.equal(built, 0)
  assert.equal(AS.agentsOfApp(app.id).length, 0)
  assert.equal(S.membersOf(app.id).length, 0)
})

test("a member made just as its app is deleted is taken back, and no more are made", async () => {
  const app = newApp()
  let built = 0
  api.agentsApi.draftFor = async () => "draft-2"
  api.agentsApi.buildDraft = () => {
    built++
    const m = AS.createAgent({ kind: "agent", name: "Closer", face: "closer", job: "x", apps: [], wake: { type: "manual" }, build: [], app: app.id })
    AS.deleteAgent(app.id); Apps.alive(app.id) // the app's own row goes (as Agents' delete does) while this member is made
    return m as never
  }
  await Apps.buildCrew(app)
  assert.equal(built, 1)
  assert.equal(AS.agentsOfApp(app.id).length, 0, "the member made as its app went is still there")
  assert.equal(S.membersOf(app.id).length, 0)
})
