// scriptFor and authFor pick the same connection: the app's oldest working one.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "connections-test-"))
await (await import("@/test-stubs")).offline() // viaSocket answers nothing in tests: the list route shows the last known rows
const { db, migrate } = await import("@/server/db")
const conn = await import("./server")
migrate("connections", conn.default.migrations!)

const { inWorkspace, legacy } = await import("@/server/workspace")
type P = { id: string; name: string; email: string; role: "Owner" | "Admin" | "Member" }
const OWNER: P = { id: "p-owner", name: "Asha", email: "asha@example.com", role: "Owner" }, MEMBER: P = { id: "p-member", name: "Ravi", email: "ravi@example.com", role: "Member" }
/** Give access as a signed-in person (apps-1j review: only its own person, an Owner or an Admin may give it). */
const grantAs = (who: P, slug: string, agent: string, link?: number) => inWorkspace(legacy(), who, () => conn.grantAccess(slug, agent, link))
const add = (auth: string, slug: string, script: string, status: "ok" | "expired") =>
  db.prepare("INSERT INTO connections_link (auth_id, slug, service_id, app, script_id, status, connected_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(auth, slug, `svc-${slug}`, slug, script, status, new Date().toISOString())

test("nothing connected: both null", () => {
  assert.equal(conn.scriptFor("gmail"), null)
  assert.equal(conn.authFor("gmail"), null)
})

test("the oldest working connection, skipping an expired older one", () => {
  add("auth-old-expired", "gmail", "script-old", "expired")
  add("auth-working", "gmail", "script-working", "ok")
  add("auth-newer", "gmail", "script-newer", "ok")
  assert.equal(conn.scriptFor("gmail"), "script-working")
  assert.equal(conn.authFor("gmail"), "auth-working")
})

test("two accounts: an automation and its draft use the one pinned to them, everyone else the oldest (23 Nov)", () => {
  const ids = (db.prepare("SELECT id, auth_id FROM connections_link WHERE slug = 'gmail' AND status = 'ok' ORDER BY id").all() as { id: number; auth_id: string }[])
  const older = ids[0].id, newer = ids[1].id
  const list = conn.accountsFor("gmail", "draft-abc123")
  assert.deepEqual(list.map(a => a.id), [newer, older], "newest first")
  assert.equal(list.find(a => a.used)?.id, newer, "a draft with nothing picked reads with the newest")
  assert.equal(conn.authFor("gmail", "draft-abc123"), "auth-newer")
  assert.ok(conn.pinAccount("draft-abc123", "gmail", older))
  assert.equal(conn.authFor("gmail", "draft-abc123"), "auth-working", "picked on its card")
  assert.ok(conn.pinAccount("draft-abc123", "gmail", newer))
  assert.equal(conn.authFor("gmail", "draft-abc123"), "auth-newer", "the draft reads with the account picked on its card")
  assert.equal(conn.authFor("gmail"), "auth-working", "Captain and others are unchanged")
  assert.deepEqual(conn.keepDraftAccounts("draft-abc123", "agent-abc12345", ["gmail", "gmail"]), [])
  assert.equal(conn.scriptFor("gmail", "agent-abc12345"), "script-newer", "Build it: the automation keeps the account")
  assert.ok(!conn.pinAccount("agent-abc12345", "gmail", 999999), "only a connection it may use")
  assert.ok(!conn.pinAccount("someone", "gmail", newer), "only an agent or a draft")
  db.prepare("UPDATE connections_link SET status = 'expired' WHERE id = ?").run(newer)
  assert.equal(conn.authFor("gmail", "agent-abc12345"), null, "a pinned account that stopped working: nothing, never another (review, 23 Nov)")
  db.prepare("UPDATE connections_link SET status = 'ok' WHERE id = ?").run(newer)
})

test("an account named in words: the only one that matches, else none; a task runs on exactly it (23 Nov)", () => {
  db.prepare("UPDATE connections_link SET account = 'me@work.com' WHERE auth_id = 'auth-working'").run()
  db.prepare("UPDATE connections_link SET account = 'me@home.com' WHERE auth_id = 'auth-newer'").run()
  const work = conn.accountNamed("gmail", "work")
  assert.equal(work?.name.includes("me@work.com"), true)
  assert.equal(conn.accountNamed("gmail", "me@"), null, "two match: none, so Captain asks")
  assert.equal(conn.accountNamed("gmail", "office"), null)
  assert.equal(conn.scriptFor("gmail", undefined, work!.id), "script-working")
  assert.equal(conn.scriptFor("slack", undefined, work!.id), null, "a link of another app is never used")
})

test("a pinned account that is gone gives nothing, never another account; only the sender's addresses count as you (review, 23 Nov)", () => {
  const newer = (db.prepare("SELECT id FROM connections_link WHERE auth_id = 'auth-newer'").get() as { id: number }).id
  assert.ok(conn.pinAccount("agent-pinned01", "gmail", newer))
  assert.deepEqual(conn.accountAddresses("gmail", "agent-pinned01"), ["me@home.com"], "the account it sends from")
  db.prepare("UPDATE connections_link SET status = 'expired' WHERE id = ?").run(newer)
  assert.equal(conn.scriptFor("gmail", "agent-pinned01"), null, "expired: nothing, not the other account")
  assert.equal(conn.authFor("gmail", "agent-pinned01"), null)
  assert.equal(conn.accessFor("gmail", "agent-pinned01"), "missing")
  assert.deepEqual(conn.accountAddresses("gmail", "agent-pinned01"), [], "and nobody counts as you")
  db.prepare("UPDATE connections_link SET status = 'ok' WHERE id = ?").run(newer)
  assert.equal(conn.authFor("gmail", "agent-pinned01"), "auth-newer", "works again: back on it")
  conn.dropPins("agent-pinned01")
  assert.equal(conn.isPinned("agent-pinned01", "gmail"), false)
})

test("only expired: both null", () => {
  add("auth-slack", "slack", "script-slack", "expired")
  assert.equal(conn.scriptFor("slack"), null)
  assert.equal(conn.authFor("slack"), null)
})

test("an app without sign-in gives viaSocket's NoAuth, not our row key", () => {
  add("NoAuth:svc-resume", "resume", "script-resume", "ok")
  assert.equal(conn.authFor("resume"), "NoAuth")
  assert.equal(conn.scriptFor("resume"), "script-resume")
})

const entry = (o: Partial<{ name: string; slug: string; builtIn: boolean; needsSignIn: boolean; actions: string[]; events: string[] }>) =>
  ({ name: "X", slug: "x", builtIn: false, needsSignIn: true, actions: [], events: [], ...o }) // viasocket-check: not an app

test("find_apps: built-ins match a word of the query, not filler words", () => {
  const list = [entry({ name: "SMS", slug: "sms", builtIn: true, actions: ["Send SMS"] }), entry({ name: "Summarize Text", slug: "text_summarizer", builtIn: true, actions: ["Summarize Text"] })]
  assert.deepEqual(conn.matchBuiltIns(list, "send an sms to a customer").map(b => b.slug), ["sms"])
  assert.deepEqual(conn.matchBuiltIns(list, "summarize my emails").map(b => b.slug), ["text_summarizer"])
  assert.deepEqual(conn.matchBuiltIns(list, "the and to"), [])
})

test("find_apps: an app says if it is connected here, as which connection, and what it can do", () => {
  const rows = [{ slug: "gmail", status: "ok", name: "Sales inbox" }, { slug: "gmail", status: "expired", name: "Old inbox" }]
  const g = conn.describeApp(entry({ name: "Gmail ", slug: "gmail", actions: Array.from({ length: 8 }, (_, i) => `Act_${i}`), events: ["New Email"] }), rows)
  assert.equal(g.name, "Gmail")
  assert.equal(g.connected, true)
  assert.deepEqual(g.connections, [{ name: "Sales inbox", works: true }, { name: "Old inbox", works: false }])
  assert.deepEqual(g.canDo.slice(0, 2), ["Act 0", "Act 1"])
  assert.equal(g.canDo.length, 6)
  assert.equal(g.more, 2)
  const s = conn.describeApp(entry({ name: "Shopify", slug: "shopify" }), rows)
  assert.equal(s.connected, false)
  assert.deepEqual(s.connections, [])
  assert.equal(conn.describeApp(entry({ slug: "gmail" }), [rows[1]]).connected, false, "only an expired connection is not connected")
})

const setAccess = (auth: string, agents: string[] | null) => db.prepare("UPDATE connections_link SET access = ? WHERE auth_id = ?").run(agents && JSON.stringify(agents), auth)
const A = "agent-aaaaaaaaaaaa", B = "agent-bbbbbbbbbbbb"

test("access: Chief uses only whole-workspace connections; an agent uses its own first", () => {
  add("auth-hub-1", "hubspot", "script-hub-1", "ok")
  add("auth-hub-2", "hubspot", "script-hub-2", "ok")
  setAccess("auth-hub-2", [A])
  assert.equal(conn.scriptFor("hubspot"), "script-hub-1", "Chief: the workspace one")
  assert.equal(conn.scriptFor("hubspot", A), "script-hub-2", "agent A: the one picked for it")
  assert.equal(conn.authFor("hubspot", A), "auth-hub-2")
  assert.equal(conn.scriptFor("hubspot", B), "script-hub-1", "agent B: falls back to the workspace one")
})

test("access: a connection limited to others is off limits, and grantAccess lets one agent in", () => {
  add("auth-notion", "notion", "script-notion", "ok")
  setAccess("auth-notion", [A])
  assert.equal(conn.scriptFor("notion"), null, "Chief may not use it")
  assert.equal(conn.accessFor("notion"), "limited")
  assert.equal(conn.accessFor("notion", B), "limited")
  assert.equal(conn.accessFor("notion", A), "works")
  assert.equal(conn.accessFor("airtable", A), "missing")
  assert.equal(conn.grantAccess("notion", B), false, "no signed-in person (the timer, Captain): never granted")
  assert.equal(grantAs(MEMBER, "notion", B), false, "a Member who did not connect it may not give it")
  assert.equal(conn.accessFor("notion", B), "limited")
  assert.equal(grantAs(OWNER, "notion", B), true)
  assert.equal(conn.scriptFor("notion", B), "script-notion")
  assert.equal(grantAs(OWNER, "notion", B), false, "nothing more to give")
  assert.equal(grantAs(OWNER, "notion", "not-an-agent"), false)
})

test("access route: whole workspace, some agents, and refuses none or a bad id", async () => {
  const id = (db.prepare("SELECT id FROM connections_link WHERE auth_id = ?").get("auth-notion") as { id: number }).id
  const post = (agents: unknown) => conn.default.api!.request(`/${id}/access`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ agents }) })
  assert.equal((await post([])).status, 400)
  assert.equal((await post(["drop table"])).status, 400)
  assert.equal((await post([B, B])).status, 200)
  assert.equal(conn.scriptFor("notion", A), null, "A was taken off")
  assert.equal((await post(null)).status, 200)
  assert.equal(conn.scriptFor("notion"), "script-notion", "back to the whole workspace")
})

test("ownAccounts: each working connection's label values, lowercased, once each; expired ones left out", () => {
  const acct = (auth: string, account: string) => db.prepare("UPDATE connections_link SET account = ? WHERE auth_id = ?").run(account, auth)
  acct("auth-working", "Sam@viaSocket.com")
  acct("auth-newer", "sam@acme.com")
  acct("auth-hub-1", "sales@acme.com · @acme-team")
  acct("auth-old-expired", "old@acme.com")
  const got = conn.ownAccounts()
  assert.ok(got.includes("sam@acme.com"))
  assert.equal(got.filter(a => a === "sam@acme.com").length, 1)
  assert.ok(got.includes("sales@acme.com") && got.includes("@acme-team"))
  assert.ok(!got.includes("old@acme.com"), "an expired connection is not counted")
})

// P28: the sync and /connected both check "no row yet", await viaSocket, then insert. Run at once, the second insert
// hit the unique auth_id and /connected answered 500. `serial` runs them one at a time per workspace.
test("serial: two check-then-insert writers for one connection make one row and no error", async () => {
  const slow = () => new Promise(r => setTimeout(r, 20))
  const writer = () => conn.serial("ws-test", async () => {
    const had = db.prepare("SELECT 1 FROM connections_link WHERE auth_id = ?").get("race-1")
    await slow() // viaSocket's listFlows / enable
    if (!had) add("race-1", "googlesheets", "script-race", "ok")
    return "saved"
  })
  assert.deepEqual(await Promise.all([writer(), writer()]), ["saved", "saved"])
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM connections_link WHERE auth_id = ?").get("race-1") as { n: number }).n, 1)
})

test("serial: a failing job does not block the next one", async () => {
  await assert.rejects(conn.serial("ws-test", async () => { throw new Error("viaSocket down") }))
  assert.equal(await conn.serial("ws-test", async () => "next"), "next")
})

test("audit (23 Nov): scoped accounts, Give access, a plan's reads, the change signal, names told apart", async () => {
  const mk = (auth: string, account: string, access: string | null) => {
    db.prepare("INSERT INTO connections_link (auth_id, slug, service_id, app, script_id, status, account, access, connected_at) VALUES (?, 'auditapp', 'svc-auditapp', 'Auditapp', ?, 'ok', ?, ?, ?)").run(auth, `s-${auth}`, account, access, new Date().toISOString())
    return (db.prepare("SELECT id FROM connections_link WHERE auth_id = ?").get(auth) as { id: number }).id
  }
  const open = mk("n-open", "team@x.com", null), scoped = mk("n-scoped", "boss@x.com", JSON.stringify(["agent-zzzzzz01"]))
  // a plan reads a whole-workspace account when there is one, never one kept for another agent
  assert.equal(conn.authFor("auditapp", "draft-audit01"), "n-open")
  assert.deepEqual(conn.accountsFor("auditapp", "draft-audit01").map(a => a.id), [open])
  // Build it keeps what the plan read; a plan picked onto a scoped account is kept too, and Give access grants exactly it
  assert.equal(conn.pinAccount("draft-audit02", "auditapp", scoped), false, "a plan cannot pick an account kept for others while a whole-workspace one exists")
  const heard: string[][] = []
  conn.onAccountChange(owners => { heard.push(owners) })
  db.prepare("INSERT INTO connections_pin (owner, slug, link) VALUES ('agent-yyyyyy01', 'auditapp', ?)").run(scoped)
  assert.equal(conn.accessFor("auditapp", "agent-yyyyyy01"), "limited", "its own account, kept for others: Give access, not Connect")
  assert.ok(grantAs(OWNER, "auditapp", "agent-yyyyyy01"))
  assert.equal(conn.scriptFor("auditapp", "agent-yyyyyy01"), "s-n-scoped", "the account it was set to use was granted, not another")
  await new Promise(r => setTimeout(r, 5))
  assert.deepEqual(heard.at(-1), ["agent-yyyyyy01"], "its flows are made again")
  // gone: missing, never another account
  db.prepare("UPDATE connections_link SET status = 'expired' WHERE id = ?").run(scoped)
  assert.equal(conn.accessFor("auditapp", "agent-yyyyyy01"), "missing")
  assert.equal(conn.scriptFor("auditapp", "agent-yyyyyy01"), null)
  db.prepare("UPDATE connections_link SET status = 'ok' WHERE id = ?").run(scoped)
  // two accounts with one name are told apart
  mk("n-twin", "team@x.com", null)
  const names = conn.accountsFor("auditapp", "draft-audit03").map(a => a.name)
  assert.equal(new Set(names).size, names.length, `names differ: ${names.join(" | ")}`)
  assert.ok(names.every(n => n.startsWith("team@x.com (")))
  assert.equal(conn.accountNamed("auditapp", names[0])?.name, names[0], "Captain can name either one")
})

test("review (23 Nov): a plan never reads an account kept for other agents; a task's account is frozen by id", () => {
  db.prepare("INSERT INTO connections_link (auth_id, slug, service_id, app, script_id, status, account, access, connected_at) VALUES ('only-scoped', 'onlyscoped', 'svc-os', 'Onlyscoped', 's-only', 'ok', 'x@y.com', ?, ?)").run(JSON.stringify(["agent-zzzzzz09"]), new Date().toISOString())
  assert.equal(conn.authFor("onlyscoped", "draft-review01"), null, "only a scoped account: the plan does not read it")
  assert.deepEqual(conn.accountsFor("onlyscoped", "draft-review01"), [])
  assert.equal(conn.accessFor("onlyscoped", "draft-review01"), "limited", "its card says so")
  const link = conn.linkFor("onlyscoped", "agent-zzzzzz09")!
  assert.equal(conn.accountName(link), "x@y.com")
  assert.equal(conn.scriptFor("onlyscoped", "agent-zzzzzz09", link), "s-only")
  assert.equal(conn.scriptFor("onlyscoped", "agent-other001", link), null, "a frozen account another caller may not use: nothing")
})

test("connected by (25 Nov): the first person is kept, a row with none takes the one who signed in, the screen gets a name only", async () => {
  const { authDb } = await import("@/server/workspace")
  authDb.prepare("INSERT OR REPLACE INTO person (id, name, email, created_at) VALUES ('p-anu', 'Anu Rao', 'anu@example.com', ?)").run(new Date().toISOString())
  add("by-1", "byapp", "s-by-1", "ok")
  const row = () => db.prepare("SELECT id, connected_by FROM connections_link WHERE auth_id = 'by-1'").get() as { id: number; connected_by: string | null }
  assert.equal(row().connected_by, null, "adopted by the sync: nobody")
  conn.claimConnection(row().id, undefined)
  assert.equal(row().connected_by, null, "no one signed in: still nobody")
  conn.claimConnection(row().id, "p-anu")
  assert.equal(row().connected_by, "p-anu", "the sync adopted it a moment before: the person who signed in is it")
  conn.claimConnection(row().id, "p-other")
  assert.equal(row().connected_by, "p-anu", "never changed once set")
  assert.deepEqual(conn.nameOfPerson("p-anu"), { name: "Anu Rao" }, "a name, never the id or email")
  assert.equal(conn.nameOfPerson("smoke"), null)
  assert.equal(conn.nameOfPerson("local"), null)
  assert.equal(conn.nameOfPerson(null), null)
  assert.equal(conn.nameOfPerson("p-gone"), null)
})

test("used by (25 Nov): the connection each agent really uses, an app once for its crew, nothing when Agents is missing", async () => {
  const mk = (auth: string, access: string | null = null) => {
    db.prepare("INSERT INTO connections_link (auth_id, slug, service_id, app, script_id, status, access, connected_at) VALUES (?, 'usedapp', 'svc-u', 'Usedapp', ?, 'ok', ?, ?)").run(auth, `s-${auth}`, access, new Date().toISOString())
    return (db.prepare("SELECT id FROM connections_link WHERE auth_id = ?").get(auth) as { id: number }).id
  }
  const oldest = mk("u-old"), picked = mk("u-picked", JSON.stringify(["agent-uuuuuuuuaaaa"])), pinnedTo = mk("u-pin")
  assert.ok(conn.pinAccount("agent-uuuuuuuubbbb", "usedapp", pinnedTo))
  const ag = (id: string, name: string, kind: string, o: Partial<{ status: string; apps: string[]; app: string | null }> = {}) => ({ id, name, kind, status: "live", apps: ["usedapp"], app: null, ...o })
  const agents = [
    ag("agent-uuuuuuuuaaaa", "Zed agent", "agent"),
    ag("agent-uuuuuuuubbbb", "Pinned automation", "automation"),
    ag("agent-uuuuuuuucccc", "Plain agent", "agent"),
    ag("agent-uuuuuuuudddd", "Gone agent", "agent", { status: "deleted" }),
    ag("agent-uuuuuuuueeee", "Crew one", "agent", { app: "agent-uuuuuuuuapp1" }),
    ag("agent-uuuuuuuuffff", "Crew two", "agent", { app: "agent-uuuuuuuuapp1" }),
    ag("agent-uuuuuuuugggg", "No apps", "agent", { apps: [] }),
  ]
  const side = { getAgent: (id: string) => id === "agent-uuuuuuuuapp1" ? ag(id, "Orders app", "app") : undefined }
  const got = conn.usedByOf(agents, (slug, agent) => conn.linkFor(slug, agent) ?? undefined, side)
  const names = (id: number) => (got.get(id) ?? []).map(u => u.name)
  assert.deepEqual(names(picked), ["Zed agent"], "the agent it was picked for")
  assert.deepEqual(names(pinnedTo), ["Pinned automation"], "the automation pinned to it")
  assert.deepEqual(names(oldest), ["Orders app", "Plain agent"], "the oldest for the rest; the app once, not its two crew; deleted and appless left out; sorted")
  assert.deepEqual(got.get(pinnedTo)![0], { id: "agent-uuuuuuuubbbb", name: "Pinned automation", kind: "automation", path: "/agents/agent-uuuuuuuubbbb" })
  assert.equal(got.get(oldest)![0].kind, "app")
  assert.equal(got.get(oldest)![0].path, "/agents/agent-uuuuuuuuapp1")
  // Agents missing: the loader says null, and a file that fails to load does not throw
  assert.equal(await conn.loadAgents(path.join(os.tmpdir(), "no-such-agents-server.ts")), null)
  const broken = path.join(process.env.DATA_DIR!, "broken.mjs")
  fs.writeFileSync(broken, "throw new Error('boom')")
  assert.equal(await conn.loadAgents(broken), null)
  assert.equal(conn.usedByOf([], () => undefined, {}).size, 0)
})

test("apps-1j review: its own person or an Owner or Admin may give it, exactly the link asked; POST /grant says so; an agent's access can be dropped", async () => {
  const mk = (auth: string, by: string | null) => {
    db.prepare("INSERT INTO connections_link (auth_id, slug, service_id, app, script_id, status, connected_at, access, connected_by) VALUES (?, 'rulesapp', 'svc-r', 'rulesapp', ?, 'ok', ?, ?, ?)").run(auth, `s-${auth}`, new Date().toISOString(), JSON.stringify(["agent-rrrrrr00"]), by)
    return (db.prepare("SELECT id FROM connections_link WHERE auth_id = ?").get(auth) as { id: number }).id
  }
  const ravis = mk("r-ravi", "p-member"), ashas = mk("r-asha", "p-owner")
  assert.equal(conn.grantTarget("rulesapp")?.link, ashas, "the newest is what Give access would pick")
  assert.equal(conn.grantTarget("rulesapp")?.by, "p-owner")
  // a Member may give their own connection, and exactly the link asked (not the newest, which is Asha's)
  assert.equal(grantAs(MEMBER, "rulesapp", "agent-rrrrrr01", ashas), false, "not theirs, and they are a Member")
  assert.equal(grantAs(MEMBER, "rulesapp", "agent-rrrrrr01"), false, "the newest is Asha's: refused")
  assert.equal(grantAs(MEMBER, "rulesapp", "agent-rrrrrr01", ravis), true, "their own")
  assert.equal(conn.scriptFor("rulesapp", "agent-rrrrrr01"), "s-r-ravi")
  const access = (id: number) => JSON.parse((db.prepare("SELECT access FROM connections_link WHERE id = ?").get(id) as { access: string }).access) as string[]
  assert.deepEqual(access(ashas), ["agent-rrrrrr00"], "Asha's untouched")
  // POST /grant: a Member on someone else's connection is refused in words
  const api = conn.default.api as { request: (u: string, i?: RequestInit) => Response | Promise<Response> }
  const post = (who: P, agent: string) => inWorkspace(legacy(), who, () => api.request("/grant", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ slug: "rulesapp", agent }) })) // viasocket-check: not an app
  const r = await post(MEMBER, "agent-rrrrrr02")
  assert.equal(r.status, 403)
  assert.match(((await r.json()) as { error: string }).error, /Only the person who connected it, or an Owner or Admin/)
  assert.equal((await post({ ...OWNER, id: "p-admin", role: "Admin" }, "agent-rrrrrr02")).status, 200, "an Admin may")
  assert.deepEqual(access(ashas), ["agent-rrrrrr00", "agent-rrrrrr02"])
  // dropping an agent takes only it off, never empties a list it did not make, and leaves whole-workspace rows alone
  conn.dropAgentAccess("agent-rrrrrr02")
  conn.dropAgentAccess("agent-rrrrrr01", ravis)
  assert.deepEqual(access(ashas), ["agent-rrrrrr00"]); assert.deepEqual(access(ravis), ["agent-rrrrrr00"])
  conn.dropAgentAccess("agent-rrrrrr00")
  assert.deepEqual(access(ashas), [], "the last one goes (apps-1k): the list is empty, still limited")
  assert.deepEqual(access(ravis), [])
  assert.equal(conn.accessFor("rulesapp", "agent-rrrrrr00"), "limited")
})

test("apps-1k: the last agent taken off leaves the connection limited to no agent; never open to all", async () => {
  const A1 = "agent-kkkkkk01", A2 = "agent-kkkkkk02", OTHER = "agent-kkkkkk09"
  const mk = (auth: string, slug: string, access: string | null) => {
    db.prepare("INSERT INTO connections_link (auth_id, slug, service_id, app, script_id, status, connected_at, access, connected_by) VALUES (?, ?, ?, ?, ?, 'ok', ?, ?, 'p-owner')").run(auth, slug, `svc-${slug}`, slug, `s-${auth}`, new Date().toISOString(), access)
    return (db.prepare("SELECT id FROM connections_link WHERE auth_id = ?").get(auth) as { id: number }).id
  }
  const kept = mk("k-kept", "keptapp", JSON.stringify([A1])), open = mk("k-open", "openapp", null) // viasocket-check: not an app
  assert.equal(conn.accessFor("keptapp", A1), "works")
  conn.dropAgentAccess(A1)
  const raw = (id: number) => (db.prepare("SELECT access FROM connections_link WHERE id = ?").get(id) as { access: string | null }).access
  assert.equal(raw(kept), "[]", "an empty list, not NULL")
  for (const who of [A1, A2, OTHER]) assert.equal(conn.accessFor("keptapp", who), "limited", `${who} may not use it`)
  assert.equal(conn.accessFor("keptapp"), "limited", "nor Captain")
  assert.equal(conn.scriptFor("keptapp", A1), null); assert.equal(conn.authFor("keptapp"), null); assert.equal(conn.linkFor("keptapp", A2), null)
  assert.deepEqual(conn.accountsFor("keptapp", A1), [], "no account it may use")
  assert.equal((await conn.connected()).find(c => c.slug === "keptapp")?.access, "only some agents")
  // a connection never limited stays open to all, and dropping an agent never touches it
  conn.dropAgentAccess(A2, open)
  assert.equal(raw(open), null)
  for (const who of [A1, A2, undefined]) assert.equal(conn.accessFor("openapp", who), "works")
  // a value that cannot be read is limited to no agent too, never the whole workspace
  db.prepare("UPDATE connections_link SET access = ? WHERE id = ?").run("not json", kept)
  assert.equal(conn.accessFor("keptapp", A1), "limited")
  db.prepare("UPDATE connections_link SET access = ? WHERE id = ?").run("{}", kept)
  assert.equal(conn.accessFor("keptapp"), "limited")
  db.prepare("UPDATE connections_link SET access = '[]' WHERE id = ?").run(kept)
  // Give access on it, by its person or an Owner: the agent is added, the list grows from empty
  assert.equal(grantAs(OWNER, "keptapp", A2), true)
  assert.deepEqual(JSON.parse(raw(kept)!), [A2]); assert.equal(conn.accessFor("keptapp", A1), "limited"); assert.equal(conn.accessFor("keptapp", A2), "works")
  db.prepare("UPDATE connections_link SET access = '[]' WHERE id = ?").run(kept)
  // the screen: the list route gives [] (limited), and its words say no agent may use it
  const api = conn.default.api as { request: (u: string, i?: RequestInit) => Response | Promise<Response> }
  const rows = (await (await inWorkspace(legacy(), OWNER, () => api.request("/"))).json()) as { id: number; access: string[] | null }[]
  assert.deepEqual(rows.find(r => r.id === kept)?.access, [])
  assert.equal(rows.find(r => r.id === open)?.access, null)
  const { whoNote } = await import("./who")
  assert.match(whoNote([]), /No agent may use it now/)
  assert.match(whoNote(null), /every agent can use it/)
  assert.match(whoNote([A1]), /Only the agents ticked/)
})

test("apps-1k: grantRefusal says who may give it, names the connection grantAccess would, and is null for whoever may", async () => {
  const mk = (auth: string, by: string | null) => {
    db.prepare("INSERT INTO connections_link (auth_id, slug, service_id, app, script_id, status, connected_at, access, connected_by) VALUES (?, 'refuseapp', 'svc-f', 'refuseapp', ?, 'ok', ?, ?, ?)").run(auth, `s-${auth}`, new Date().toISOString(), JSON.stringify(["agent-ffffff00"]), by)
    return (db.prepare("SELECT id FROM connections_link WHERE auth_id = ?").get(auth) as { id: number }).id
  }
  const names = { agent: "Collector", app: "Refuse" }, as = (who: P, fn: () => unknown) => inWorkspace(legacy(), who, fn)
  const ashas = mk("f-asha", "p-owner")
  // the person who connected it has left (no row in the person table): the ask goes to Owners and Admins, never to them (review fix)
  const no = as(MEMBER, () => conn.grantRefusal("refuseapp", "agent-ffffff01", names)) as ReturnType<typeof conn.grantRefusal>
  assert.equal(no?.link, ashas); assert.equal(no?.askFor, null); assert.equal(no?.byName, null)
  assert.equal(no?.say, "Only an Owner or an Admin can give Collector access to Refuse.")
  assert.equal(as(OWNER, () => conn.grantRefusal("refuseapp", "agent-ffffff01", names)), null, "an Owner may")
  assert.equal(as({ ...MEMBER, id: "p-owner" }, () => conn.grantRefusal("refuseapp", "agent-ffffff01", names)), null, "its own person may")
  assert.equal(as(MEMBER, () => conn.grantRefusal("refuseapp", "agent-ffffff00", names)), null, "nothing to give: it may use it")
  // still here (a name is found): the card is theirs
  const { authDb } = await import("@/server/workspace")
  authDb.prepare("INSERT OR REPLACE INTO person (id, name, email, created_at) VALUES ('p-asha', 'Asha', 'asha@example.com', ?)").run(new Date().toISOString())
  db.prepare("UPDATE connections_link SET connected_by = 'p-asha' WHERE id = ?").run(ashas)
  const here = as(MEMBER, () => conn.grantRefusal("refuseapp", "agent-ffffff01", names)) as ReturnType<typeof conn.grantRefusal>
  assert.equal(here?.askFor, "p-asha"); assert.equal(here?.say, "Only Asha, an Owner or an Admin can give Collector access to Refuse.")
  db.prepare("UPDATE connections_link SET connected_by = NULL WHERE id = ?").run(ashas)
  const nobody = as(MEMBER, () => conn.grantRefusal("refuseapp", "agent-ffffff01", names)) as ReturnType<typeof conn.grantRefusal>
  assert.equal(nobody?.askFor, null); assert.equal(nobody?.say, "Only an Owner or an Admin can give Collector access to Refuse.")
})

test("popular apps: the exact name wins over the search's first hit, else the first hit, else nothing", () => {
  const found = [{ name: "Gmail Tools", serviceId: "a" }, { name: "Gmail", serviceId: "b" }]
  assert.equal(conn.bestMatch("gmail", found)?.serviceId, "b")
  assert.equal(conn.bestMatch("Notion", [{ name: "Notion Calendar", serviceId: "c" }])?.serviceId, "c")
  assert.equal(conn.bestMatch("Slack", []), undefined)
  assert.equal(conn.POPULAR.length, 12)
})

test("without viaSocket keys: only the list, search and popular apps run; connecting and the rest say why", () => {
  for (const p of ["/api/connections", "/api/connections/", "/api/connections/search", "/api/connections/popular", "/search"]) assert.equal(conn.keyless("GET", p), true, p)
  assert.equal(conn.keyless("GET", "/api/connections/start"), false)
  assert.equal(conn.keyless("GET", "/api/connections/12"), false)
  assert.equal(conn.keyless("POST", "/api/connections/connected"), false)
  assert.equal(conn.keyless("POST", "/api/connections/search"), false)
  assert.match(conn.NO_KEYS, /\.env/)
})
