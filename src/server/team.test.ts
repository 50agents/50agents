import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "team-test-"))
await (await import("@/test-stubs")).offline() // viaSocket answers nothing in tests (test-guard: no real network)
import type { Role } from "./workspace"
const W = await import("./workspace")
const { migrate } = await import("./db")
const { mirror, team } = await import("./team")
const activity = (await import("@/features/activity/server")).default
const chief = (await import("@/features/chief/server")).default
const needs = await import("@/features/needs/server")
migrate("activity", activity.migrations!); migrate("chief", chief.migrations!); migrate("needs", needs.default.migrations!)

const w = W.createWorkspace("500", "Acme", false)
const as = (id: string, role: Role) => ({ id, name: id, email: `${id}@acme.test`, role })
const members = () => (W.authDb.prepare("SELECT person, role, joined_at FROM member WHERE workspace = ? ORDER BY person").all(w.id) as { person: string; role: string; joined_at: string | null }[])

test("the member table follows 36Blocks: people in, roles current, people removed out with their sessions", () => {
  W.inWorkspace(w, undefined, () => mirror([{ user_id: 1, name: "Priya", email: "p@acme.test", role: "Owner" }, { user_id: 2, name: "Ravi", email: "r@acme.test", role: "Member" }]))
  assert.deepEqual(members().map(m => [m.person, m.role]), [["1", "Owner"], ["2", "Member"]])
  assert.equal(members()[1].joined_at, null, "added from Team, not signed in yet")
  W.authDb.prepare("INSERT INTO session (id, person, workspace, token, checked_at, expires_at) VALUES ('s2', '2', ?, 't', ?, '2099-01-01')").run(w.id, new Date().toISOString())
  W.inWorkspace(w, undefined, () => mirror([{ user_id: 1, name: "Priya", email: "p@acme.test", role: "Owner" }]))
  assert.deepEqual(members().map(m => m.person), ["1"])
  assert.equal(W.authDb.prepare("SELECT 1 FROM session WHERE id = 's2'").get(), undefined)
})

test("an empty list or a full page removes nobody (step 7 review: removal also archives personal memory)", async () => {
  const { MIRROR_PAGE } = await import("./team")
  W.inWorkspace(w, undefined, () => mirror([{ user_id: 1, name: "Priya", email: "p@acme.test", role: "Owner" }, { user_id: 3, name: "Asha", email: "a@acme.test", role: "Member" }]))
  W.inWorkspace(w, undefined, () => mirror([]))
  assert.deepEqual(members().map(m => m.person), ["1", "3"])
  const full = Array.from({ length: MIRROR_PAGE }, (_, i) => ({ user_id: 1000 + i, name: `P${i}`, email: `p${i}@acme.test`, role: "Member" }))
  W.inWorkspace(w, undefined, () => mirror(full))
  assert.ok(members().some(m => m.person === "3"), "a full page may have left someone off: nobody is removed")
  W.authDb.prepare("DELETE FROM member WHERE workspace = ? AND person LIKE '1___'").run(w.id)
})

test("roles: Members can't manage; Owners and Admins can; the timer acts for the workspace", async () => {
  assert.equal(W.inWorkspace(w, as("m", "Member"), () => W.atLeast("Admin")), false)
  assert.equal(W.inWorkspace(w, as("a", "Admin"), () => W.atLeast("Admin")), true)
  assert.equal(W.inWorkspace(w, as("a", "Admin"), () => W.atLeast("Owner")), false)
  assert.equal(W.inWorkspace(w, undefined, () => W.atLeast("Owner")), true)
  const r = await W.inWorkspace(w, as("m", "Member"), () => team.request("/invite", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "x@acme.test" }) }))
  assert.equal(r.status, 403)
})

test("Needs you: an item goes to whoever caused it, or its chat's owner; Members see only theirs", async () => {
  const item = (title: string, extra: Record<string, unknown> = {}) => ({ feature: "demo", kind: "x", title, choices: [{ id: "y", label: "Yes" }], ...extra })
  const forRavi = W.inWorkspace(w, as("ravi", "Member"), () => needs.openNeed(item("Ravi's send")))
  const forNobody = W.inWorkspace(w, undefined, () => needs.openNeed(item("Gmail needs reconnecting")))
  const list = (p: ReturnType<typeof as>, q = "") => W.inWorkspace(w, p, async () => ((await (await needs.default.api!.request(`/${q}`)).json()) as { id: string }[]).map(x => x.id))
  assert.deepEqual(await list(as("ravi", "Member")), [forRavi])
  assert.deepEqual(await list(as("neha", "Member")), [])
  assert.deepEqual(await list(as("priya", "Owner")), [forNobody], "an Owner's own view: theirs and the workspace's")
  assert.deepEqual((await list(as("priya", "Owner"), "?all=1")).sort(), [forRavi, forNobody].sort())
  const answer = (p: ReturnType<typeof as>, id: string) => W.inWorkspace(w, p, () => needs.default.api!.request(`/${id}/answer`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ choice: "y" }) }))
  assert.equal((await answer(as("neha", "Member"), forRavi)).status, 403)
  assert.notEqual((await answer(as("priya", "Owner"), forRavi)).status, 403)
})

test("sign-up source: the website's utm_* and referrer ride a cookie from /login; only the first workspace's Owner lists sign-ups", async () => {
  process.env.AUTH_LOCAL = "1"
  const { auth, signups } = await import("./auth")
  const r = await auth.request("/login?utm_source=site&utm_medium=web&utm_campaign=v3&utm_content=hero", { headers: { referer: "https://50agents.com/" } })
  const set = r.headers.get("set-cookie") ?? ""
  // SIGN_IN is read at load; without it /login redirects and sets nothing, which is also right for a local open run.
  if (r.status === 200) {
    const v = decodeURIComponent(set.match(/src=([^;]+)/)![1])
    const s = JSON.parse(Buffer.from(v, "base64url").toString("utf8"))
    assert.equal(s.utm_source, "site"); assert.equal(s.utm_content, "hero"); assert.equal(s.referrer, "https://50agents.com/")
    const again = await auth.request("/login?utm_source=other", { headers: { cookie: `src=${v}` } })
    assert.ok(!(again.headers.get("set-cookie") ?? "").includes("src="), "first touch is kept")
  }
  W.authDb.prepare("UPDATE person SET source = ? WHERE id = '1'").run(JSON.stringify({ utm_source: "site", at: "2026-11-13T00:00:00Z" }))
  const asOwner = await W.inWorkspace(W.legacy(), as("1", "Owner"), () => signups.request("/signups"))
  assert.equal(asOwner.status, 200)
  const body = await asOwner.json() as { signups: { email: string; source: { utm_source?: string } | null }[] }
  assert.equal(body.signups.find(x => x.email === "p@acme.test")?.source?.utm_source, "site")
  assert.equal((await W.inWorkspace(w, as("1", "Owner"), () => signups.request("/signups"))).status, 403, "an Owner of another workspace")
  assert.equal((await W.inWorkspace(W.legacy(), as("2", "Admin"), () => signups.request("/signups"))).status, 403)
})
