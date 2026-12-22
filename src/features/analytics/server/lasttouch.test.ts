// Last touch on signed_up: the UTMs of the /login visit itself, apart from the first touch on the person.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "lasttouch-"))
process.env.WORKSPACE_ID = "ws-test-lasttouch-never-real"
process.env.AUTH_LOCAL = "1"; process.env.AUTH_MODE = "36blocks"; process.env.BLOCK_REF ||= "test-block-ref"
const { authDb } = await import("@/server/workspace")
const { auth, lastTouchOf, saveLastTouch } = await import("@/server/auth")
const { lastOf } = await import("../server")
const { cleanEvent } = await import("../props")

const person = (id: string, source: string | null) => authDb.prepare("INSERT INTO person (id, name, email, created_at, source) VALUES (?, ?, ?, ?, ?)").run(id, id, `${id}@x.test`, new Date().toISOString(), source)
const cookies = (r: Response) => r.headers.getSetCookie().join("\n")
const lt = (r: Response) => { const m = /(?:^|\n)lt=([^;]*)/.exec(cookies(r)); return m ? JSON.parse(Buffer.from(m[1], "base64url").toString()) : null }

test("/login keeps the UTMs of this visit in the lt cookie; a visit without any keeps none", async () => {
  const withUtm = await auth.request("/login?utm_source=google&utm_medium=cpc&utm_campaign=c1&utm_content=slug__hero&utm_term=ignored")
  assert.deepEqual(lt(withUtm), { utm_source: "google", utm_medium: "cpc", utm_campaign: "c1", utm_content: "slug__hero" })
  const without = await auth.request("/login")
  assert.equal(lt(without), null)
  assert.equal(lastTouchOf(() => undefined), null)
})

test("signed_up carries last_utm_* when /login had UTMs, none when it did not, and the first touch is untouched", () => {
  const first = JSON.stringify({ utm_source: "newsletter", utm_content: "first-page", at: "2026-11-01T00:00:00.000Z" })
  person("p1", first)
  saveLastTouch("p1", { utm_source: "google", utm_medium: "cpc", utm_content: "last-page" }, true)
  const { last, draft } = lastOf("p1")
  assert.deepEqual(last, { last_utm_source: "google", last_utm_medium: "cpc", last_utm_content: "last-page" })
  assert.equal(draft, true)
  assert.equal((authDb.prepare("SELECT source FROM person WHERE id = 'p1'").get() as { source: string }).source, first, "first touch unchanged")
  assert.deepEqual(cleanEvent("signed_up", { ...last, draft_present: draft, email: "a@b.co" }), { ...last, draft_present: true })

  person("p2", null)
  saveLastTouch("p2", null, false)
  const none = lastOf("p2")
  assert.deepEqual(none.last, {})
  assert.deepEqual(cleanEvent("signed_up", { ...none.last, draft_present: none.draft }), { draft_present: false }, "no last_* keys at all")
})

test("first touch strip/hero, then /login with its own UTMs: signed_up carries them, even if the callback comes twice", async () => {
  const first = { utm_campaign: "strip", utm_content: "hero", at: "2026-11-01T00:00:00.000Z" }
  const src = Buffer.from(JSON.stringify(first)).toString("base64url")
  const r = await auth.request("/login?draft=chase+invoices&utm_source=50agents.com&utm_medium=website&utm_campaign=seo-use-case&utm_content=chase-unpaid-invoices__hero", { headers: { cookie: `src=${src}` } })
  const kept = lt(r)
  assert.equal(kept.utm_content, "chase-unpaid-invoices__hero", "the visit's own UTMs are kept although a first-touch cookie exists")
  assert.ok(!/(?:^|\n)src=/.test(cookies(r)), "the existing first-touch cookie is not replaced")

  person("p3", JSON.stringify(first))
  saveLastTouch("p3", kept, true) // first callback
  saveLastTouch("p3", null, true) // second callback: lt cookie gone, draft still there (no workspace named yet)
  const { last, draft } = lastOf("p3")
  assert.deepEqual(last, { last_utm_source: "50agents.com", last_utm_medium: "website", last_utm_campaign: "seo-use-case", last_utm_content: "chase-unpaid-invoices__hero" })
  assert.equal(draft, true)
  assert.equal((authDb.prepare("SELECT source FROM person WHERE id = 'p3'").get() as { source: string }).source, JSON.stringify(first), "first touch stays strip/hero")
  saveLastTouch("p3", { utm_source: "later" }, false) // a newer visit with UTMs replaces them
  assert.deepEqual(lastOf("p3").last, { last_utm_source: "later" })
})
