import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "go-links-test-"))
process.env.WORKSPACE_ID = "ws-test-go-links-never-real"
const W = await import("./workspace")
const { db, migrate } = await import("./db")
const { go, safePath, linkOf, GO_LINKS, UNKNOWN_GO } = await import("./go-links")
const { sources, sourceKey, sourceRows } = await import("./sources")

const clicks = (code: string) => Number((W.authDb.prepare("SELECT COALESCE(SUM(n), 0) AS n FROM go_click WHERE code = ?").get(code) as { n: number }).n)
const cookieOf = (r: Response) => {
  const m = (r.headers.get("set-cookie") ?? "").match(/src=([^;]+)/)
  return m ? JSON.parse(Buffer.from(decodeURIComponent(m[1]), "base64url").toString("utf8")) as Record<string, string> : null
}

test("a known code counts a click, keeps the source in the src cookie and redirects to sign-in", async () => {
  const r = await go.request("/viasocket-card")
  assert.equal(r.status, 302)
  assert.equal(r.headers.get("location"), "/login")
  const s = cookieOf(r)!
  assert.deepEqual([s.utm_source, s.utm_medium, s.utm_campaign, s.utm_content, s.go], ["viasocket", "app", "english-flow", "new-user-card", "viasocket-card"])
  assert.equal(clicks("viasocket-card"), 1)
  const line = cookieOf(await go.request("/viasocket-line"))!
  assert.equal(line.utm_content, "existing-user-line"); assert.equal(line.go, "viasocket-line")
  assert.equal(clicks("viasocket-line"), 1)
})

test("a click carries no personal data, and a HEAD check or preview is not counted", async () => {
  const cols = (W.authDb.prepare("PRAGMA table_info(go_click)").all() as { name: string }[]).map(c => c.name)
  assert.deepEqual(cols, ["code", "day", "n"])
  const before = clicks("viasocket-card")
  await go.request("/viasocket-card", { method: "HEAD" })
  assert.equal(clicks("viasocket-card"), before)
})

test("first touch: a src cookie already there is kept, and the click still counts", async () => {
  const had = Buffer.from(JSON.stringify({ utm_source: "earlier", at: "2026-11-17T00:00:00Z" })).toString("base64url")
  const before = clicks("viasocket-card")
  const r = await go.request("/viasocket-card", { headers: { cookie: `src=${had}` } })
  assert.ok(!(r.headers.get("set-cookie") ?? "").includes("src="))
  assert.equal(clicks("viasocket-card"), before + 1)
})

test("signed in: lands on the app, signed out: on sign-in", async () => {
  W.authDb.prepare("INSERT OR IGNORE INTO person (id, name, email, created_at) VALUES ('g1', 'G', 'g@acme.test', ?)").run(new Date().toISOString())
  W.authDb.prepare("INSERT INTO session (id, person, workspace, token, checked_at, expires_at) VALUES ('sess-go', 'g1', ?, NULL, ?, ?)").run(W.LEGACY, new Date().toISOString(), new Date(Date.now() + 3600_000).toISOString())
  const signedIn = await go.request("/viasocket-card", { headers: { cookie: "s=sess-go" } })
  assert.equal(signedIn.headers.get("location"), "/")
  assert.equal((await go.request("/viasocket-card", { headers: { cookie: "s=not-a-session" } })).headers.get("location"), "/login")
})

test("an unknown code goes to sign-in as unknown-go and is counted there, whatever was typed", async () => {
  for (const code of ["nope", "__proto__", "constructor", "toString", "VIASOCKET-CARD", "a".repeat(500)]) {
    const r = await go.request(`/${code}`)
    assert.equal(r.status, 302, code)
    assert.equal(r.headers.get("location"), `/login?utm_source=${UNKNOWN_GO}`, code)
    assert.equal(cookieOf(r), null, "no source is kept for a code nobody configured")
  }
  assert.equal(clicks(UNKNOWN_GO), 6)
  const codes = (W.authDb.prepare("SELECT DISTINCT code FROM go_click").all() as { code: string }[]).map(r => r.code).sort()
  assert.deepEqual(codes, [UNKNOWN_GO, "viasocket-card", "viasocket-line"], "typed words never become rows")
})

test("no open redirect: only a path on this app is ever a landing", () => {
  for (const bad of ["//evil.test", "https://evil.test", "/\\evil.test", "\\\\evil.test", "http://evil.test/x", "javascript:alert(1)", "evil.test", "", "/a b", "/x\n//evil.test", "/..//evil.test://x", undefined, 5, null])
    assert.equal(safePath(bad), "/login", String(bad))
  for (const ok of ["/login", "/connections", "/chief?x=1", "/a/b-c_d"]) assert.equal(safePath(ok), ok)
  assert.equal(linkOf("viasocket-card"), GO_LINKS["viasocket-card"])
  assert.equal(linkOf("constructor"), null)
  for (const [code, l] of Object.entries(GO_LINKS)) assert.equal(safePath(l.to ?? "/login"), l.to ?? "/login", `${code}'s landing is a path on this app`)
})

test("a partner is one config line: a new code works with no new code", async () => {
  GO_LINKS["acme-test"] = { utm: { utm_source: "acme", utm_medium: "email" }, to: "/connections" }
  try {
    const r = await go.request("/acme-test")
    assert.equal(r.headers.get("location"), "/connections")
    assert.equal(cookieOf(r)!.go, "acme-test")
    assert.equal(clicks("acme-test"), 1)
  } finally { delete GO_LINKS["acme-test"] }
})

test("sourceKey: the /go code, else utm_source, else direct", () => {
  assert.deepEqual(sourceKey({ go: "viasocket-card", utm_source: "viasocket", at: "x" }), { source: "viasocket-card", kind: "go" })
  assert.deepEqual(sourceKey({ utm_source: "site", at: "x" }), { source: "site", kind: "utm" })
  assert.deepEqual(sourceKey({ referrer: "https://x.test", at: "x" }), { source: "direct", kind: "direct" })
  assert.deepEqual(sourceKey(null), { source: "direct", kind: "direct" })
})

// ---- the table, on a seeded database ---------------------------------------------------------------------------------------
const agents = await import("@/features/agents/server/store")
const onboarding = (await import("@/features/onboarding/server")).default
const chief = (await import("@/features/chief/server")).default
migrate("agents", agents.MIGRATIONS); migrate("onboarding", onboarding.migrations!); migrate("chief", chief.migrations!)

const DAY = 86_400_000
const ago = (d: number) => new Date(Date.now() - d * DAY).toISOString()
const person = (id: string, source: object | null) =>
  W.authDb.prepare("INSERT INTO person (id, name, email, created_at, source) VALUES (?, ?, ?, ?, ?)").run(id, id, `${id}@acme.test`, ago(30), source ? JSON.stringify(source) : null)
function space(company: string, by: string, madeDaysAgo: number, seed: () => void) {
  const w = W.createWorkspace(company, `Space ${company}`, false, by)
  W.authDb.prepare("UPDATE workspace SET created_at = ? WHERE id = ?").run(ago(madeDaysAgo), w.id)
  W.inWorkspace(w, undefined, seed)
  return w
}
const agent = (id: string, status: string) => db.prepare("INSERT INTO agents_agent (id, kind, name, face, status, wake, created_at, updated_at) VALUES (?, 'normal', ?, 'f', ?, '{}', ?, ?)").run(id, id, status, ago(1), ago(1))
const run = (agentId: string, status: string, daysAgo: number) => db.prepare("INSERT INTO agents_run (agent, status, why, started_at) VALUES (?, ?, 'test', ?)").run(agentId, status, ago(daysAgo))
// a first message to Captain: a chat begun by that person (D240; a chat with no person, from before sign-in, is not theirs)
const firstMessage = (person: string) => db.prepare("INSERT INTO chief_thread VALUES (?, ?, ?)").run(`chief-${person}`, person, ago(1))

test("the table's counts on a seeded database", () => {
  W.authDb.prepare("DELETE FROM person WHERE id = 'g1'").run() // the signed-in check's person
  const card = { go: "viasocket-card", utm_source: "viasocket", utm_medium: "app", at: ago(30) }
  person("p1", card); person("p2", card); person("p5", card)
  person("p3", { utm_source: "viasocket", at: ago(30) }); person("p4", null); person("p6", { utm_source: UNKNOWN_GO, at: ago(30) })
  person("smoke", card)
  // p1: everything, made 20 days ago, a run on day 8
  space("601", "p1", 20, () => { firstMessage("p1"); agent("a1", "live"); run("a1", "done", 12) })
  // p2: made now: the first message only
  space("602", "p2", 0, () => firstMessage("p2"))
  // p5: a Captain chat that began on day 10 (made 20 days ago), nothing built
  space("605", "p5", 20, () => db.prepare("INSERT INTO chief_thread VALUES ('t1', NULL, ?)").run(ago(10)))
  // p3: an agent still building and a failed run in the days 7 to 14
  space("603", "p3", 20, () => { agent("a3", "building"); run("a3", "failed", 10) })
  // p6: made 20 days ago; a run on day 2 and one on day 18 are outside days 7 to 14
  space("606", "p6", 20, () => { agent("a6", "paused"); run("a6", "done", 18); run("a6", "done", 2) })
  // the first workspace belongs to the house, not a customer
  W.authDb.prepare("UPDATE workspace SET created_by = 'p4' WHERE id = ?").run(W.LEGACY)
  W.inWorkspace(W.legacy(), undefined, () => { firstMessage("p4"); agent("a0", "live"); run("a0", "done", 12) })
  W.authDb.prepare("DELETE FROM go_click").run()
  W.authDb.prepare("INSERT INTO go_click VALUES ('viasocket-card', '2026-11-16', 2), ('viasocket-card', '2026-11-17', 1), ('unknown-go', '2026-11-17', 4)").run()

  const rows = Object.fromEntries(sourceRows().map(r => [r.source, r]))
  assert.deepEqual(rows["viasocket-card"], { source: "viasocket-card", kind: "go", clicks: 3, signups: 3, firstMessage: 2, firstBuild: 1, firstRun: 1, active7to14: 2 })
  assert.deepEqual(rows["viasocket-line"], { source: "viasocket-line", kind: "go", clicks: 0, signups: 0, firstMessage: 0, firstBuild: 0, firstRun: 0, active7to14: 0 }, "a configured link shows before its first click")
  assert.deepEqual(rows["viasocket"], { source: "viasocket", kind: "utm", clicks: null, signups: 1, firstMessage: 0, firstBuild: 0, firstRun: 0, active7to14: 1 })
  assert.deepEqual(rows["direct"], { source: "direct", kind: "direct", clicks: null, signups: 1, firstMessage: 0, firstBuild: 0, firstRun: 0, active7to14: 0 }, "the first workspace's data is not a customer's")
  assert.deepEqual(rows[UNKNOWN_GO], { source: UNKNOWN_GO, kind: "go", clicks: 4, signups: 1, firstMessage: 0, firstBuild: 1, firstRun: 1, active7to14: 0 }, "clicks and the sign-ups after them are one row")
  assert.equal(Object.keys(rows).length, 5)
  assert.ok(!JSON.stringify(rows).includes("smoke"))
})

test("GET /api/admin/sources: the same rows, for whoever runs 50agents only", async () => {
  const as = (id: string, role: "Owner" | "Admin" | "Member") => ({ id, name: id, email: `${id}@acme.test`, role })
  const ok = await W.inWorkspace(W.legacy(), as("p1", "Owner"), () => sources.request("/sources"))
  assert.equal(ok.status, 200)
  assert.deepEqual((await ok.json() as { sources: unknown[] }).sources, sourceRows())
  assert.equal((await W.inWorkspace(W.legacy(), as("p1", "Admin"), () => sources.request("/sources"))).status, 403, "an Admin")
  assert.equal((await W.inWorkspace(W.legacy(), as("smoke", "Owner"), () => sources.request("/sources"))).status, 403, "the test login")
  assert.equal((await W.inWorkspace(W.getWorkspace("w-601")!, as("p1", "Owner"), () => sources.request("/sources"))).status, 403, "an Owner of another workspace")
  assert.equal((await sources.request("/sources")).status, 403, "no one signed in")
})

test("first run: a done run that did no real work (did_work 0) does not count; one that did, or whose kind does not say, does", async () => {
  const { milestones } = await import("./sources")
  person("p7", null); person("p8", null)
  const none = space("607", "p7", 3, () => { agent("a7", "live"); db.prepare("INSERT INTO agents_run (agent, status, why, started_at, did_work) VALUES ('a7', 'done', 'first', ?, 0)").run(ago(1)) })
  assert.equal(milestones(none, ago(3)).firstRun, false)
  const real = space("608", "p8", 3, () => { agent("a8", "live"); db.prepare("INSERT INTO agents_run (agent, status, why, started_at, did_work) VALUES ('a8', 'done', 'first', ?, 1)").run(ago(1)) })
  assert.equal(milestones(real, ago(3)).firstRun, true)
})
