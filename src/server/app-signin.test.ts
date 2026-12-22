// The phone app's sign-in: /login?app=1 in the phone's browser, back to the app with a one-time code, swapped at
// POST /auth/app for the session, sent as Authorization: Bearer. The website's sign-in must stay as it was.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Hono } from "hono"
import type { LoginUser } from "viasocket-apps"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "app-signin-"))
process.env.WORKSPACE_ID = "ws-test-app-signin-never-real"
process.env.AUTH_LOCAL = "1"; process.env.AUTH_MODE = "36blocks"; process.env.BLOCK_REF ||= "test-block-ref"
process.env.VIASOCKET_ORG_ID ||= "test-org"; process.env.VIASOCKET_PROJECT_ID ||= "test-project"; process.env.VIASOCKET_EMBED_SECRET ||= "test-secret"
await (await import("@/test-stubs")).offline() // viaSocket answers nothing in tests (test-guard: no real network)
const W = await import("./workspace")
const { auth, gate, me, APP_RETURN } = await import("./auth")
const { viasocket } = await import("./viasocket")

W.createWorkspace("9301", "Phone Co", false, "p-phone")
const person = { id: 5353, name: "Asha", email: "asha@phone.test", companies: [{ id: 9301, name: "Phone Co", roleId: 1, roleName: "Owner" }], currentCompany: { id: 9301, role: { id: 1, name: "Owner", isDefault: false } } } as LoginUser
;(viasocket().login as { details: (t: string) => Promise<LoginUser> }).details = async () => person

const cookiesOf = (r: Response) => Object.fromEntries((r.headers.getSetCookie?.() ?? []).map(c => c.split(";")[0].split("=")).map(([k, ...v]) => [k, v.join("=")]))
const server = new Hono().route("/", auth).use("*", gate).route("/api/me", me)
const swap = (code: string) => server.request("/auth/app", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) })

test("the website's sign-in is unchanged: cookie set, lands on Home", async () => {
  const cb = await server.request("/auth/callback?proxy_auth_token=tok")
  assert.equal(cb.headers.get("location"), "/")
  assert.ok(cookiesOf(cb).s, "session cookie set")
  const r = await server.request("/api/me", { headers: { cookie: `s=${cookiesOf(cb).s}` } })
  assert.equal(r.status, 200)
})

test("the app's sign-in page sends 36Blocks back to /auth/callback/app; the website's does not", async () => {
  assert.match(await (await server.request("/login?app=1")).text(), /redirect_path:"\/auth\/callback\/app"/)
  const web = await (await server.request("/login")).text()
  assert.match(web, /redirect_path:"\/auth\/callback"/)
  assert.doesNotMatch(web, /callback\/app/)
})

test("a callback on the app address goes back to the app even with no cookie at all", async () => {
  const cb = await server.request("/auth/callback/app?proxy_auth_token=tok")
  assert.ok((cb.headers.get("location") ?? "").startsWith(`${APP_RETURN}?code=`), cb.headers.get("location") ?? "")
  assert.equal(cookiesOf(cb).s ?? "", "", "the browser keeps no session")
})

test("a plain /login clears an app mark left by an abandoned app sign-in", async () => {
  const r = await server.request("/login", { headers: { cookie: "app=1" } })
  assert.equal(cookiesOf(r).app ?? "", "")
})

test("app sign-in: back to the app with a code that works once, then Bearer is signed in", async () => {
  const login = await server.request("/login?app=1")
  assert.equal(cookiesOf(login).app, "1")
  const cb = await server.request("/auth/callback?proxy_auth_token=tok", { headers: { cookie: "app=1" } })
  const to = cb.headers.get("location") ?? ""
  assert.ok(to.startsWith(`${APP_RETURN}?code=`), to)
  assert.equal(cookiesOf(cb).s ?? "", "", "the browser keeps no session")
  const code = new URL(to.replace(/^fiftyagents:/, "https:")).searchParams.get("code")!
  // 36Blocks can call back twice: the second callback must go back to the app too, never to the website
  const twice = await server.request("/auth/callback?proxy_auth_token=tok", { headers: { cookie: "app=1" } })
  assert.ok((twice.headers.get("location") ?? "").startsWith(`${APP_RETURN}?code=`), "second callback also returns to the app")

  const first = await swap(code)
  assert.equal(first.status, 200)
  const { token, workspace } = await first.json() as { token: string; workspace: boolean }
  assert.ok(token && workspace)
  assert.equal(cookiesOf(first).s, token, "cookie too, for the app's web views")
  assert.equal((await swap(code)).status, 401, "used once")
  assert.equal((await swap("made-up")).status, 401)

  const meR = await server.request("/api/me", { headers: { authorization: `Bearer ${token}` } })
  assert.equal(meR.status, 200)
  assert.equal((await meR.json() as { person: { email: string } }).person.email, "asha@phone.test")
  assert.equal((await server.request("/api/me", { headers: { authorization: "Bearer not-a-real-session-id-000000" } })).status, 401)

  await server.request("/auth/logout", { headers: { authorization: `Bearer ${token}` } })
  assert.equal((await server.request("/api/me", { headers: { authorization: `Bearer ${token}` } })).status, 401, "sign-out ends it")
})
