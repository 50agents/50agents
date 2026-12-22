// A4 (10 Dec): who may do what to an AI agent. Delete and the rules switches are the Owner's and Admins' (the platform's rule:
// Connections' Remove, Settings' Autonomy); Run now, Pause, Resume, Undo and the trace stay open to a Member.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "agents-roles-"))
await (await import("@/test-stubs")).offline()
let A: typeof import("../server"), S: typeof import("./store"), W: typeof import("@/server/workspace"), R: typeof import("@/server/runs")
const needs: { kind: string; choices?: unknown }[] = []

before(async () => {
  const { migrate } = await import("@/server/db")
  S = await import("./store"); W = await import("@/server/workspace"); R = await import("@/server/runs")
  migrate("agents", S.MIGRATIONS); migrate("runs", R.RUNS_MIGRATIONS)
  ;(await import("./deps")).depsForTest({ activity: { receipt: () => {} }, needs: { openNeed: (n: { kind: string }) => { needs.push(n); return "n1" }, openNeedsOf: () => [], closeNeed: () => true } as never, memory: { setInstructions: async () => {}, instructions: async () => "", afterRun: async () => {}, removeOwner: async () => {} } as never })
  A = await import("../server")
})
const ROLES = ["Owner", "Admin", "Member"] as const
const make = (name: string) => { const a = S.createAgent({ kind: "agent", name, face: "writer", job: "x", apps: [], wake: { type: "manual" }, config: {}, build: [] }); S.setStatus(a.id, "live"); return S.getAgent(a.id)! }
const as = <T,>(role: (typeof ROLES)[number], fn: () => T | Promise<T>) => W.inWorkspace(W.legacy(), { id: `p-${role}`, name: "P", email: "p@example.com", role }, async () => await fn())
const post = (path: string, body: unknown = {}) => A.default.api!.request(path, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } })

for (const role of ROLES) {
  const may = role !== "Member"
  test(`${role}: Delete ${may ? "deletes" : "is refused with plain words"}`, async () => {
    const a = make(`Del ${role}`)
    const r = await as(role, () => post(`/${a.id}/delete`))
    if (may) { assert.equal(r.status, 200); assert.equal(S.getAgent(a.id), undefined) }
    else { assert.equal(r.status, 403); assert.match(((await r.json()) as { error: string }).error, /Only an Owner or an Admin can delete an AI agent/); assert.ok(S.getAgent(a.id)) }
  })
  test(`${role}: the rules switches ${may ? "change" : "are refused"}`, async () => {
    const a = make(`Rules ${role}`)
    const r = await as(role, () => post(`/${a.id}/rules`, { sends: true }))
    assert.equal(r.status, may ? 200 : 403)
    if (!may) assert.match(((await r.json()) as { error: string }).error, /Only an Owner or an Admin/)
  })
  test(`${role}: Captain's Delete it card ${may ? "deletes" : "says no in the chat"}`, async () => {
    const a = make(`Card ${role}`)
    const tap = as(role, () => A.default.onNeed!({ kind: "agent_delete", choice: "approve", fields: {}, payload: { agent: a.id }, id: "n1" } as never))
    if (may) { await tap; assert.equal(S.getAgent(a.id), undefined) }
    else {
      // a throw makes Needs you reopen the card, so an Owner or Admin can still tap it (A4 review)
      await assert.rejects(tap, /Only an Owner or an Admin can delete/)
      assert.ok(S.getAgent(a.id)); assert.ok(S.messagesOf(a.id).some(m => /Only an Owner or an Admin can delete/.test(m.text)))
    }
  })
  test(`${role}: Run now, Pause, Resume and the trace stay open`, async () => {
    const a = make(`Open ${role}`)
    assert.equal((await as(role, () => post(`/${a.id}/pause`, { paused: true }))).status, 200)
    assert.equal((await as(role, () => post(`/${a.id}/pause`, { paused: false }))).status, 200)
    assert.equal((await as(role, () => post(`/${a.id}/undo`, { n: 99 }))).status, 409) // nothing to undo, not a role refusal
    assert.equal((await as(role, () => post(`/${a.id}/run`))).status, 200)
    await new Promise(r => setTimeout(r, 50))
    // the trace is open to every member on purpose: a Member reads the runs, items and chat that hold the same data
    const run = S.startRun(a.id, "now")
    const t = await as(role, async () => A.default.api!.request(`/runs/${run}/trace`))
    assert.equal(t.status, 200)
    assert.ok(Array.isArray(((await t.json()) as { steps: unknown[] }).steps))
  })
}

// A4 review: what an AI agent asks before is the Owner's and Admins' setting everywhere it can change, not only on Setup
const hook = (tool: string, body: unknown, chat?: string) => Promise.resolve(A.default.hooks!.request(`/${tool}`, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", ...(chat ? { "x-50agents-chat": chat } : {}) } })).then(r => r.json() as Promise<{ error?: string; version?: number }>)
const chats: Record<string, string> = { "chief-owner": "p-Owner", "chief-admin": "p-Admin", "chief-member": "p-Member" }
test("Captain's change_agent ask_before follows the role of the person whose chat asked; no chat or an unknown one is refused", async () => {
  for (const [p, role] of [["p-Owner", "Owner"], ["p-Admin", "Admin"], ["p-Member", "Member"]])
    W.authDb.prepare("INSERT OR REPLACE INTO member (workspace, person, role, at) VALUES (?, ?, ?, ?)").run(W.legacy().id, p, role, new Date().toISOString())
  ;(await import("./deps")).chiefChatForTest({ chatPerson: id => chats[id] ?? null })
  const a = make("Ask before via Captain")
  for (const chat of ["chief-member", "chief-nobody", undefined]) {
    const r = await hook("change_agent", { agent: a.id, ask_before: "none" }, chat)
    assert.match(String(r.error), /Only an Owner or an Admin can change what an AI agent asks before/, String(chat))
  }
  assert.equal(S.versionsOf(a.id).length, 0, "nothing changed")
  for (const chat of ["chief-admin", "chief-owner"]) {
    const r = await hook("change_agent", { agent: a.id, ask_before: chat === "chief-admin" ? "sends" : "none" }, chat)
    assert.equal(r.error, undefined, chat); assert.ok(r.version)
  }
  ;(await import("./deps")).chiefChatForTest()
})
test("Undo of a change to what it asks before is the Owner's and Admins'; any other Undo stays open", async () => {
  const a = make("Undo rules"); await S.firstVersion(a, "you")
  await S.change(a.id, { config: { ...S.getAgent(a.id)!.config, askBefore: ["sends"] } }, "you", "Asks before sends")
  const rules = S.versionsOf(a.id)[0].n
  const no = await as("Member", () => post(`/${a.id}/undo`, { n: rules }))
  assert.equal(no.status, 403); assert.match(((await no.json()) as { error: string }).error, /Only an Owner or an Admin can undo a change to what an AI agent asks before/)
  assert.deepEqual(S.getAgent(a.id)!.config.askBefore, ["sends"])
  assert.equal((await as("Admin", () => post(`/${a.id}/undo`, { n: rules }))).status, 200)
  const b = make("Undo name"); await S.firstVersion(b, "you")
  await S.change(b.id, { name: "Undo name 2" }, "you", "Renamed")
  assert.equal((await as("Member", () => post(`/${b.id}/undo`, { n: S.versionsOf(b.id)[0].n }))).status, 200)
})
