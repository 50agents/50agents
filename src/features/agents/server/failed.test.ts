// P6: every failed run reaches the person once, with its reason and one fix. On a throwaway database, with stand-ins.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import { randomUUID } from "node:crypto"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "agents-failed-"))
// no real viaSocket here: Connections' status check fails and keeps the rows this test writes
process.env.VIASOCKET_ORG_ID = "test-org"; process.env.VIASOCKET_PROJECT_ID = "test-project"; process.env.VIASOCKET_EMBED_SECRET ??= randomUUID() // a throwaway value: no key is ever written in source
await (await import("@/test-stubs")).offline() // viaSocket answers nothing in tests (test-guard: no real network)
let A: typeof import("../server"), S: typeof import("./store"), K: typeof import("./kinds"), E: typeof import("./engine"), D: typeof import("./deps")
type Item = { id: string; kind: string; title: string; detail?: string; choices: { id: string; label: string; connect?: string }[]; payload: unknown; open: boolean }
const items: Item[] = []
const needs = {
  openNeed: (n: Omit<Item, "id" | "open">) => { const id = `need-${items.length + 1}`; items.push({ ...n, id, open: true }); return id },
  openNeedsOf: () => items.filter(i => i.open).map(i => ({ id: i.id, kind: i.kind, payload: i.payload })),
  closeNeed: (id: string) => { const i = items.find(x => x.id === id); if (i) i.open = false; return true },
}
let say = "Needs gmail: I wrote the note but could not send it to the team"
const wait = async (ok: () => boolean) => { for (let i = 0; i < 100 && !ok(); i++) await new Promise(r => setTimeout(r, 20)) }
const memory = { setInstructions: async () => {}, instructions: async () => "", afterRun: async () => {}, removeOwner: async () => {} }

before(async () => {
  const { migrate } = await import("@/server/db")
  S = await import("./store"); K = await import("./kinds"); E = await import("./engine"); D = await import("./deps")
  migrate("agents", S.MIGRATIONS)
  const C = (await import("@/features/connections/server")).default as { migrations?: string[] }
  if (C.migrations) migrate("connections", C.migrations)
  D.depsForTest({ activity: { receipt: () => {} }, needs: needs as never, care: false, memory: memory as never })
  A = await import("../server")
  K.registerKind({ kind: "test-fail", word: "AI agent", face: "ai", faces: ["writer"], when: "test", async run() { return say ? { status: "failed", recap: say } : { status: "done", recap: "Sent" } } })
})

test("without Care: one item per agent with the reason and Connect; the tap adds the app and runs it; a good run closes it", async () => {
  const a = S.createAgent({ kind: "test-fail", name: "Staff note", face: "writer", job: "x", apps: [], wake: { type: "manual" }, config: {}, build: [] })
  S.setStatus(a.id, "live")
  await E.runAgent(S.getAgent(a.id)!, "now"); await wait(() => items.length > 0)
  assert.equal(items.length, 1)
  assert.equal(items[0].detail, "I wrote the note but could not send it to the team")
  assert.deepEqual(items[0].choices, [{ id: "connect", label: "Connect Gmail", connect: "gmail" }])
  // RunSeen carries the same for Care
  assert.deepEqual(A.runsOfAgent(a.id)[0].fix, { kind: "connect", app: "gmail", add: true })
  assert.equal(A.runsOfAgent(a.id)[0].reason, "I wrote the note but could not send it to the team")
  // a second failure: still one item
  await E.runAgent(S.getAgent(a.id)!, "now"); await new Promise(r => setTimeout(r, 50))
  assert.equal(items.filter(i => i.open).length, 1)
  // the tap: gmail added (a version), it runs again, works, and the item closes
  say = ""
  await A.default.onNeed!({ id: items[0].id, kind: "failed_run", choice: "connect", fields: {}, payload: items[0].payload })
  await wait(() => !items[0].open)
  assert.deepEqual(S.getAgent(a.id)!.apps, ["gmail"])
  assert.equal(items[0].open, false)
})

test("with Care in the copy, Agents opens nothing (Care tells the person)", async () => {
  D.depsForTest({ activity: { receipt: () => {} }, needs: needs as never, care: true, memory: memory as never })
  say = "Stopped before it finished"
  const before = items.length
  const a = S.createAgent({ kind: "test-fail", name: "Quiet", face: "writer", job: "x", apps: [], wake: { type: "manual" }, config: {}, build: [] })
  S.setStatus(a.id, "live")
  await E.runAgent(S.getAgent(a.id)!, "now"); await new Promise(r => setTimeout(r, 50))
  assert.equal(items.length, before)
  assert.deepEqual(A.runsOfAgent(a.id)[0].fix, { kind: "retry" })
})

test("draft_agent sends back a plan that sends but names no app", async () => {
  const hook = (body: unknown) => A.default.hooks!.request("/draft_agent", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } })
  const r = await (await hook({ name: "Weekly staff note", job: "Writes a weekly note for my staff", steps: ["Write the note", "Email it to the team"], apps: [], instructions: "Write it and email it to the team.", asks_first: [], new_anyway: true })).json() as { error?: string; draft?: string }
  assert.match(r.error ?? "", /names no app/); assert.equal(r.draft, undefined)
  const ok = await (await hook({ said_kind: "none", name: "Weekly staff note", job: "Writes a weekly note for my staff", steps: ["Write the note"], apps: [], instructions: "Write a short note for the owner to read.", asks_first: [], new_anyway: true })).json() as { draft?: string }
  assert.match(ok.draft ?? "", /^draft-/)
})

test("a build waiting on an app nobody connected asks once, Connect <app>; a delete closes it", async () => {
  D.depsForTest({ activity: { receipt: () => {} }, needs: needs as never, care: true, memory: memory as never })
  const before = items.length
  const a = S.createAgent({ kind: "test-fail", name: "Mail note", face: "writer", job: "x", apps: ["gmail"], wake: { type: "manual" }, config: {}, build: [
    { key: "name", label: "Name and job", state: "done" }, { key: "apps", label: "Apps: gmail", state: "todo" }, { key: "first", label: "First run", state: "todo" }] })
  await E.continueBuild(a.id); await wait(() => items.length > before)
  assert.equal(S.getAgent(a.id)!.build.find(s => s.key === "apps")?.state, "needs", JSON.stringify(S.getAgent(a.id)!.build))
  const mine = () => items.filter(i => i.open && i.kind === "build_connect" && (i.payload as { agent: string }).agent === a.id)
  assert.equal(mine().length, 1)
  assert.deepEqual(mine()[0].choices, [{ id: "connect", label: "Connect Gmail", connect: "gmail" }])
  A.buildAgain(a.id); await new Promise(r => setTimeout(r, 50))
  assert.equal(mine().length, 1) // asked again: still one
  await E.removeAgent(S.getAgent(a.id)!)
  assert.equal(mine().length, 0)
})

test("an app connected for other agents only: one Give access item; the tap grants it and the build goes on", async () => {
  const { db } = await import("@/server/db")
  db.prepare("INSERT INTO connections_link (auth_id, slug, service_id, app, script_id, status, connected_at, access) VALUES ('test-slack', 'slack', 'svc', 'Slack', 'scr', 'ok', ?, ?)").run(new Date().toISOString(), JSON.stringify(["agent-other0000000"]))
  const a = S.createAgent({ kind: "test-fail", name: "Slack note", face: "writer", job: "x", apps: ["slack"], wake: { type: "manual" }, config: {}, build: [
    { key: "name", label: "Name and job", state: "done" }, { key: "apps", label: "Apps: slack", state: "todo" }, { key: "first", label: "First run", state: "todo" }] })
  const mine = () => items.filter(i => i.open && i.kind === "build_connect" && (i.payload as { agent: string }).agent === a.id)
  const C = await import("@/features/connections/server")
  assert.equal(C.accessFor("slack", a.id), "limited")
  await E.continueBuild(a.id); await wait(() => mine().length > 0)
  assert.equal(S.getAgent(a.id)!.build.find(s => s.key === "apps")?.state, "needs", JSON.stringify(S.getAgent(a.id)!.build))
  assert.equal(mine().length, 1)
  assert.equal(mine()[0].title, "Give Slack note access to Slack")
  assert.deepEqual(mine()[0].choices.map(c => c.id), ["give"])
  say = ""
  // apps-1j review: only the connection's own person, an Owner or an Admin may give it; a Member's tap grants nothing
  const { inWorkspace, legacy } = await import("@/server/workspace")
  const member = { id: "p-member", name: "Ravi", email: "ravi@example.com", role: "Member" as const }, owner = { id: "p-owner", name: "Asha", email: "asha@example.com", role: "Owner" as const }
  await inWorkspace(legacy(), member, () => A.default.onNeed!({ id: mine()[0].id, kind: "build_connect", choice: "give", fields: {}, payload: mine()[0].payload }))
  await wait(() => S.getAgent(a.id)!.build.find(s => s.key === "apps")?.state === "needs")
  assert.equal(C.accessFor("slack", a.id), "limited", "a Member's tap gave nothing")
  await wait(() => mine().length > 0)
  await inWorkspace(legacy(), owner, () => A.default.onNeed!({ id: mine()[0].id, kind: "build_connect", choice: "give", fields: {}, payload: mine()[0].payload }))
  await wait(() => S.getAgent(a.id)!.build.find(s => s.key === "apps")?.state === "done")
  assert.equal(S.getAgent(a.id)!.build.find(s => s.key === "apps")?.state, "done") // it may use Slack now
  await wait(() => mine().length === 0)
  assert.equal(mine().length, 0) // the build moved on: the item closed
})

test("apps-1k: a Member's Give access on Asha's connection says why, does not build again, and one card goes to Asha", async () => {
  const { db } = await import("@/server/db")
  const receipts: { agent: string; what: string; ok?: boolean }[] = []
  D.depsForTest({ activity: { receipt: (r: { agent: string; what: string; ok?: boolean }) => void receipts.push(r) } as never, needs: needs as never, care: true, memory: memory as never })
  // Asha is still a person here (the card only goes to someone who has not left, apps-1k review)
  ;(await import("@/server/workspace")).authDb.prepare("INSERT OR REPLACE INTO person (id, name, email, created_at) VALUES ('p-asha', 'Asha', 'asha@example.com', ?)").run(new Date().toISOString())
  db.prepare("INSERT INTO connections_link (auth_id, slug, service_id, app, script_id, status, connected_at, access, connected_by) VALUES ('test-notion-1k', 'notion', 'svc', 'Notion', 'scr', 'ok', ?, ?, 'p-asha')").run(new Date().toISOString(), JSON.stringify(["agent-other0000000"])) // viasocket-check: not called
  const a = S.createAgent({ kind: "test-fail", name: "Notion note", face: "writer", job: "x", apps: ["notion"], wake: { type: "manual" }, config: {}, build: [
    { key: "name", label: "Name and job", state: "done" }, { key: "apps", label: "Apps: notion", state: "todo" }, { key: "first", label: "First run", state: "todo" }] })
  const mine = () => items.filter(i => i.open && i.kind === "build_connect" && (i.payload as { agent: string }).agent === a.id) as (Item & { for?: string })[]
  await E.continueBuild(a.id); await wait(() => mine().length > 0)
  const first = mine()[0]
  const { inWorkspace, legacy } = await import("@/server/workspace")
  const member = { id: "p-member", name: "Ravi", email: "ravi@example.com", role: "Member" as const }
  first.open = false // Needs you closes the tapped card before onNeed
  const builds = () => S.getAgent(a.id)!.build.find(s => s.key === "apps")?.state
  await inWorkspace(legacy(), member, () => A.default.onNeed!({ id: first.id, kind: "build_connect", choice: "give", fields: {}, payload: first.payload }))
  await new Promise(r => setTimeout(r, 100))
  const C = await import("@/features/connections/server")
  assert.equal(C.accessFor("notion", a.id), "limited", "nothing given")
  assert.equal(builds(), "needs", "no build again")
  assert.equal(mine().length, 1, "one card, not the same card back")
  assert.equal(mine()[0].for, "p-asha", "addressed to the connection's own person")
  assert.match(mine()[0].detail!, /Ravi asked for it, but only you, an Owner or an Admin can give it/)
  assert.deepEqual(receipts.filter(r => r.ok === false).map(r => r.what), ["Only Asha, an Owner or an Admin can give Notion note access to Notion. Asked Asha on Needs you."])
  // Asha's tap on her card gives it, and the build goes on
  const asha = { id: "p-asha", name: "Asha", email: "asha@example.com", role: "Member" as const }
  mine()[0].open = false
  await inWorkspace(legacy(), asha, () => A.default.onNeed!({ id: "x", kind: "build_connect", choice: "give", fields: {}, payload: { agent: a.id, app: "notion" } }))
  assert.equal(C.accessFor("notion", a.id), "works")
})
