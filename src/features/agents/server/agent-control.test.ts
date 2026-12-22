// Captain step 4, piece 2: agent_control runs, pauses, resumes or deletes one agent from Captain's chat. The agent is one of
// this workspace's own (P70), never an app's crew member; delete only opens a Needs you card and the person's tap deletes
//; the card's chat comes from Captain's call header only (P78). On a throwaway database with stand-ins.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "agents-control-"))
let A: typeof import("../server"), S: typeof import("./store"), K: typeof import("./kinds")
let ran = 0
const needs: { kind: string; chat?: string; payload: unknown; title: string }[] = []

before(async () => {
  const { migrate } = await import("@/server/db")
  S = await import("./store"); K = await import("./kinds")
  migrate("agents", S.MIGRATIONS)
  ;(await import("./deps")).depsForTest({
    activity: { receipt: () => {} },
    memory: { setInstructions: async () => {}, instructions: async () => "", afterRun: async () => {}, removeOwner: async () => {} } as never,
    needs: { openNeed: (n: { kind: string; chat?: string; payload: unknown; title: string }) => { needs.push(n); return `need-${needs.length}` }, openNeedsOf: () => [], closeNeed: () => true } as never,
  })
  A = await import("../server")
  K.registerKind({ kind: "test-control", word: "automation", face: "flow", faces: ["writer"], when: "test", async run() { ran++; return { status: "done", recap: "Ran" } } })
})

const call = async (body: unknown, chat?: string) => (await (await A.default.hooks!.request("/agent_control", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", ...(chat ? { "x-50agents-chat": chat } : {}) } })).json()) as { ok: boolean; error?: string; did?: string; say?: string; need?: string }
const make = (name: string, more: Partial<Parameters<typeof S.createAgent>[0]> = {}) => {
  const a = S.createAgent({ kind: "test-control", name, face: "writer", job: "x", apps: [], wake: { type: "manual" }, config: {}, build: [], ...more })
  S.setStatus(a.id, "live")
  return a
}

test("pause, resume and run now, by name or id; already paused says so", async () => {
  const a = make("Test lead follow-up")
  assert.equal((await call({ agent: "test lead follow-up", action: "pause" })).did, "paused")
  assert.equal(S.getAgent(a.id)!.status, "paused")
  assert.equal((await call({ agent: a.id, action: "pause" })).did, "nothing")
  assert.equal((await call({ agent: a.id, action: "resume" })).did, "resumed")
  assert.equal(S.getAgent(a.id)!.status, "live")
  const before = ran
  assert.equal((await call({ agent: a.id, action: "run_now" })).did, "ran") // C3: it waits for the result
  for (let i = 0; i < 50 && ran === before; i++) await new Promise(r => setTimeout(r, 20))
  assert.equal(ran, before + 1)
})

test("delete only opens a Needs you card, in the chat from the header; only the person's Delete it deletes", async () => {
  const a = make("Test to delete")
  const r = await call({ agent: a.id, action: "delete", chat: "chief-from-the-model-0000" }, "chief-from-the-header-1")
  assert.equal(r.did, "asked"); assert.match(r.say ?? "", /Nothing is deleted yet/)
  assert.ok(S.getAgent(a.id), "nothing is deleted by the call")
  const n = needs.at(-1)!
  assert.equal(n.kind, "agent_delete"); assert.equal(n.chat, "chief-from-the-header-1", "the chat comes from the header, never the body")
  await A.default.onNeed!({ id: r.need!, kind: "agent_delete", choice: "decline", fields: {}, payload: n.payload })
  assert.ok(S.getAgent(a.id), "Keep it keeps it")
  await A.default.onNeed!({ id: r.need!, kind: "agent_delete", choice: "approve", fields: {}, payload: n.payload })
  assert.equal(S.getAgent(a.id), undefined, "Delete it deletes it")
})

test("only this workspace's own agents: unknown names, an app's crew member and an agent being built are refused", async () => {
  assert.match((await call({ agent: "agent-000000000000", action: "pause" })).error ?? "", /No agent called/)
  const crew = S.createAgent({ kind: "test-control", name: "Test crew", face: "writer", job: "x", apps: [], wake: { type: "manual" }, config: {}, build: [], app: "app-1" })
  assert.match((await call({ agent: crew.id, action: "delete" })).error ?? "", /No agent called/)
  const b = S.createAgent({ kind: "test-control", name: "Test building", face: "writer", job: "x", apps: [], wake: { type: "manual" }, config: {}, build: [] })
  assert.match((await call({ agent: b.id, action: "run_now" })).error ?? "", /still being built/)
  assert.match((await call({ agent: (make("Test x")).id, action: "explode" })).error ?? "", /action must be/)
})

test("its description is under 1,000 characters and says it acts only on what the person asked in this chat (P88)", () => {
  const t = A.default.tools!().find(x => x.name === "agent_control")!
  assert.ok(t.description.length < 1000, `${t.description.length}`)
  assert.match(t.description, /only when the person asked for it in this chat/)
})
