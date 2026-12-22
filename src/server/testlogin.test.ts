import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "testlogin-"))
process.env.WORKSPACE_ID = "ws-test-testlogin-never-real"
process.env.OPERATOR_EMAILS = "asha@acme.test"
const W = await import("./workspace")
const { auth } = await import("./auth")
const { SMOKE_KEY } = await import("./env")

const owner = (w: { id: string }, id: string, email: string) => {
  W.authDb.prepare("INSERT OR IGNORE INTO person (id, name, email, created_at) VALUES (?, ?, ?, ?)").run(id, id, email, new Date().toISOString())
  W.authDb.prepare("INSERT OR REPLACE INTO member (workspace, person, role, at) VALUES (?, ?, 'Owner', ?)").run(w.id, id, new Date().toISOString())
}
const login = (q = "", key = SMOKE_KEY) => auth.request(`/auth/test${q}`, { method: "POST", headers: { "x-50agents-smoke": key } })

test("the test login enters an operator's own workspace as Admin, and no one else's", { skip: !SMOKE_KEY && "no viaSocket secret here" }, async () => {
  const mine = W.createWorkspace("801", "new space", false, "asha"); owner(mine, "asha", "Asha@acme.test")
  const theirs = W.createWorkspace("802", "Customer Co", false, "cust"); owner(theirs, "cust", "cust@other.test")

  const list = await (await login("?list=1")).json() as { workspaces: { id: string }[] }
  assert.deepEqual(list.workspaces.map(w => w.id), [W.LEGACY, mine.id])

  const ok = await login(`?ws=${mine.id}`)
  assert.equal(ok.status, 200)
  assert.equal((W.authDb.prepare("SELECT role FROM member WHERE workspace = ? AND person = 'smoke'").get(mine.id) as { role: string }).role, "Admin")
  assert.match(ok.headers.get("set-cookie") ?? "", /s=/)

  assert.equal((await login(`?ws=${theirs.id}`)).status, 403, "a customer's workspace")
  assert.equal(W.authDb.prepare("SELECT 1 FROM member WHERE workspace = ? AND person = 'smoke'").get(theirs.id), undefined)
  assert.equal((await login("?ws=w-999")).status, 403, "no such workspace")
  assert.equal((await login(`?ws=${mine.id}`, "wrong")).status, 401, "the key is still required")
  assert.equal((await login()).status, 200, "no ws: the first workspace, as before")

  W.closeWorkspace(mine.id)
  assert.equal((await login(`?ws=${mine.id}`)).status, 403, "a deleted workspace")
})
