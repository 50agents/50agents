// Password sign-in (AUTH_MODE=password) on a throwaway database: the first Owner from the environment, sign-in, a wrong
// password, too many tries (per email and address, per address, spoofed headers), a one-time password that must be
// swapped before anything opens, Team adding, resetting (by rank) and removing, sessions ending, and the test login.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "password-test-"))
process.env.AUTH_MODE = "password"
process.env.OWNER_EMAIL = "owner@acme.com"
process.env.OWNER_PASSWORD = "a long first password"
process.env.TRUST_PROXY = "1" // each test request names its address in X-Forwarded-For
await (await import("@/test-stubs")).offline() // viaSocket answers nothing in tests (test-guard: no real network)
const P = await import("./password")
const { auth, gate } = await import("./auth")
const { team } = await import("./team")
const W = await import("./workspace")
const { Hono } = await import("hono")

const app = new Hono().route("/", auth).use("*", gate).route("/api/team", team).route("/api/password", P.passwordApi).get("/api/who", c => c.json(W.person()))
const form = (o: Record<string, string>) => ({ method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "x-forwarded-for": "10.0.0.1" }, body: new URLSearchParams(o).toString() })
const cookie = (r: Response) => /s=([^;]+)/.exec(r.headers.get("set-cookie") ?? "")?.[1] ?? ""
const json = (sid: string, body?: object) => ({ method: body ? "POST" : "GET", headers: { cookie: `s=${sid}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined })

test("a password is kept as a salted scrypt hash and checked in constant time", async () => {
  const h = P.hashPassword("correct horse battery")
  assert.match(h, /^scrypt\$[\w-]{22}\$[\w-]{86}$/)
  assert.notEqual(h, P.hashPassword("correct horse battery"), "a new salt each time")
  assert.ok(await P.checkPassword("correct horse battery", h))
  assert.ok(!await P.checkPassword("correct horse batterY", h))
  assert.ok(!await P.checkPassword("x", "not a hash"))
  assert.ok(P.weak("short"))
  assert.equal(P.weak("long enough now"), null)
})

test("the first Owner comes from OWNER_EMAIL and OWNER_PASSWORD, once", () => {
  P.seedOwner(); P.seedOwner()
  const n = (W.authDb.prepare("SELECT COUNT(*) AS n FROM password").get() as { n: number }).n
  assert.equal(n, 1)
  const row = P.byEmail("OWNER@acme.com")
  assert.ok(row)
  assert.equal((W.authDb.prepare("SELECT role FROM member WHERE person = ? AND workspace = ?").get(row!.id, W.LEGACY) as { role: string }).role, "Owner")
})

let ownerSid = ""
test("signing in lands in the first workspace; a wrong password says nothing about which part was wrong", async () => {
  assert.match(await (await app.request("/login")).text(), /action="\/auth\/password"/)
  const bad = await app.request("/auth/password", form({ email: "owner@acme.com", password: "wrong password!" }))
  assert.equal(bad.status, 401)
  assert.match(await bad.text(), /don&#39;t match/)
  const nobody = await app.request("/auth/password", form({ email: "nobody@acme.com", password: "wrong password!" }))
  assert.match(await nobody.text(), /don&#39;t match/, "the same words for an unknown email")
  const ok = await app.request("/auth/password", form({ email: "owner@acme.com", password: "a long first password" }))
  assert.equal(ok.status, 302)
  ownerSid = cookie(ok)
  assert.ok(ownerSid)
  const who = await (await app.request("/api/who", json(ownerSid))).json() as { email: string; role: string }
  assert.deepEqual([who.email, who.role], ["owner@acme.com", "Owner"])
  assert.equal((await app.request("/api/who")).status, 401, "no session: signed out")
  assert.equal((await app.request("/auth/callback?proxy_auth_token=x")).headers.get("location"), "/login", "36Blocks' callback is off")
})

const from = (ip: string, o: Record<string, string>) => ({ ...form(o), headers: { "content-type": "application/x-www-form-urlencoded", "x-forwarded-for": ip } })
test("ten wrong tries for one email from one address wait 15 minutes; the same email from elsewhere still signs in", async () => {
  for (let i = 0; i < 10; i++) await app.request("/auth/password", from("10.0.9.1", { email: "owner@acme.com", password: `guess number ${i}` }))
  const r = await P.signInWith("owner@acme.com", "a long first password", "10.0.9.1")
  assert.ok("error" in r && /Too many tries/.test(r.error), "that address waits, even with the right password")
  assert.ok("id" in await P.signInWith("owner@acme.com", "a long first password", "10.0.9.2"), "nobody can lock the Owner out from another address")
})

test("one address gets 30 wrong tries across emails, and a spoofed X-Forwarded-For can't pick a fresh one", async () => {
  for (let i = 0; i < 30; i++) await P.signInWith(`spray${i}@acme.com`, "wrong password!", "10.0.8.1")
  const r0 = await P.signInWith("owner@acme.com", "a long first password", "10.0.8.1")
  assert.ok("error" in r0 && /Too many tries/.test(r0.error), "that address waits")
  // behind a proxy, only the right-most hop (the one the proxy added) counts: a client's own first entry is ignored
  const r = await app.request("/auth/password", { ...form({ email: "owner@acme.com", password: "a long first password" }), headers: { "content-type": "application/x-www-form-urlencoded", "x-forwarded-for": "1.2.3.4, 10.0.8.1" } })
  assert.equal(r.status, 401)
  assert.match(await r.text(), /Too many tries/)
})

test("Team adds someone with a one-time password; they pick their own at first sign-in", async () => {
  const add = await app.request("/api/team/invite", json(ownerSid, { email: "sam@acme.com", role: "Member" }))
  assert.equal(add.status, 200)
  const { password } = await add.json() as { password: string }
  assert.ok(password.length >= 12)
  const twice = await app.request("/api/team/invite", json(ownerSid, { email: "sam@acme.com", role: "Member" }))
  assert.equal(twice.status, 400)
  const first = await app.request("/auth/password", { ...form({ email: "sam@acme.com", password }), headers: { "content-type": "application/x-www-form-urlencoded", "x-forwarded-for": "10.0.0.2" } })
  assert.equal(first.headers.get("location"), "/auth/password/change")
  const sid = cookie(first)
  // nothing else opens until they pick their own
  assert.equal((await app.request("/api/who", json(sid))).status, 403)
  assert.equal((await app.request("/", { headers: { cookie: `s=${sid}` } })).headers.get("location"), "/auth/password/change")
  const weak = await app.request("/auth/password/change", { method: "POST", headers: { cookie: `s=${sid}`, "content-type": "application/x-www-form-urlencoded" }, body: "password=short" })
  assert.equal(weak.status, 400)
  const set = await app.request("/auth/password/change", { method: "POST", headers: { cookie: `s=${sid}`, "content-type": "application/x-www-form-urlencoded" }, body: "password=" + encodeURIComponent("sam's own password") })
  assert.equal(set.status, 302)
  assert.ok("id" in await P.signInWith("sam@acme.com", "sam's own password", "10.0.0.3"))
  assert.equal((await app.request("/api/who", json(sid))).status, 200)
  // the change page is only for a one-time password: a session alone can't set a new one without the current one
  const again = await app.request("/auth/password/change", { method: "POST", headers: { cookie: `s=${sid}`, "content-type": "application/x-www-form-urlencoded" }, body: "password=" + encodeURIComponent("taken over by a thief") })
  assert.equal(again.headers.get("location"), "/")
  assert.ok("error" in await P.signInWith("sam@acme.com", "taken over by a thief", "10.0.0.3"))
  // a Member can't add people
  assert.equal((await app.request("/api/team/invite", json(sid, { email: "x@acme.com" }))).status, 403)
  // the person changes their own password, the current one first
  assert.equal((await app.request("/api/password", json(sid, { current: "wrong one entirely", next: "another long one" }))).status, 400)
  assert.equal((await app.request("/api/password", json(sid, { current: "sam's own password", next: "another long one" }))).status, 200)
})

test("a reset gives a new one-time password and signs them out; removal shuts them out at once", async () => {
  const list = await (await app.request("/api/team", json(ownerSid))).json() as { passwords: boolean; members: { id: string; email: string }[] }
  assert.equal(list.passwords, true)
  const sam = list.members.find(m => m.email === "sam@acme.com")!
  const reset = await app.request(`/api/team/${sam.id}/password`, json(ownerSid, {}))
  const { password } = await reset.json() as { password: string }
  assert.ok("error" in await P.signInWith("sam@acme.com", "another long one", "10.0.0.4"), "the old one stops working")
  assert.ok("id" in await P.signInWith("sam@acme.com", password, "10.0.0.4"))
  assert.equal((await app.request(`/api/team/${sam.id}/remove`, json(ownerSid, {}))).status, 200)
  const again = await app.request("/auth/password", { ...form({ email: "sam@acme.com", password }), headers: { "content-type": "application/x-www-form-urlencoded", "x-forwarded-for": "10.0.0.5" } })
  assert.equal(again.status, 401, "removed: the password is gone too")
  const back = await app.request("/api/team/invite", json(ownerSid, { email: "sam@acme.com", role: "Member" }))
  assert.equal(back.status, 200, "and they can be added again")
})

test("an Admin resets a Member's password, never another Admin's; changing your own ends your other sessions", async () => {
  const add = async (email: string, role: string, ip: string) => {
    const { password } = await (await app.request("/api/team/invite", json(ownerSid, { email, role }))).json() as { password: string }
    const sid = cookie(await app.request("/auth/password", from(ip, { email, password })))
    await app.request("/auth/password/change", { method: "POST", headers: { cookie: `s=${sid}`, "content-type": "application/x-www-form-urlencoded" }, body: "password=" + encodeURIComponent(`${email} own password`) })
    return sid
  }
  const ada = await add("ada@acme.com", "Admin", "10.0.7.1"), bo = await add("bo@acme.com", "Admin", "10.0.7.2"), cy = await add("cy@acme.com", "Member", "10.0.7.3")
  const ids = (await (await app.request("/api/team", json(ownerSid))).json() as { members: { id: string; email: string }[] }).members
  const id = (e: string) => ids.find(m => m.email === e)!.id
  assert.equal((await app.request(`/api/team/${id("bo@acme.com")}/password`, json(ada, {}))).status, 403)
  assert.equal((await app.request(`/api/team/${id("cy@acme.com")}/password`, json(ada, {}))).status, 200)
  assert.equal((await app.request(`/api/team/${id("bo@acme.com")}/password`, json(ownerSid, {}))).status, 200)
  // bo signed in twice (an old session), then changes the password from one: the other ends
  const other = cookie(await app.request("/auth/password", from("10.0.7.4", { email: "ada@acme.com", password: "ada@acme.com own password" })))
  assert.equal((await app.request("/api/password", json(ada, { current: "ada@acme.com own password", next: "ada's newer password" }))).status, 200)
  assert.equal((await app.request("/api/who", json(other))).status, 401, "the other session ended")
  assert.equal((await app.request("/api/who", json(ada))).status, 200, "this one stays")
  void bo; void cy
})

test("the test login is off on a self-hosted copy with sign-in", async () => {
  assert.equal((await app.request("/auth/test", { method: "POST", headers: { "x-50agents-smoke": "anything" } })).status, 401)
})
