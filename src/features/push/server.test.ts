import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { generateKeyPairSync } from "node:crypto"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "push-test-"))
const { db, migrate } = await import("@/server/db")
const { authDb, inWorkspace, legacy } = await import("@/server/workspace")
const push = await import("./server")
const { fcmForTest, sendToToken } = await import("./fcm")
migrate("push", push.default.migrations!)

const owner = { id: "p-owner", name: "Asha", email: "asha@example.com", role: "Owner" as const }
const member = { id: "p-member", name: "Ravi", email: "ravi@example.com", role: "Member" as const }
const as = <T,>(p: typeof owner | typeof member | undefined, fn: () => T) => inWorkspace(legacy(), p, fn)
const TOKEN_A = "fcm-token-owner-phone-000000000001", TOKEN_B = "fcm-token-member-phone-00000000002"
authDb.prepare("INSERT OR IGNORE INTO member (workspace, person, role, at) VALUES (?, ?, ?, ?)").run(legacy().id, owner.id, "Owner", "2026-11-01T00:00:00Z")
authDb.prepare("INSERT OR IGNORE INTO member (workspace, person, role, at) VALUES (?, ?, ?, ?)").run(legacy().id, member.id, "Member", "2026-11-01T00:00:00Z")

// a throwaway key pair: the JWT is signed for real, Google is a stub
const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 })
const account = { project_id: "test-proj", client_email: "svc@test.iam", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) as string, token_uri: "https://oauth.test/token" }
const calls: { url: string; body: string }[] = []
let answer: (url: string) => Response = () => new Response("{}", { status: 200 })
fcmForTest({ account, fetch: async (url, init) => { calls.push({ url: String(url), body: String(init?.body ?? "") }); return answer(String(url)) } })

test("a phone registers for its person, moves to whoever signs in on it, and is forgotten on DELETE", async () => {
  const post = (p: typeof owner | typeof member | undefined, body: unknown, method = "POST") => as(p, () => push.default.api!.request("/devices", { method, body: JSON.stringify(body), headers: { "content-type": "application/json" } }))
  assert.equal((await post(undefined, { token: TOKEN_A, platform: "ios" })).status, 401)
  assert.equal((await post(owner, { token: "short", platform: "ios" })).status, 400)
  assert.equal((await post(owner, { token: TOKEN_A, platform: "web" })).status, 400)
  assert.equal((await post(owner, { token: TOKEN_A, platform: "ios" })).status, 200)
  assert.equal((await post(owner, { token: TOKEN_A, platform: "ios" })).status, 200) // again: still one row
  assert.equal((await post(member, { token: TOKEN_B, platform: "android" })).status, 200)
  assert.deepEqual(as(owner, () => push.devicesForTest(owner.id)).map(d => d.token), [TOKEN_A])
  await post(member, { token: TOKEN_A, platform: "ios" }) // the owner's phone signs in as the member
  assert.deepEqual(as(owner, () => push.devicesForTest(member.id)).map(d => d.token).sort(), [TOKEN_A, TOKEN_B].sort())
  assert.equal((await post(member, { token: TOKEN_A }, "DELETE")).status, 200)
  assert.deepEqual(as(owner, () => push.devicesForTest(member.id)).map(d => d.token), [TOKEN_B])
  await post(owner, { token: TOKEN_A, platform: "ios" })
})

test("to a person goes to their phones; to no one goes to Owners and Admins only", () => {
  assert.deepEqual(as(owner, () => push.devicesForTest(member.id)).map(d => d.token), [TOKEN_B])
  assert.deepEqual(as(owner, () => push.devicesForTest(null)).map(d => d.token), [TOKEN_A])
  assert.deepEqual(as(owner, () => push.devicesForTest("p-nobody")), [])
})

test("a send signs in with the service account once, posts one FCM message with the path, and refuses a bad path", async () => {
  answer = url => new Response(url.includes("/token") ? JSON.stringify({ access_token: "at-1", expires_in: 3600 }) : "{}", { status: 200 })
  const r = await sendToToken(TOKEN_A, { title: "Send it?", body: "An email to Ravi", path: "/needs" })
  assert.deepEqual(r, { ok: true })
  assert.equal(calls.length, 2)
  assert.equal(calls[0].url, "https://oauth.test/token")
  assert.equal(calls[1].url, "https://fcm.googleapis.com/v1/projects/test-proj/messages:send")
  const m = JSON.parse(calls[1].body).message
  assert.deepEqual([m.token, m.notification.title, m.data.path, m.android.notification.channel_id], [TOKEN_A, "Send it?", "/needs", "default"])
  await sendToToken(TOKEN_A, { title: "Again", path: "/needs" })
  assert.equal(calls.length, 3) // the access token was kept
  assert.equal(as(owner, () => push.notify(owner.id, { title: "x", path: "https://evil.example" })), 0)
  assert.equal(as(owner, () => push.notify(owner.id, { title: "x", path: "//evil.example" })), 0)
  assert.equal(as(owner, () => push.notify(owner.id, { title: "", path: "/needs" })), 0)
})

test("a token FCM no longer knows is forgotten; another failure keeps it", async () => {
  answer = url => url.includes("/token") ? new Response(JSON.stringify({ access_token: "at-1", expires_in: 3600 })) : new Response(JSON.stringify({ error: { status: "NOT_FOUND", message: "gone", details: [{ errorCode: "UNREGISTERED" }] } }), { status: 404 })
  assert.equal(as(owner, () => push.notify(owner.id, { title: "Send it?", path: "/needs" })), 1)
  await new Promise(r => setTimeout(r, 20))
  assert.deepEqual(as(owner, () => push.devicesForTest(owner.id)), [])
  answer = () => new Response(JSON.stringify({ error: { status: "UNAVAILABLE", message: "try later" } }), { status: 503 })
  assert.equal(as(owner, () => push.notify(member.id, { title: "Send it?", path: "/needs" })), 1)
  await new Promise(r => setTimeout(r, 20))
  assert.deepEqual(as(owner, () => push.devicesForTest(member.id)).map(d => d.token), [TOKEN_B])
})

test("with no service account, a send says pushes are off and nothing is posted", async () => {
  fcmForTest({ account: null })
  const n = calls.length
  const r = await sendToToken(TOKEN_B, { title: "x", path: "/needs" })
  assert.equal(r.ok, false)
  assert.equal(calls.length, n)
  assert.ok(db.prepare("SELECT 1 FROM push_device WHERE token = ?").get(TOKEN_B))
})
