// The operator's clear and the first workspace's wipe, on seeded workspaces in a throwaway DATA_DIR. viaSocket,
// Agents and Memory are stand-ins (Reach): these tests never reach a real account.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import type { Flow } from "viasocket-apps"
import type { Role } from "./workspace"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "clear-test-"))
process.env.WORKSPACE_ID = "ws-test-clear-never-real"
process.env.OPERATOR_EMAILS = "op@acme.test"
const W = await import("./workspace")
const { db, kv, migrate } = await import("./db")
const A = await import("./account")
const settings = (await import("@/features/settings/server")).default
const L = await import("@/features/settings/server/ledger")
migrate("settings", settings.migrations!)

// Every other table, by hand, with the columns the clear touches.
const simple = A.CLEARED.filter(t => !t.startsWith("settings_") && t !== "chief_thread")
migrate("seed", [
  ...simple.map(t => `CREATE TABLE IF NOT EXISTS "${t}" (id INTEGER PRIMARY KEY, x TEXT)`),
  "CREATE TABLE chief_thread (thread_id TEXT PRIMARY KEY, person TEXT, at TEXT)",
  "CREATE TABLE chief_hidden (thread_id TEXT PRIMARY KEY, at TEXT NOT NULL)",
  "CREATE TABLE connections_link (id INTEGER PRIMARY KEY, auth_id TEXT, script_id TEXT, access TEXT)",
])

type Calls = { deleted: string[]; flowsDeleted: string[]; revoked: string[]; notesDeleted: string[]; archived: string[]; spacesRemoved: string[] }
function stand(o: { agents?: string[]; notes?: string[]; owners?: string[]; flows?: Partial<Flow>[]; conns?: string[]; memoryDown?: boolean; connsDown?: boolean } = {}) {
  const calls: Calls = { deleted: [], flowsDeleted: [], revoked: [], notesDeleted: [], archived: [], spacesRemoved: [] }
  let agents = [...(o.agents ?? [])], notes = [...(o.notes ?? [])], owners = [...(o.owners ?? [])]
  const reach: import("./account").Reach = {
    agents: async () => ({ allAgents: () => agents.map(id => ({ id })), deleteAgent: async id => { calls.deleted.push(id); agents = agents.filter(a => a !== id); return true } }),
    memory: async () => ({
      workspaceSpace: async () => { if (o.memoryDown) throw new Error("memory down"); return "me-space" },
      owners: async () => owners.map(owner => ({ owner })),
      ownerSpace: (owner: string) => `ws/${owner}`,
      removeOwner: async (owner: string) => { calls.spacesRemoved.push(owner); owners = owners.filter(x => x !== owner) },
      mem: (async (method: string, p: string, b?: { path: string; archive?: boolean }) => {
        if (method === "GET" && p.startsWith("/index")) return { notes: (new URLSearchParams(p.split("?")[1]).get("space") === "me-space" ? notes : []).map(path => ({ path, status: "active" })) }
        if (method === "GET" && p.startsWith("/open")) return { note: { path: new URLSearchParams(p.split("?")[1]).get("path"), body: "whole text" } }
        if (method === "DELETE" && b) { if (b.archive) calls.archived.push(b.path); else { calls.notesDeleted.push(b.path); notes = notes.filter(n => n !== b.path) } return {} }
        throw new Error(`unexpected ${method} ${p}`)
      }) as never,
    }),
    vs: () => ({
      listFlows: async () => (o.flows ?? []) as Flow[],
      setFlowStatus: (async (id: string, s: number) => { if (s === 0) calls.flowsDeleted.push(id); return {} }) as never,
      listConnections: async () => { if (o.connsDown) throw new Error("down"); return (o.conns ?? []).map(id => ({ id })) },
      revokeConnection: (async (id: string) => { calls.revoked.push(id); return {} }) as never,
    }),
  }
  return { reach, calls }
}
const count = (t: string) => (db.prepare(`SELECT COUNT(*) AS n FROM "${t}"`).get() as { n: number }).n

function seed(w: ReturnType<typeof W.legacy>) {
  W.authDb.prepare("INSERT OR IGNORE INTO member (workspace, person, role, at) VALUES (?, 'priya', 'Owner', ?)").run(w.id, new Date().toISOString())
  return W.inWorkspace(w, undefined, () => {
    for (const t of simple) db.prepare(`INSERT INTO "${t}" (x) VALUES ('made')`).run()
    db.prepare("INSERT INTO chief_thread (thread_id, person, at) VALUES ('chief-1', 'priya', 'now')").run()
    db.prepare("INSERT INTO connections_link (auth_id, script_id, access) VALUES ('auth-gmail', 'flow-gmail', '[\"agent-1\"]'), ('auth-slack', 'flow-slack', NULL)").run()
    db.prepare("INSERT INTO settings_autonomy (owner, kind, alone, at, by) VALUES ('agent-1', 'read', 1, 'now', 'you')").run()
    kv.set("settings:limits", { day: 5 }); kv.set("settings:workspace", { name: "Acme", tz: "Asia/Kolkata" }); kv.set("settings:care", { off: true })
    kv.set("apps:duty:a:b", 1); kv.set("care:seen", 3); kv.set("memory:cleaned", 1)
    L.charge({ by: { name: "Chief", kind: "chief" }, what: "Chat", action: "change" })
    const files = path.join(process.env.DATA_DIR!, w.dir, "files"); fs.mkdirSync(files, { recursive: true })
    fs.writeFileSync(path.join(files, "f-1"), "hello"); fs.writeFileSync(path.join(files, "f-1.json"), "{}")
    return { balance: L.balance(), ledger: count("settings_ledger") }
  })
}

test("every table a feature or the server makes is either cleared or kept", () => {
  const made = new Set<string>()
  const walk = (dir: string) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) walk(full)
    else if (/\.tsx?$/.test(e.name) && !e.name.includes(".test.")) for (const m of fs.readFileSync(full, "utf8").matchAll(/CREATE TABLE (?:IF NOT EXISTS )?"?(\w+)/g)) made.add(m[1])
  } }
  walk(path.join(import.meta.dirname, "..", "features")); walk(import.meta.dirname)
  const auth = ["workspace", "person", "member", "session", "go_click", "password"] // auth.db, not a workspace's
  const gone = ["connections_app"] // dropped by Connections' migration 2
  const all = [...A.CLEARED, ...A.KEPT] as string[]
  const missing = [...made].filter(t => !all.includes(t) && !auth.includes(t) && !gone.includes(t))
  assert.deepEqual(missing, [], "decide for each new table whether a clear deletes it (CLEARED) or keeps it (KEPT), in src/server/account.ts")
})

test("a clear deletes everything listed, keeps connections, credits, plan and members, and backs up first", async () => {
  const w = W.createWorkspace("901", "New space", false, "priya")
  const before = seed(w)
  const { reach, calls } = stand({
    agents: ["agent-1", "auto-2"], notes: ["facts/hours", "docs/menu"], owners: ["agent-gone"],
    flows: [
      { id: "flow-gmail", title: "svc-g", serviceId: "svc-g", authId: "auth-gmail", status: "active" }, // a connection's, by our row
      { id: "flow-bound", title: "svc-s", serviceId: "svc-s", authId: "auth-slack", status: "active" }, // a connection's, by viaSocket
      { id: "flow-left", title: "Inbox agent", serviceId: "svc-g", authId: "auth-gmail", status: "paused" }, // left over
      { id: "flow-old", title: "x", serviceId: "y", authId: "z", status: "deleted" },
    ],
    conns: ["auth-gmail", "auth-slack"],
  })
  const done = await A.clearWorkspace(W.getWorkspace(w.id)!, reach)
  assert.deepEqual(calls.deleted, ["agent-1", "auto-2"], "every agent through Agents' delete")
  assert.deepEqual(calls.notesDeleted.sort(), ["docs/menu", "facts/hours"], "the workspace's memory, for good")
  assert.deepEqual(calls.archived, [])
  assert.deepEqual(calls.spacesRemoved, ["agent-gone"], "an owner space left over goes too")
  assert.deepEqual(calls.flowsDeleted, ["flow-left"], "only the leftover flow; the connections keep theirs")
  assert.deepEqual(calls.revoked, [], "no connection is revoked")
  W.inWorkspace(w, undefined, () => {
    for (const t of A.CLEARED) assert.equal(count(t), 0, `${t} is empty`)
    assert.equal(count("connections_link"), 2)
    assert.equal((db.prepare("SELECT COUNT(*) AS n FROM connections_link WHERE access IS NULL").get() as { n: number }).n, 2, "kept connections serve the whole workspace")
    assert.equal(L.balance(), before.balance, "credits kept")
    assert.equal(count("settings_ledger"), before.ledger, "ledger kept")
    assert.deepEqual(kv.get("settings:limits", null), { day: 5 }, "caps kept")
    assert.deepEqual(kv.get("settings:workspace", null), { name: "Acme", tz: "Asia/Kolkata" })
    for (const k of ["settings:care", "apps:duty:a:b", "care:seen", "memory:cleaned"]) assert.equal(kv.get(k, null), null, `${k} gone`)
    assert.equal(count("chief_hidden"), 1, "the old chat stays hidden for good")
  })
  assert.ok(W.authDb.prepare("SELECT 1 FROM member WHERE workspace = ? AND person = 'priya'").get(w.id), "members kept")
  assert.equal(W.getWorkspace(w.id)?.name, "New space", "same workspace, same name")
  assert.ok(!fs.existsSync(path.join(process.env.DATA_DIR!, w.dir, "files")), "files gone")
  assert.equal(done.files, 1)
  assert.equal(done.agents, 2); assert.equal(done.flows, 1); assert.equal(done.notes, 2); assert.equal(done.kept.connections, 2)
  assert.deepEqual(done.unknown.filter(t => !t.startsWith("seed")), [])
  const zipFile = path.join(process.env.DATA_DIR!, done.backup)
  const z = fs.readFileSync(zipFile).toString("latin1")
  for (const name of ["app.db", "memory.json", "data/agents_agent.json", "files/f-1-"]) assert.ok(z.includes(name), `backup has ${name}`)
  assert.ok(z.includes("whole text"), "memory backed up in full")
  assert.equal(A.pruneBackups(Date.now() + 6 * 86_400_000), 0)
  assert.equal(A.pruneBackups(Date.now() + 8 * 86_400_000), 1, "kept 7 days")
})

test("nothing is deleted when memory cannot be read for the backup, or when viaSocket's connections cannot be listed no flow is", async () => {
  const w = W.createWorkspace("902", "Careful", false, "sam")
  seed(w)
  const down = stand({ agents: ["agent-9"], memoryDown: true, flows: [{ id: "f", title: "t", serviceId: "s", authId: "a", status: "active" }] })
  await assert.rejects(A.clearWorkspace(W.getWorkspace(w.id)!, down.reach), (e: unknown) => e instanceof A.ClearRefused && e.status === 502)
  assert.deepEqual(down.calls.deleted, [])
  W.inWorkspace(w, undefined, () => assert.equal(count("agents_agent"), 1, "untouched"))
  const blind = stand({ connsDown: true, flows: [{ id: "f", title: "t", serviceId: "s", authId: "a", status: "active" }] })
  const done = await A.clearWorkspace(W.getWorkspace(w.id)!, blind.reach)
  assert.deepEqual(blind.calls.flowsDeleted, [], "a flow that may be a connection's is never guessed at")
  assert.ok(done.failed >= 1, "and the answer says something failed")
})

test("the route refuses anyone not in OPERATOR_EMAILS, a wrong name, the first workspace, and an unknown one", async () => {
  const w = W.createWorkspace("903", "Keep Me", false, "ravi")
  seed(w)
  const as = (id: string, email: string, role: Role) => ({ id, name: id, email, role })
  const post = (p: ReturnType<typeof as>, body: unknown, at = w) =>
    W.inWorkspace(at, p, () => settings.api!.request("/admin/clear", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }))
  const op = as("op", "op@acme.test", "Member")
  assert.equal((await post(as("o", "owner@acme.test", "Owner"), { workspace: w.id, confirm: "Keep Me" })).status, 403, "an Owner is not an operator")
  assert.equal((await post(as("o", "owner@acme.test", "Owner"), { workspace: W.LEGACY, confirm: "viaSocket" }, W.legacy())).status, 403, "nor the first workspace's Owner")
  assert.equal((await post(as("smoke", "op@acme.test", "Owner"), { workspace: w.id, confirm: "Keep Me" })).status, 403, "nor the test login")
  assert.equal((await post(op, { workspace: w.id, confirm: "keep" })).status, 400)
  assert.equal((await post(op, { workspace: w.id })).status, 400)
  assert.equal((await post(op, { workspace: W.LEGACY, confirm: W.legacy().name })).status, 400)
  assert.equal((await post(op, { workspace: "w-nope", confirm: "x" })).status, 404)
  W.inWorkspace(w, undefined, () => assert.equal(count("agents_agent"), 1, "nothing touched"))
})

test("the first workspace is still wiped the old way: memory archived, every flow deleted, connections revoked, sealed", async () => {
  await assert.rejects(W.inWorkspace(W.getWorkspace("w-903")!, undefined, () => A.wipeFirst(stand().reach)))
  seed(W.legacy())
  const { reach, calls } = stand({ agents: ["agent-1"], notes: ["facts/hours"], flows: [{ id: "flow-gmail", title: "s", serviceId: "s", authId: "auth-gmail", status: "active" }], conns: ["auth-gmail"] })
  const done = await W.inWorkspace(W.legacy(), undefined, () => A.wipeFirst(reach))
  assert.deepEqual(calls.archived, ["facts/hours"]); assert.deepEqual(calls.notesDeleted, [])
  assert.deepEqual(calls.flowsDeleted, ["flow-gmail"]); assert.deepEqual(calls.revoked, ["auth-gmail"])
  assert.deepEqual(done, { agents: 1, notes: 1, flows: 1, connections: 1, failed: 0 })
  W.inWorkspace(W.legacy(), undefined, () => assert.equal(count("connections_link"), 0, "a fresh database"))
  assert.equal(W.authDb.prepare("SELECT 1 FROM member WHERE workspace = ? AND person = 'priya'").get(W.LEGACY), undefined, "nobody is in it")
})
