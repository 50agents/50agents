import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import type { Role } from "./workspace"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "account-test-"))
process.env.WORKSPACE_ID = "ws-test-account-never-real" // a viaSocket user nobody uses: these tests must never reach a real one
const W = await import("./workspace")
const { db, migrate } = await import("./db")
const { account, exportOf } = await import("./account")
migrate("demo", ["CREATE TABLE demo_link (id INTEGER PRIMARY KEY, name TEXT, auth_id TEXT, script_id TEXT)"])

const as = (id: string, role: Role) => ({ id, name: id, email: `${id}@acme.test`, role })
const post = (w: ReturnType<typeof W.legacy>, p: ReturnType<typeof as>, url: string, body: unknown) =>
  W.inWorkspace(w, p, () => account.request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }))

test("only a person's first workspace gets the starting credits", () => {
  const a = W.createWorkspace("701", "Acme", false, "priya")
  const b = W.createWorkspace("702", "Acme Two", false, "priya")
  const c = W.createWorkspace("703", "Bolt", false, "ravi")
  assert.deepEqual([a, b, c].map(w => W.inWorkspace(w, undefined, () => W.startCredits())), [true, false, true])
})

test("an export is readable data with app keys left out, plus files", () => {
  const w = W.createWorkspace("710", "Export Co", false, "neha")
  W.inWorkspace(w, undefined, () => db.prepare("INSERT INTO demo_link (name, auth_id, script_id) VALUES ('Gmail', 'secret-auth', 'secret-script')").run())
  const files = path.join(process.env.DATA_DIR!, w.dir, "files"); fs.mkdirSync(files, { recursive: true })
  fs.writeFileSync(path.join(files, "f-1"), "hello"); fs.writeFileSync(path.join(files, "f-1.json"), JSON.stringify({ name: "note.txt" }))
  const out = exportOf(w), byName = Object.fromEntries(out.map(e => [e.name, e.data.toString()]))
  const rows = JSON.parse(byName["data/demo_link.json"]) as Record<string, unknown>[]
  assert.deepEqual(rows, [{ id: 1, name: "Gmail" }])
  assert.ok(!Object.values(byName).some(v => v.includes("secret-")), "no key anywhere")
  assert.equal(byName["files/f-1-note.txt"], "hello")
  assert.ok(byName["README.txt"])
})

test("an export leaves out each person's chats with Captain", () => {
  const w = W.createWorkspace("711", "Chats Co", false, "neha")
  W.inWorkspace(w, undefined, () => {
    db.exec("CREATE TABLE IF NOT EXISTS chief_message (thread_id TEXT, role TEXT, text TEXT); CREATE TABLE IF NOT EXISTS chief_said (thread_id TEXT, text TEXT)")
    db.prepare("INSERT INTO chief_message VALUES ('t1', 'assistant', 'your inbox says private-reply')").run()
    db.prepare("INSERT INTO chief_said VALUES ('t1', 'private-ask')").run()
  })
  const names = exportOf(w).map(e => e.name), all = exportOf(w).map(e => e.data.toString()).join("\n")
  assert.ok(!names.includes("data/chief_message.json") && !names.includes("data/chief_said.json"))
  assert.ok(!all.includes("private-"), "no chat text anywhere in the export")
})

test("delete and leave refuse the wrong person and a mistyped name, before touching anything", async () => {
  const w = W.createWorkspace("720", "Keep Me", false, "priya")
  assert.equal((await post(w, as("m", "Admin"), "/delete", { name: "Keep Me" })).status, 403)
  assert.equal((await post(W.legacy(), as("o", "Owner"), "/delete", { name: "not its name" })).status, 400, "the first workspace too needs its name typed")
  assert.equal((await post(w, as("o", "Owner"), "/delete", { name: "Keep" })).status, 400)
  assert.ok(W.getWorkspace(w.id), "still there")
  assert.equal((await post(w, as("o", "Owner"), "/leave", {})).status, 401, "no session: nothing happens")
  const exp = await W.inWorkspace(w, as("m", "Member"), () => account.request("/export"))
  assert.equal(exp.status, 403)
})

test("a closed workspace is gone at once and removed for good after 30 days", () => {
  const w = W.createWorkspace("730", "Short Lived", false, "sam")
  W.inWorkspace(w, undefined, () => db.prepare("SELECT 1").get())
  W.authDb.prepare("INSERT INTO member (workspace, person, role, at) VALUES (?, 'sam', 'Owner', ?)").run(w.id, new Date().toISOString())
  W.authDb.prepare("INSERT INTO session (id, person, workspace, token, checked_at, expires_at) VALUES ('s-sam', 'sam', ?, 't', ?, '2099-01-01')").run(w.id, new Date().toISOString())
  W.closeWorkspace(w.id)
  assert.equal(W.getWorkspace(w.id), null)
  assert.equal(W.workspaceOfCompany("730"), null)
  assert.ok(!W.allWorkspaces().some(x => x.id === w.id), "no timer runs it")
  assert.equal(W.authDb.prepare("SELECT 1 FROM session WHERE id = 's-sam'").get(), undefined)
  assert.ok(fs.existsSync(path.join(process.env.DATA_DIR!, w.dir)), "kept during the hold")
  assert.deepEqual(W.purgeClosed(Date.now() + 29 * 86_400_000), [])
  assert.deepEqual(W.purgeClosed(Date.now() + 31 * 86_400_000), [w.id])
  assert.ok(!fs.existsSync(path.join(process.env.DATA_DIR!, w.dir)))
  assert.throws(() => W.closeWorkspace(W.LEGACY))
})

test("the first workspace, once sealed, is never claimed again; operators are named by email", () => {
  W.authDb.prepare("UPDATE workspace SET company_id = NULL WHERE id = ?").run(W.LEGACY)
  W.sealLegacy()
  assert.notEqual(W.createWorkspace("740", "Grab", true, "x").id, W.LEGACY)
  process.env.OPERATOR_EMAILS = "asha@acme.test"
  const w = W.createWorkspace("741", "Elsewhere", false, "asha")
  assert.equal(W.inWorkspace(w, { id: "asha", name: "Asha", email: "asha@acme.test", role: "Member" }, () => W.operator()), true)
  assert.equal(W.inWorkspace(w, as("o", "Owner"), () => W.operator()), false)
  assert.equal(W.inWorkspace(W.legacy(), { id: "smoke", name: "s", email: "asha@acme.test", role: "Owner" }, () => W.operator()), false)
})
