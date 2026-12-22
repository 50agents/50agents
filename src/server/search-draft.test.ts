// Spec search-draft (18 Nov): a search page's ask survives sign-in into Captain's box (never sent), and the app stays out
// of search engines. 36Blocks is mocked: login.details answers a person already in one of our workspaces.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import type { LoginUser } from "viasocket-apps"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "search-draft-"))
process.env.WORKSPACE_ID = "ws-test-search-draft-never-real"
process.env.AUTH_LOCAL = "1"; process.env.AUTH_MODE = "36blocks"; process.env.BLOCK_REF ||= "test-block-ref" // sign-in on, as on the hosted app
// fake keys only so a client exists to mock; nothing here reaches viaSocket (an .env never overrides these)
process.env.VIASOCKET_ORG_ID ||= "test-org"; process.env.VIASOCKET_PROJECT_ID ||= "test-project"; process.env.VIASOCKET_EMBED_SECRET ||= "test-secret"
const W = await import("./workspace")
const { auth, gate, cleanDraft, landingPath, DRAFT_MAX } = await import("./auth")
const { viasocket } = await import("./viasocket")

W.createWorkspace("9101", "Draft Co", false, "p-draft")
const person: LoginUser = { id: 4242, name: "Asha", email: "asha@draft.test", companies: [{ id: 9101, name: "Draft Co", roleId: 1, roleName: "Owner" }], currentCompany: { id: 9101, role: { id: 1, name: "Owner", isDefault: false } } } as LoginUser
;(viasocket().login as { details: (t: string) => Promise<LoginUser> }).details = async t => { if (t !== "tok-ok") throw Object.assign(new Error("no"), { status: 401 }); return person }

const cookiesOf = (r: Response) => Object.fromEntries((r.headers.getSetCookie?.() ?? []).map(c => c.split(";")[0].split("=")).map(([k, ...v]) => [k, v.join("=")]))
const jar = (c: Record<string, string>) => Object.entries(c).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join("; ")
const draftOf = (location: string | null) => new URL(location ?? "", "http://x").searchParams.get("draft")

test("a draft is kept through a (mocked) sign-in and lands in Captain's box, never sent", async () => {
  const ask = "Send me a summary of new Shopify orders every morning"
  const login = await auth.request(`/login?draft=${encodeURIComponent(ask)}&send=1&utm_source=google&utm_campaign=seo-shopify&utm_content=orders`)
  assert.equal(login.status, 200, "the sign-in page")
  const kept = cookiesOf(login)
  assert.ok(kept.draft, "the draft cookie"); assert.ok(kept.src, "UTMs kept as before")
  const back = await auth.request("/auth/callback", { method: "POST", headers: { cookie: jar(kept), "content-type": "application/x-www-form-urlencoded" }, body: "proxy_auth_token=tok-ok" })
  assert.equal(back.status, 302)
  const to = back.headers.get("location")!
  assert.ok(to.startsWith("/chief/new?"), to)
  assert.equal(draftOf(to), ask)
  assert.doesNotMatch(to, /send=/, "no send=1 from /login, even when the link asked for it")
  const after = cookiesOf(back)
  assert.equal(after.draft, "", "the draft is used once")
  assert.ok(after.s, "signed in")

  // a later sign-in with no draft lands on Home
  const again = await auth.request("/auth/callback", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "proxy_auth_token=tok-ok" })
  assert.equal(again.headers.get("location"), "/")

  // already signed in: /login?draft= goes straight to Captain, with no sign-in page and no send
  const signedIn = await auth.request(`/login?draft=${encodeURIComponent("hello")}&send=1`, { headers: { cookie: `s=${after.s}` } })
  assert.equal(signedIn.status, 302)
  assert.equal(signedIn.headers.get("location"), "/chief/new?draft=hello&from=search")
  // and without a draft, /login is the sign-in page as before
  assert.equal((await auth.request("/login", { headers: { cookie: `s=${after.s}` } })).status, 200)
})

test("a draft is cut to 500 characters and stripped of control characters", () => {
  assert.equal(cleanDraft("a".repeat(2000)).length, DRAFT_MAX)
  assert.equal([...cleanDraft("😀".repeat(600))].length, DRAFT_MAX, "counted in characters, never a broken emoji")
  assert.equal(cleanDraft("one\u0000two\u0007\u001b[31m\u007f\u0085three\r\nfour\tfive"), "onetwo[31mthree\nfour\tfive")
  assert.equal(cleanDraft(undefined), "")
  assert.equal(cleanDraft("   \u0001  "), "")
})

test("a draft is plain text: never HTML in the sign-in page, URL-encoded in the landing", async () => {
  const evil = `<script>alert(1)</script><img src=x onerror="alert(2)">`
  const r = await auth.request(`/login?draft=${encodeURIComponent(evil)}`)
  const html = await r.text()
  assert.ok(!html.includes("<script>alert(1)") && !html.includes("onerror="), "the draft is not in the page")
  const to = landingPath(cleanDraft(evil))
  assert.doesNotMatch(to, /[<>"' ]/, "nothing raw in the address")
  assert.equal(draftOf(to), evil, "the same words come back as text")
  // a long draft through the cookie comes back capped
  const long = await auth.request(`/login?draft=${"b".repeat(3000)}`)
  const back = await auth.request("/auth/callback", { method: "POST", headers: { cookie: jar(cookiesOf(long)), "content-type": "application/x-www-form-urlencoded" }, body: "proxy_auth_token=tok-ok" })
  assert.equal(draftOf(back.headers.get("location"))!.length, DRAFT_MAX)
})

test("robots.txt is plain text, allows /login and disallows the rest; it is open behind the gate", async () => {
  const r = await auth.request("/robots.txt")
  assert.equal(r.status, 200)
  assert.match(r.headers.get("content-type") ?? "", /^text\/plain/)
  assert.equal(await r.text(), "User-agent: *\nAllow: /login\nDisallow: /\n")
  let passed = false
  const res = await gate({ req: { path: "/robots.txt" } } as never, async () => { passed = true })
  assert.ok(passed && res === undefined, "the gate lets it through signed out")
})

test("every app page says noindex, the sign-in page does not", async () => {
  const shell = fs.readFileSync(path.join(import.meta.dirname, "../../index.html"), "utf8")
  assert.match(shell, /<meta name="robots" content="noindex"/)
  const login = await (await auth.request("/login")).text()
  assert.doesNotMatch(login, /noindex/)
})
