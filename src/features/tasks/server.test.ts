import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { CHIEF } from "@/lib/product"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "tasks-test-"))
await (await import("@/test-stubs")).offline() // viaSocket answers nothing in tests (test-guard: no real network)
const { migrate } = await import("@/server/db")
const tasks = await import("./server")
migrate("tasks", tasks.default.migrations!)
const call = async (url: string, body: unknown) => (await (await tasks.default.hooks!.request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json()) as Record<string, string>

test("an agent's tools point at its own routes", () => {
  const tools = tasks.actionTools("agent-1", { by: { name: "Sales", kind: "agent" }, apps: ["slack"] })
  assert.deepEqual(tools.map(t => t.name), ["app_actions", "action_inputs", "run_action", "run_code"])
  assert.ok(tools.every(t => t.url.endsWith(`/hooks/tasks/a/agent-1/${t.name}`)))
  assert.throws(() => tasks.actionTools("bad id/..", { by: { name: "X", kind: "agent" }, apps: [] }))
})

test("an agent is refused any app outside its own, before anything runs", async () => {
  tasks.actionTools("agent-1", { by: { name: "Sales", kind: "agent" }, apps: ["slack"] })
  for (const t of ["app_actions", "action_inputs", "run_action"]) {
    const r = await call(`/a/agent-1/${t}`, { app: "gmail", action: "Send_Email", inputs: {}, summary: "x" })
    assert.match(r.error, /Sales may not use gmail\. It can use: slack/, t)
  }
  assert.match((await call("/a/nobody/run_action", { app: "slack" })).error, /no apps/)
  assert.deepEqual(tasks.tasksBy("agent-1", "2000-01-01T00:00:00Z"), [])
})

test("recentTasks: Chief's own work, newest first, apart from an agent's", async () => {
  const { db } = await import("@/server/db")
  const add = (title: string, owner: string | null) => db.prepare("INSERT INTO tasks_task (kind, title, app_name, action_name, status, by, created_at, owner) VALUES ('action', ?, 'Gmail', 'Search Email', 'done', 'x', ?, ?)").run(title, new Date().toISOString(), owner)
  add("Read my unread mail", null); add("Agent read", "agent-1"); add("Read my unread mail again", null)
  assert.deepEqual(tasks.recentTasks("chief").map(t => t.title), ["Read my unread mail again", "Read my unread mail"])
  assert.deepEqual(tasks.recentTasks("agent-1").map(t => [t.title, t.app, t.action]), [["Agent read", "Gmail", "Search Email"]])
  assert.equal(tasks.recentTasks("chief", 1).length, 1)
})

test("an agent's action uses a connection limited to it; Chief and other agents do not", async () => {
  const { db, migrate: m } = await import("@/server/db")
  const conns = (await import("@/features/connections/server")).default
  m("connections", conns.migrations!)
  const link = (auth: string, slug: string, script: string, access: string[] | null) => db.prepare(`INSERT INTO connections_link (auth_id, slug, service_id, app, script_id, status, account, auth_type, updated_at, connected_at, access)
    VALUES (?, ?, 's', ?, ?, 'ok', '', '', '', '', ?)`).run(auth, slug, slug, script, access ? JSON.stringify(access) : null)
  link("a1", "slack", "script-everyone", null); link("a2", "slack", "script-agent-1", ["agent-1"]); link("a3", "hubspot", "script-hub-agent-1", ["agent-1"])
  assert.equal(await tasks.scriptOf("slack", "agent-1"), "script-agent-1")
  assert.equal(await tasks.scriptOf("slack", "agent-2"), "script-everyone")
  assert.equal(await tasks.scriptOf("slack", null), "script-everyone")
  assert.equal(await tasks.scriptOf("hubspot", "agent-1"), "script-hub-agent-1")
  assert.equal(await tasks.scriptOf("hubspot", "agent-2"), null)
  assert.equal(await tasks.scriptOf("hubspot", null), null)
})

test("forgetOwner: an agent's waiting work is cancelled and its Needs you item closed; history stays", async () => {
  const { db } = await import("@/server/db")
  const { migrate: m } = await import("@/server/db")
  const needs = await import("@/features/needs/server")
  const activity = (await import("@/features/activity/server")).default
  m("activity", activity.migrations!); m("needs", needs.default.migrations!)
  const need = needs.openNeed({ feature: "tasks", kind: "action", title: "Email Ravi", choices: [{ id: "approve", label: "Approve" }] })
  const add = (status: string, needId: string | null) => Number(db.prepare("INSERT INTO tasks_task (kind, title, status, by, created_at, owner, need_id) VALUES ('action', ?, ?, 'Sales', ?, 'agent-9', ?)").run(`t-${status}`, status, new Date().toISOString(), needId).lastInsertRowid)
  const waiting = add("needs", need), later = add("scheduled", null), done = add("done", null)
  tasks.actionTools("agent-9", { by: { name: "Sales", kind: "agent" }, apps: ["gmail"] })
  assert.equal(tasks.forgetOwner("agent-9"), 2)
  const status = (id: number) => (db.prepare("SELECT status FROM tasks_task WHERE id = ?").get(id) as { status: string }).status
  assert.deepEqual([status(waiting), status(later), status(done)], ["cancelled", "cancelled", "done"])
  assert.deepEqual(needs.openNeedsOf("tasks").filter(n => n.id === need), [])
  assert.match((await call("/a/agent-9/run_action", { app: "gmail" })).error, /no apps/) // its scope is gone
  assert.equal(tasks.forgetOwner("agent-9"), 0)
})

test("a later ask goes through askAI: the answer lands on the task, its cost is reported as Chief's Task", async () => {
  const { db } = await import("@/server/db")
  const { onUsage } = await import("@/server/ai")
  const activity = (await import("@/features/activity/server")).default
  const { migrate: m } = await import("@/server/db"); m("activity", activity.migrations!)
  const id = Number(db.prepare("INSERT INTO tasks_task (kind, title, ask, status, run_at, by, created_at) VALUES ('ask', 'Summarise my mail', 'Summarise my unread mail', 'running', ?, 'Chief', ?)").run(new Date().toISOString(), new Date().toISOString()).lastInsertRowid)
  const seen: { by: { name: string }; what: string; cost?: number }[] = []
  const off = onUsage(e => seen.push({ by: e.by, what: e.what, cost: e.usage.cost }))
  let hear: ((e: import("@/server/ai").LiveEvent) => void) | undefined
  let sentTools = -1
  await tasks.runAskForTest(id, {
    listen: async (_t, cb) => { hear = cb; return () => {} },
    send: async p => { sentTools = (p.tools ?? []).length; setTimeout(() => hear?.({ success: true, message_id: "m1", response: { data: { content: "Three unread: two receipts and a note.", message_id: "m1", model: "x" }, usage: { cost: 0.002 } } }), 5); return { threadId: p.threadId!, messageId: "m1" } },
    history: async () => ({ messages: [] }),
    sleep: () => new Promise(r => setTimeout(r, 5)),
  })
  off()
  const row = db.prepare("SELECT status, result FROM tasks_task WHERE id = ?").get(id) as { status: string; result: string }
  assert.deepEqual({ ...row }, { status: "done", result: "Three unread: two receipts and a note." })
  assert.deepEqual(seen, [{ by: { name: CHIEF, kind: "chief" }, what: "Task", cost: 0.002 }])
  assert.ok(sentTools >= 0 && sentTools <= 20, `Captain's toolbox, never every lent tool (${sentTools})`)
})

test("autonomy and credits go through Settings when it is there, and change nothing when it is not", async () => {
  const { db } = await import("@/server/db")
  const { migrate: m } = await import("@/server/db")
  const conns = (await import("@/features/connections/server")).default
  m("connections", conns.migrations!)
  db.prepare(`INSERT INTO connections_link (auth_id, slug, service_id, app, script_id, status, account, auth_type, updated_at, connected_at) VALUES ('own', 'gmail', 's', 'Gmail', 'x', 'ok', 'me@acme.com', '', '', '')`).run()
  const kind = (key: string, o?: { toSelf?: boolean }) => (key.startsWith("Get") ? "read" : key.startsWith("Send") ? (o?.toSelf ? "to_you" : "outside") : "change")
  const charged: unknown[] = []
  tasks.settingsForTest({ actKindOf: kind, actsAlone: (owner, k) => owner === "chief" && k === "to_you", charge: c => { charged.push(c); return 1 } })
  assert.equal(await tasks.doesAlone(null, "Send_Email", "me@acme.com"), true) // to the person's own account: their setting allows it
  assert.equal(await tasks.doesAlone(null, "Send_Email", "ravi@other.com"), false) // outside: asks
  assert.equal(await tasks.doesAlone(null, "Send_Email", "me@acme.com, ravi@other.com"), false) // not all to self: asks
  assert.equal(await tasks.doesAlone("agent-1", "Send_Email", "me@acme.com"), false) // another owner's rule
  await tasks.chargeRunForTest({ action: "Send_Email", action_name: "Send Email", by_json: null, app_name: "Gmail" })
  await tasks.chargeRunForTest({ action: "Get_Message", action_name: "Get Message", by_json: JSON.stringify({ name: "Sales", kind: "agent" }) })
  assert.deepEqual(charged, [{ by: { name: CHIEF, kind: "chief" }, what: "Send Email", action: "change", app: "Gmail" }, { by: { name: "Sales", kind: "agent" }, what: "Get Message", action: "read" }])
  tasks.settingsForTest(null)
  assert.equal(await tasks.doesAlone(null, "Send_Email", "me@acme.com"), false) // no Settings: every change asks
  await tasks.chargeRunForTest({ action: "Send_Email", action_name: "Send Email", by_json: null })
  assert.equal(charged.length, 2)
})

test("times use the workspace's zone from Settings, else the fallback", async () => {
  const { TZ, timeIn } = await import("./rules")
  tasks.settingsForTest({ workspaceTz: () => "America/New_York" })
  assert.equal(tasks.zone(), "America/New_York")
  assert.match(String(await tasks.default.live!()), /\(America\/New_York\)/) // the time is a live line (under "This message"), not in the prompt
  assert.doesNotMatch(String(await tasks.default.prompt!()), /America\/New_York/)
  assert.equal(timeIn("2026-11-12T14:00:00Z", tasks.zone()), timeIn("2026-11-12T09:00:00Z", "UTC")) // 9:00 in New York
  tasks.settingsForTest(null)
  assert.equal(tasks.zone(), TZ)
})

test("out of credits: a scheduled task fails with the reason and nothing runs", async () => {
  const { db } = await import("@/server/db")
  const { onGate } = await import("@/server/ai")
  const off = onGate(() => "You are out of credits. Add more on Settings.")
  try {
    const at = new Date(Date.now() - 1000).toISOString()
    const id = Number(db.prepare("INSERT INTO tasks_task (kind, title, app, app_name, action, version, input, status, run_at, by, created_at) VALUES ('action', 'Send the report', 'gmail', 'Gmail', 'Send_Email', 'v1', '{}', 'scheduled', ?, 'Chief', ?)").run(at, at).lastInsertRowid)
    await tasks.default.tick!()
    const r = db.prepare("SELECT status, result FROM tasks_task WHERE id = ?").get(id) as { status: string; result: string }
    assert.deepEqual({ ...r }, { status: "failed", result: "You are out of credits. Add more on Settings." })
  } finally { off() }
})

test("a later ask without chat files under the chat its call came from (the header Chief's message sets)", async () => {
  const { db } = await import("@/server/db")
  const at = new Date(Date.now() + 3600_000).toISOString()
  const ask = async (body: unknown, chat?: string) => (await (await tasks.default.hooks!.request("/ask_later", { method: "POST", headers: { "content-type": "application/json", ...(chat ? { "x-50agents-chat": chat } : {}) }, body: JSON.stringify(body) })).json()) as { id: number }
  const chatOf = (id: number) => (db.prepare("SELECT chat FROM tasks_task WHERE id = ?").get(id) as { chat: string | null }).chat
  assert.equal(chatOf((await ask({ ask: "Remind me", at }, "chief-smoke1700000000abcd")).id), "chief-smoke1700000000abcd")
  assert.equal(chatOf((await ask({ ask: "Remind me", at, chat: "chief-Real12345678" }, "chief-smoke1700000000abcd")).id), "chief-Real12345678", "Chief's own field wins")
  assert.equal(chatOf((await ask({ ask: "Remind me", at }, "not a chat")).id), null, "a header in the wrong shape is ignored")
  db.prepare("DELETE FROM tasks_task WHERE kind = 'ask' AND ask = 'Remind me'").run()
})

test("asks first: Settings' actKindOf decides when it is there (unsure and errors ask); else Tasks' own rule, as strict (P17)", () => {
  tasks.settingsForTest(null)
  for (const k of ["Find_Or_Create_Record", "Find_or_Create_Data_Source_Item", "Send_Email"]) assert.equal(tasks.asks(k), true, k)
  assert.equal(tasks.asks("Search_Email_Messages"), false)
  tasks.settingsForTest({ actKindOf: k => (k === "Odd_Thing" ? "unsure" : k.startsWith("Find_Or_Create") ? "change" : k.startsWith("Search") ? "read" : k === "Boom" ? (() => { throw new Error("x") })() : "change") })
  assert.equal(tasks.asks("Find_Or_Create_Record"), true)
  assert.equal(tasks.asks("Odd_Thing"), true, "unsure asks")
  assert.equal(tasks.asks("Boom"), true, "a Settings error asks")
  assert.equal(tasks.asks("Search_Email_Messages"), false)
  tasks.settingsForTest(null)
})

test("out of credits: run_action says so first, before checking the app, its connection or its fields (P23)", async () => {
  const { onGate } = await import("@/server/ai")
  const off = onGate(() => "You are out of credits. Add more on Settings.")
  try {
    const r = await call("/run_action", { app: "not-a-connected-app", action: "Send_Email", inputs: {}, summary: "x" }) as unknown as { ok: boolean; next: string; status?: string }
    assert.deepEqual({ ok: r.ok, next: r.next, status: r.status }, { ok: false, next: "You are out of credits. Add more on Settings.", status: undefined })
  } finally { off() }
})

test("out of credits: an agent's run_action says so first too, even with no scope set (P23)", async () => {
  const { onGate } = await import("@/server/ai")
  const off = onGate(() => "You are out of credits. Add more on Settings.")
  try {
    const r = await call("/a/agent-unknown-xyz/run_action", { app: "slack", action: "Send_Message", inputs: {}, summary: "x" }) as unknown as { ok: boolean; next: string }
    assert.deepEqual([r.ok, r.next], [false, "You are out of credits. Add more on Settings."])
  } finally { off() }
})

test("write access: Captain's and Care's changes run alone; money, access, outside sends and unsure still ask; AI agents keep asking; no Settings asks", () => {
  const chief = { name: CHIEF, kind: "chief" as const }, care = { name: "Care", kind: "care" as const }, agent = { name: "Sales", kind: "agent" as const }
  tasks.settingsForTest({ actKindOf: (k, o) => (k.startsWith("Send") ? (o?.toSelf ? "to_you" : "outside") : k.startsWith("Create_Payment") ? "money" : k.startsWith("Share") ? "access" : k === "Odd_Thing" ? "unsure" : k.startsWith("Delete") ? "delete" : "change") })
  for (const k of ["Modify_Email_Labels", "Delete_Row", "Create_Spreadsheet"]) { assert.equal(tasks.writesAlone(chief, k), true, k); assert.equal(tasks.writesAlone(care, k), true, k) }
  assert.equal(tasks.writesAlone(chief, "Send_Email", true), true, "a send to the person's own account is not outside")
  for (const k of ["Send_Email", "Send_Channel_Message"]) { assert.equal(tasks.writesAlone(chief, k), false, `${k}: outside sends ask`); assert.equal(tasks.writesAlone(care, k), false, k) }
  for (const k of ["Create_Payment_Intent", "Share_File", "Odd_Thing"]) assert.equal(tasks.writesAlone(chief, k), false, k)
  assert.equal(tasks.writesAlone(agent, "Modify_Email_Labels"), false, "an AI agent's own runs keep their approvals")
  tasks.settingsForTest(null)
  assert.equal(tasks.writesAlone(chief, "Modify_Email_Labels"), false, "without Settings nothing can be placed, so it asks")
})

test("boardPage: one column a page, newest first, with every column's count for the search", async () => {
  const { db } = await import("@/server/db")
  const old = new Date(Date.now() - 10 * 864e5).toISOString(), at = new Date().toISOString()
  const add = (title: string, status: string, when = at, runAt: string | null = null) => Number(db.prepare("INSERT INTO tasks_task (kind, title, status, run_at, by, created_at, done_at, asks) VALUES ('action', ?, ?, ?, 'x', ?, ?, 1)").run(title, status, runAt, when, when).lastInsertRowid)
  for (let i = 0; i < 5; i++) add(`Pagetest done ${i}`, "done")
  add("Pagetest failed now", "failed"); add("Pagetest failed long ago", "failed", old)
  add("Pagetest later", "scheduled", at, "2099-01-02T00:00:00Z"); add("Pagetest sooner", "scheduled", at, "2099-01-01T00:00:00Z"); add("Pagetest running", "running")
  const p1 = tasks.boardPage("done", "pagetest", null, 4)
  assert.deepEqual(p1.counts, { next: 3, failed: 1, done: 6 })
  assert.deepEqual(p1.rows.map(r => r.title), ["Pagetest failed long ago", "Pagetest done 4", "Pagetest done 3", "Pagetest done 2"])
  const p2 = tasks.boardPage("done", "pagetest", p1.next, 4)
  assert.deepEqual(p2.rows.map(r => r.title), ["Pagetest done 1", "Pagetest done 0"])
  assert.equal(p2.next, null)
  assert.deepEqual(tasks.boardPage("next", "pagetest", null, 1).rows.map(r => r.title), ["Pagetest running", "Pagetest sooner", "Pagetest later"])
  assert.deepEqual(tasks.boardPage("failed", "PAGETEST FAILED NOW", null, 30).counts, { next: 0, failed: 1, done: 0 })
  assert.equal(tasks.boardPage("done", "100%", null, 30).rows.length, 0) // % is a letter, not "anything"
})

test("a read's other pages come from the answer just kept, not a second run (10 minutes)", () => {
  const k = tasks.readKey("script-1", "Search_Email_Messages", '{"q":"is:unread"}')
  assert.equal(tasks.keptRead(k), null)
  tasks.keepRead(k, { emails: [1, 2, 3] }, undefined, 1_000)
  assert.deepEqual(tasks.keptRead(k, 1_000 + 60_000)?.result, { emails: [1, 2, 3] })
  assert.equal(tasks.keptRead(k, 1_000 + tasks.READ_KEEP_MS + 1), null)
  assert.notEqual(tasks.readKey("script-1", "Search_Email_Messages", '{"q":"other"}'), k)
})

test("kept reads never grow past their cap and drop the expired ones", () => {
  for (let i = 0; i < tasks.READ_KEEP_MAX + 50; i++) tasks.keepRead(`k${i}`, i, undefined, 5_000_000)
  assert.equal(tasks.keptReads(), tasks.READ_KEEP_MAX)
  assert.equal(tasks.keptRead("k0", 5_000_000), null) // the oldest went first
  tasks.keepRead("fresh", 1, undefined, 5_000_000 + tasks.READ_KEEP_MS + 1)
  assert.equal(tasks.keptReads(), 1) // every expired one is gone
})

test("run_code: the code is data, built over data only; no escape to viaSocket's context or credentials; a time limit", async () => {
  const ctx = { by: { name: "Counter", kind: "agent" as const }, owner: "agent-rc", apps: ["gmail"] }
  assert.match(String((await tasks.runCodeFor(ctx, { code: "return 1" }, async () => 0) as { error: string }).error), /no read to work on/)
  tasks.keepLastReadForTest("agent-rc", { script: "script-g", app: "Gmail", action: "Search_Email_Messages", result: { emails: [{ subject: "Invoice 1" }, { subject: "Hi" }, { subject: "invoice 2" }] }, at: Date.now() })
  let seen: { script: string; code: string; input: Record<string, unknown> } | null = null
  // the fixed runner run the way viaSocket runs code: an async function with context in scope, in a sandbox of its own whose
  // global has fetch and axios (as viaSocket's has), and a context carrying credentials
  const run = async (script: string, code: string, input: Record<string, unknown>) => {
    seen = { script, code, input }
    const vm = await import("node:vm")
    return vm.runInNewContext(`(async (context) => { ${code} })(ctx)`, { ctx: { inputData: input, authData: { access_token: "SECRET-TOKEN" } }, fetch: () => "network!", actualAxios: {}, https: {} })
  }
  const plain = (x: unknown) => JSON.parse(JSON.stringify(x ?? null))
  const r = await tasks.runCodeFor(ctx, { code: "return data.emails.filter(e => /invoice/i.test(e.subject)).length" }, run) as { ok: boolean; answer: unknown; on: string }
  assert.deepEqual([r.ok, r.answer], [true, 2])
  assert.equal(seen!.script, "script-g")
  assert.equal(seen!.code, tasks.RUNNER) // the runner is fixed text: the agent's code is never in it
  assert.equal(seen!.input.code, "return data.emails.filter(e => /invoice/i.test(e.subject)).length")
  // the reviewer's escape: in the old wrapper it closed the function and returned the real context; now it is a syntax error
  const esc = await tasks.runCodeFor(ctx, { code: "return data })(context); (async function(){" }, run) as { ok: boolean; error?: string; answer?: unknown }
  assert.equal(esc.ok, false)
  assert.doesNotMatch(JSON.stringify(esc), /SECRET-TOKEN/)
  // nothing of the context, credentials or network is in reach, by name or through the global object
  const peek = await tasks.runCodeFor(ctx, { code: "const g = Function('return this')(); return [typeof context, typeof authData, typeof fetch, typeof g.fetch, typeof g.actualAxios, typeof g.https, typeof g.ctx]" }, run) as { answer: unknown }
  assert.deepEqual(plain(peek.answer), ["undefined", "undefined", "undefined", "undefined", "undefined", "undefined", "object"])
  const token = await tasks.runCodeFor(ctx, { code: "const g = Function('return this')(); return JSON.stringify(g.ctx)" }, run) as { answer: unknown }
  assert.doesNotMatch(String(token.answer), /SECRET-TOKEN/) // the credentials were taken off the context before the code ran
  assert.match(String((await tasks.runCodeFor(ctx, { code: "" }, run) as { error: string }).error), /Give code/)
  assert.match(String((await tasks.runCodeFor(ctx, { code: "throw new Error('boom')" }, async () => { throw new Error("boom") }) as { error: string }).error), /The code failed: boom/)
  assert.match(String((await tasks.runCodeFor(ctx, { code: "return 1" }, () => new Promise(() => {}), 50) as { error: string }).error), /took longer than/)
})

test("shapeOf says an answer's keys, and for a list its length and an item's keys", () => {
  assert.equal(tasks.shapeOf({ emails: [{ id: "1", subject: "a" }], totalResults: 75, nextPageToken: "x" }), "emails: a list of 1 (each with id, subject); totalResults: number; nextPageToken: string")
  assert.equal(tasks.shapeOf([1, 2]), "a list of 2")
})

test("stage 8 A: a send's view carries its message; its text edited as plain text goes back into html as lines", async () => {
  const { db } = await import("@/server/db")
  const later = new Date(Date.now() + 86_400_000).toISOString()
  const add = () => Number(db.prepare(`INSERT INTO tasks_task (kind, title, app, app_name, action, action_name, input, labels, to_whom, status, run_at, by, created_at, asks)
    VALUES ('action', 'Reply to Ana', 'gmail', 'Gmail', 'Reply_To_Thread', 'Reply To Thread', ?, '{}', 'ana@example.com', 'needs', ?, 'x', ?, 1)`)
    .run(JSON.stringify({ threadId: "t1", html: "<p>Hi Ana</p>" }), later, new Date().toISOString()).lastInsertRowid)
  const id = add()
  const v = await (await tasks.default.api!.request(`/${id}`)).json() as { message: { to: string; text: string; hidden: string[] } }
  assert.deepEqual([v.message.to, v.message.text, v.message.hidden], ["ana@example.com", "Hi Ana", ["threadId"]])
  const payload = { taskId: id }
  await tasks.default.onNeed!({ id: "n1", kind: "action", choice: "approve", fields: { html: "Hi Ana,\npaid <today>" }, payload })
  assert.equal(JSON.parse((db.prepare("SELECT input FROM tasks_task WHERE id = ?").get(id) as { input: string }).input).html, "Hi Ana,<br>paid &lt;today&gt;")
  const same = add() // the text shown, sent back unchanged, leaves the html as it was
  await tasks.default.onNeed!({ id: "n2", kind: "action", choice: "approve", fields: { html: "Hi Ana" }, payload: { taskId: same } })
  assert.equal(JSON.parse((db.prepare("SELECT input FROM tasks_task WHERE id = ?").get(same) as { input: string }).input).html, "<p>Hi Ana</p>")
})

test("which account: the accounts come as a choices card to show as written (P93 follow-up)", () => {
  const r = tasks.whichAccount("Gmail", ["owner@example.com", "sales@acme.example"], "work")
  assert.equal(r.status, "which_account")
  const m = /```widget\n(.+)\n```/.exec(r.say)
  assert.ok(m, "a widget block in say")
  const card = JSON.parse(m![1])
  assert.equal(card.type, "choices")
  assert.deepEqual(card.props.options, ["owner@example.com", "sales@acme.example"])
  assert.match(r.say, /"work" matches none/)
  assert.doesNotMatch(r.say, /ask \(ask_person/)
  assert.equal(tasks.whichAccount("Gmail", ["a", "b", "c", "d", "e", "f"]).say.includes('"f"'), false, "at most 5 to tap")
})
