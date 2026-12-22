import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "ws-test-"))
const W = await import("./workspace")
const { db, kv, migrate } = await import("./db")
const { hookHeader } = await import("./tools")
const { workspaceId } = await import("./viasocket")
const { roleOf } = await import("./auth")

migrate("demo", ["CREATE TABLE demo_thing (id INTEGER PRIMARY KEY, name TEXT NOT NULL)"])
const a = W.createWorkspace("101", "Acme", false)
const b = W.createWorkspace("202", "Bolt", false)

test("each workspace has its own database, migrated, with nothing shared", () => {
  W.inWorkspace(a, undefined, () => { db.prepare("INSERT INTO demo_thing (name) VALUES (?)").run("acme's"); kv.set("k", "a") })
  W.inWorkspace(b, undefined, () => {
    assert.equal((db.prepare("SELECT COUNT(*) AS n FROM demo_thing").get() as { n: number }).n, 0)
    assert.equal(kv.get("k", "none"), "none")
  })
  W.inWorkspace(a, undefined, () => assert.equal(kv.get("k", "none"), "a"))
  assert.ok(fs.existsSync(path.join(process.env.DATA_DIR!, "ws", "w-101", "app.db")))
})

test("outside a request the legacy workspace is used, at DATA_DIR/app.db", () => {
  assert.equal(W.ws().id, W.LEGACY)
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM demo_thing").get() as { n: number }).n, 0)
  assert.ok(fs.existsSync(path.join(process.env.DATA_DIR!, "app.db")))
})

test("each workspace has its own viaSocket user and tool header", () => {
  const ids = [W.legacy(), a, b].map(w => W.inWorkspace(w, undefined, () => [workspaceId(), hookHeader()]))
  assert.equal(new Set(ids.map(i => i[0])).size, 3)
  assert.equal(new Set(ids.map(i => i[1])).size, 3)
  assert.equal(ids[1][0], "ws-c101")
})

test("context carries through timers", async () => {
  const seen = await W.inWorkspace(b, undefined, () => new Promise<string>(ok => setTimeout(() => ok(W.ws().id), 5)))
  assert.equal(seen, b.id)
})

test("eachWorkspace visits every workspace and survives one failing", async () => {
  const seen: string[] = []
  await W.eachWorkspace(w => { seen.push(W.ws().id); if (w.id === a.id) throw new Error("boom") }, "test")
  assert.deepEqual(seen.sort(), [W.LEGACY, a.id, b.id].sort())
})

test("the legacy workspace is claimed once, keeping its viaSocket user", () => {
  const vs = W.legacy().vsUser
  const c = W.createWorkspace("303", "Asha's", true)
  assert.equal(c.id, W.LEGACY)
  assert.equal(c.vsUser, vs)
  assert.equal(W.createWorkspace("404", "Other", true).id, "w-404")
})

test("36Blocks role names map to ours", () => {
  assert.equal(roleOf("Owner"), "Owner")
  assert.equal(roleOf("Super admin"), "Owner")
  assert.equal(roleOf("Admin"), "Admin")
  assert.equal(roleOf("Member"), "Member")
  assert.equal(roleOf(null), "Member")
})

test("a tool call lands only in the workspace its header signs; a forged id is refused", async () => {
  const { workspaceOfHook } = await import("./tools")
  const hA = W.inWorkspace(a, undefined, () => hookHeader())
  assert.equal(workspaceOfHook(hA)?.id, a.id)
  assert.equal(workspaceOfHook(hookHeader(W.LEGACY))?.id, W.LEGACY)
  const sig = hA.slice(hA.lastIndexOf(".") + 1)
  assert.equal(workspaceOfHook(`${b.id}.${sig}`), null, "a's signature on b's id")
  assert.equal(workspaceOfHook(`${b.id}.${hookHeader(W.LEGACY)}`), null, "legacy's secret on b's id")
  assert.equal(workspaceOfHook(`${W.LEGACY}.${sig}`), null)
  assert.equal(workspaceOfHook(""), null)
  assert.equal(workspaceOfHook("w-999.whatever"), null)
})

test("a file belongs to its workspace; its link never opens another's", async () => {
  const F = await import("./files")
  const f = W.inWorkspace(a, undefined, () => F.saveFile("a.txt", "text/plain", Buffer.from("acme")))
  const u = new URL(W.inWorkspace(a, undefined, () => F.fileUrl(f.id)))
  assert.equal((await F.serveFile.request(`/${f.id}${u.search}`)).status, 200)
  const asB = u.search.replace(`w=${a.id}`, `w=${b.id}`)
  assert.equal((await F.serveFile.request(`/${f.id}${asB}`)).status, 404)
  assert.equal(W.inWorkspace(b, undefined, () => F.fileMeta(f.id)), null)
  assert.equal(W.inWorkspace(b, undefined, () => F.attachmentsFor([f.id]).length), 0)
})

test("work a request schedules for later (a held task) runs in that request's workspace", async () => {
  await W.inWorkspace(b, undefined, () => new Promise<void>(ok => setTimeout(() => { db.prepare("INSERT INTO demo_thing (name) VALUES ('held')").run(); ok() }, 5)))
  const count = (w: typeof a) => W.inWorkspace(w, undefined, () => (db.prepare("SELECT COUNT(*) AS n FROM demo_thing WHERE name = 'held'").get() as { n: number }).n)
  assert.equal(count(b), 1); assert.equal(count(a), 0); assert.equal(count(W.legacy()), 0)
})

test("credits are spent per workspace", async () => {
  const set = (await import("@/features/settings/server")).default
  const L = await import("@/features/settings/server/ledger")
  migrate("settings", set.migrations!)
  const bal = (w: typeof a) => W.inWorkspace(w, undefined, () => L.balance())
  const start = bal(a)
  assert.equal(bal(b), start)
  W.inWorkspace(a, undefined, () => L.charge({ by: { name: "Chief", kind: "chief" }, action: "change", what: "test" } as never))
  assert.equal(bal(b), start, "spending in a never touches b"); assert.ok(W.inWorkspace(a, undefined, () => L.balance()) < start)
})

test("memory spaces are per workspace", async () => {
  const M = await import("@/features/memory/server/store")
  const sa = W.inWorkspace(a, undefined, () => M.ownerSpace("agent-x")), sb = W.inWorkspace(b, undefined, () => M.ownerSpace("agent-x"))
  assert.notEqual(sa, sb)
  assert.ok(sa.startsWith("ws-c101/")); assert.ok(sb.startsWith("ws-c202/"))
})

test("the backup zips every file, databases copied whole", async () => {
  const { snapshot, zip } = await import("./backup")
  const entries = snapshot()
  const names = entries.map(e => e.name)
  assert.ok(names.includes("auth.db") && names.includes("app.db") && names.includes("ws/w-101/app.db"))
  assert.ok(!names.some(n => /-(wal|shm)$/.test(n)))
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "unzip-")), "b.zip")
  fs.writeFileSync(out, zip(entries))
  const { execFileSync } = await import("node:child_process")
  const listed = execFileSync("unzip", ["-l", out], { encoding: "utf8" })
  assert.match(listed, /ws\/w-101\/app\.db/)
  execFileSync("unzip", ["-tq", out])
  const { DatabaseSync } = await import("node:sqlite")
  const dir = path.dirname(out); execFileSync("unzip", ["-q", out, "ws/w-101/app.db", "-d", dir])
  const h = new DatabaseSync(path.join(dir, "ws/w-101/app.db"))
  assert.equal((h.prepare("SELECT name FROM demo_thing").get() as { name: string }).name, "acme's")
})
