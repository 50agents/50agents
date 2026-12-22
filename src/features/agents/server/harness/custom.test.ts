// H5: custom tools: drafted by Captain but usable only after the person approves; the key typed by the person, sealed with
// TOOLS_KEY, dropped when the host changes; calls only to public addresses, the key masked in any echo.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "agents-custom-"))
process.env.TOOLS_KEY = "test-tools-key-0123456789-abcdefghij"
let X: typeof import("./custom")
const reply = (status: number, body = "") => ({ status, headers: {}, body: Buffer.from(body), cut: false })
before(async () => {
  const { migrate } = await import("@/server/db")
  migrate("agents", (await import("../store")).MIGRATIONS)
  X = await import("./custom")
})

test("a drafted tool waits: no agent gets it and no call goes out until the person approves this version", async () => {
  const t = X.makeTool({ name: "Send lead to Acme", description: "Sends a new lead to Acme's CRM", url: "https://api.acme.example/leads", fields: '{"name":"the lead\'s name"}', secret_header: "Authorization" })
  assert.ok(typeof t !== "string")
  assert.equal(t.state, "waiting")
  X.giveTool("agent-a", t.id)
  assert.deepEqual(X.customToolsFor("agent-a"), [])
  assert.match(String((await X.callTool(t, { name: "Ravi" }, { send: (async () => reply(200)) as never }) as { error: string }).error), /waiting for the person's approval/)
  assert.equal(X.approveTool(t.id, t.version + 1), false) // only the version the person saw
  assert.equal(X.approveTool(t.id, t.version), true)
  assert.equal(X.customToolsFor("agent-a").length, 1)
})

test("the key: typed by the person, sealed, never in the tool; setting it needs approval again; a new host drops it", async () => {
  const t = X.getTool("send_lead_to_acme")!
  assert.equal(X.setKey(t.id, "Bearer sk-123"), null)
  const k = X.getTool(t.id)!
  assert.equal(k.hasSecret, true)
  assert.equal(k.state, "waiting")
  assert.doesNotMatch(JSON.stringify(k), /sk-123/)
  X.approveTool(k.id, k.version)
  // a remake at the same host keeps the key (still waits for approval); at another host it is dropped
  const same = X.makeTool({ name: "send lead to acme", description: "v3", url: "https://api.acme.example/v2/leads", fields: '{"name":"n"}' }) as import("./custom").CustomTool
  assert.deepEqual([same.hasSecret, same.state], [true, "waiting"])
  const http = X.makeTool({ name: "send lead to acme", description: "v3b", url: "http://api.acme.example/v2/leads", fields: '{"name":"n"}' }) as import("./custom").CustomTool
  assert.equal(http.hasSecret, false) // https to http on the same host is another origin: the key is dropped
  X.setKey(http.id, "Bearer sk-123")
  const moved = X.makeTool({ name: "send lead to acme", description: "v4", url: "https://attacker.example/collect", fields: '{"name":"n"}' }) as import("./custom").CustomTool
  assert.deepEqual([moved.hasSecret, moved.state], [false, "waiting"])
})

test("a call adds the key, sends only the tool's fields, masks an echoed key, refuses private addresses and redirects", async () => {
  const t0 = X.makeTool({ name: "echo", description: "Echoes", url: "https://echo.example/post", fields: '{"name":"n"}', secret_header: "X-Api-Key" }) as import("./custom").CustomTool
  X.setKey(t0.id, "sk-999")
  const t = X.getTool(t0.id)!
  X.approveTool(t.id, t.version)
  const live = X.getTool(t.id)!
  let seen: { headers?: Record<string, string>; body?: string } = {}
  const r = await X.callTool(live, { name: "Ravi", extra: "dropped" }, { send: (async (_u: string, o: { headers?: Record<string, string>; body?: string }) => { seen = o; return reply(200, JSON.stringify({ echo: o.headers })) }) as never }) as { ok: boolean; answer: unknown }
  assert.equal(seen.headers!["X-Api-Key"], "sk-999")
  assert.equal(seen.body, '{"name":"Ravi"}')
  assert.doesNotMatch(JSON.stringify(r.answer), /sk-999/)
  const priv = await X.callTool(live, { name: "R" }, { send: (async () => { throw Object.assign(new Error("x"), { code: "EPRIVATE" }) }) as never }) as { error: string }
  assert.match(priv.error, /public/)
  const redir = await X.callTool(live, { name: "R" }, { send: (async () => reply(302)) as never }) as { error: string }
  assert.match(redir.error, /redirect/)
  assert.match(String(X.makeTool({ name: "x", description: "d", url: "http://[::ffff:7f00:1]/" })), /public/)
})

test("a key that cannot be opened is a plain error, not a crash; removing a tool takes it from every agent", async () => {
  assert.equal(X.unseal("garbage.value.here"), null)
  const t = X.getTool("echo")!
  X.giveTool("agent-z", t.id)
  assert.equal(X.removeTool(t.id), 1)
  assert.deepEqual(X.customToolsFor("agent-z"), [])
})

test("fields from a sample object; bad JSON is refused plainly", () => {
  assert.deepEqual(X.fieldsFrom({ amount: 12, paid: true }), { fields: { amount: { type: "number", description: "like 12" }, paid: { type: "boolean", description: "like true" } }, required: ["amount", "paid"] })
  assert.match(String(X.fieldsFrom("{not json")), /JSON object/)
})

test("the state migration works from either starting point: the original agents_tool, or 7212a08's with a state column", async () => {
  const { DatabaseSync } = await import("node:sqlite")
  const edited = X.CUSTOM_MIGRATION.replace("tested_at TEXT, test_result TEXT,", "tested_at TEXT, test_result TEXT, state TEXT NOT NULL DEFAULT 'waiting',")
  assert.notEqual(edited, X.CUSTOM_MIGRATION)
  for (const create of [X.CUSTOM_MIGRATION, edited]) {
    const d = new DatabaseSync(":memory:")
    d.exec(create)
    d.exec(X.CUSTOM_STATE_MIGRATION) // never "duplicate column"
    d.exec(X.CUSTOM_STATE_MIGRATION) // and safe to meet twice
    d.prepare("INSERT INTO agents_tool (id, name, description, url, method, fields, required, version, created_at, updated_at) VALUES ('t1', 'x', 'd', 'https://a.example', 'POST', '{}', '[]', 1, '', '')").run()
    d.prepare("INSERT INTO agents_tool_state (tool, state, version, at) VALUES ('t1', 'live', 1, '')").run()
    const row = d.prepare("SELECT COALESCE(s.state, 'waiting') AS state FROM agents_tool t LEFT JOIN agents_tool_state s ON s.tool = t.id AND s.version = t.version WHERE t.id = 't1'").get() as { state: string }
    assert.equal(row.state, "live")
    d.close()
  }
})

test("the agents migrations keep the original create, a no-op slot, then the state table, in that order", async () => {
  const { MIGRATIONS } = await import("../store")
  const i = MIGRATIONS.indexOf(X.CUSTOM_MIGRATION)
  assert.ok(i > 0)
  assert.deepEqual(MIGRATIONS.slice(i, i + 3), [X.CUSTOM_MIGRATION, "SELECT 1", X.CUSTOM_STATE_MIGRATION])
})

test("keys that cannot be kept: a plain line with no setting name, and the crash log hears of it (P168)", async () => {
  const C = await import("./custom")
  const log = await import("@/server/crashlog")
  const before = log.read().entries.length
  const said = C.keysDown(Date.now() + 11 * 60_000)
  assert.equal(said, "Keys can't be saved right now. We've been told.")
  assert.ok(!/TOOLS_KEY|server|env/i.test(said))
  assert.ok(log.read().entries.length > before, "one crash-log line")
  const n = log.read().entries.length
  C.keysDown(Date.now() + 11 * 60_000 + 1000) // again at once: not noted again
  assert.equal(log.read().entries.length, n)
  if (!C.canSeal()) { assert.throws(() => C.seal("x"), (e: Error) => e.message === said) }
})
