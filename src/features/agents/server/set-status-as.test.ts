// D359 step 5: setStatusInRequest switches another agent through the tap's own path, only inside a signed-in person's request,
// and answers an undo that puts back exactly what was there.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "agents-status-as-"))
let A: typeof import("../server"), S: typeof import("./store"), K: typeof import("./kinds"), W: typeof import("@/server/workspace")
const seen: string[] = []
const opened: { detail?: string }[] = []

before(async () => {
  const { migrate } = await import("@/server/db")
  S = await import("./store"); K = await import("./kinds"); W = await import("@/server/workspace")
  migrate("agents", S.MIGRATIONS)
  ;(await import("./deps")).depsForTest({ activity: { receipt: () => {} }, needs: { openNeed: (n: { detail?: string }) => { opened.push(n); return `need-${opened.length}` }, openNeedsOf: () => [], closeNeed: () => true } as never, memory: { setInstructions: async () => {}, instructions: async () => "", afterRun: async () => {}, removeOwner: async () => {} } as never })
  A = await import("../server")
  K.registerKind({ kind: "test-status-as", word: "automation", face: "flow", faces: ["writer"], when: "test", async run() { return { status: "done", recap: "Ran" } }, async onStatus(a, st) { seen.push(`${a.name}:${st}`); if (a.name === "Refuses") throw new Error("viaSocket said no") } })
})
const make = (name: string) => S.createAgent({ kind: "test-status-as", name, face: "writer", job: "x", apps: [], wake: { type: "manual" }, config: {}, build: [] })
const asPerson = <T,>(id: string, fn: () => Promise<T>) => W.inWorkspace(W.legacy(), { id, name: "P", email: "p@example.com", role: "Owner" }, fn)

test("refused with no person in the request; nothing changes", async () => {
  const a = make("Sibling"); S.setStatus(a.id, "paused")
  await assert.rejects(A.setStatusInRequest(a.id, "live"), /own tap/)
  assert.equal(S.getAgent(a.id)!.status, "paused")
})

test("already that status: null and no onStatus (Opus review, 28 Nov: a live part must not be counted as changed)", async () => {
  const a = make("AlreadyLive"); S.setStatus(a.id, "live")
  assert.equal(await asPerson("p1", () => A.setStatusInRequest(a.id, "live")), null)
  assert.ok(!seen.includes("AlreadyLive:live"))
})

test("switches through onStatus; the undo restores status and build steps; a refusal puts it back", async () => {
  const a = make("Sibling2"); S.setStatus(a.id, "paused"); S.setBuild(a.id, [{ key: "first", label: "Live once you make it live", state: "todo" }] as never)
  const undo = await asPerson("p1", () => A.setStatusInRequest(a.id, "live"))
  assert.equal(S.getAgent(a.id)!.status, "live")
  assert.ok(seen.includes("Sibling2:live"))
  await asPerson("p1", () => undo!())
  assert.equal(S.getAgent(a.id)!.status, "paused")
  assert.equal((S.getAgent(a.id)!.build as { state: string }[])[0].state, "todo")
  const r = make("Refuses"); S.setStatus(r.id, "paused")
  await assert.rejects(asPerson("p1", () => A.setStatusInRequest(r.id, "live")), /said no/)
  assert.equal(S.getAgent(r.id)!.status, "paused")
})

test("6b: a kind's deleteNote is added to Captain's delete card; a throw adds nothing", async () => {
  K.registerKind({ kind: "test-note", word: "automation", face: "flow", faces: ["writer"], when: "test", async run() { return { status: "done", recap: "Ran" } }, deleteNote: a => (a.name === "Throws" ? (() => { throw new Error("x") })() : `Works with "Other": deleting this does the same to it.`) })
  const mk = (name: string) => S.createAgent({ kind: "test-note", name, face: "writer", job: "x", apps: [], wake: { type: "manual" }, config: {}, build: [] })
  const a = mk("Noted"), t = mk("Throws")
  S.setStatus(a.id, "live"); S.setStatus(t.id, "live")
  const call = async (agent: string) => (await (await A.default.hooks!.request("/agent_control", { method: "POST", body: JSON.stringify({ agent, action: "delete" }), headers: { "content-type": "application/json" } })).json()) as { need?: string }
  await call("Noted"); await call("Throws")
  const details = opened.map(n => n.detail)
  assert.ok(details.some(d => /Works with "Other"/.test(d ?? "")))
  assert.ok(details.some(d => d && !/Works with/.test(d) && /cannot be undone\.$/.test(d)))
})
