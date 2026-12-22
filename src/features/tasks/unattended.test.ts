// A8: what an AI agent's runs the person did not start never do alone: more than BULK_MAX changes, a forward outside the
// person's own addresses; and a card nobody answers in a day is skipped, never approved. A run the person started is unchanged.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "tasks-unattended-"))
await (await import("@/test-stubs")).offline()
const { migrate, db } = await import("@/server/db")
const tasks = await import("./server")
const rules = await import("./rules")
const conns = (await import("@/features/connections/server")).default
const needs = await import("@/features/needs/server")
const activity = (await import("@/features/activity/server")).default
const { RUN_HEADER } = await import("@/server/runs")
migrate("tasks", tasks.default.migrations!); migrate("connections", conns.migrations!); migrate("needs", needs.default.migrations!); migrate("activity", activity.migrations!)
const link = (auth: string, slug: string, account: string) => db.prepare(`INSERT INTO connections_link (auth_id, slug, service_id, app, script_id, status, account, auth_type, updated_at, connected_at, access)
  VALUES (?, ?, 's', ?, ?, 'ok', ?, '', '', '', NULL)`).run(auth, slug, slug, `script-${slug}`, account)
link("g1", "gmail", "me@acme.com"); link("s1", "sheets", "")

const ran: { action: string; input: unknown }[] = []
tasks.catalogForTest({
  find: (app, key) => ({ a: { key, name: key.replace(/_/g, " "), version: "1", type: "action" } as never, name: app, icon: null, serviceId: "svc" }),
  inputs: () => ({ schema: { properties: {}, required: [] }, labels: {} }),
  run: async (_sid, action, input) => { ran.push({ action, input }); return { ok: true } },
})
// the person's own Settings let every change and forward go alone: only the new rule can hold them back
tasks.settingsForTest({ actKindOf: (k, o) => (/^(Get|List)/.test(k) ? "read" : /^Forward/.test(k) ? (o?.toSelf ? "to_you" : "outside") : "change"), actsAlone: () => true })

const by = { name: "Sales", kind: "agent" as const }
const start = (owner: string, run: string, unattended: boolean) => tasks.actionTools(owner, { by, apps: ["sheets", "gmail"], unattended, run })
const call = async (owner: string, run: string, action: string, inputs: unknown) =>
  (await (await tasks.default.hooks!.request(`/a/${owner}/run_action`, { method: "POST", headers: { "content-type": "application/json", [RUN_HEADER]: run }, body: JSON.stringify({ app: action.startsWith("Forward") ? "gmail" : "sheets", action, inputs, summary: action }) })).json()) as { status?: string; why?: string; need?: string }
const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `row ${i}`, qty: i }))

test("rowsIn counts a list of rows once, not the cells inside a row", () => {
  assert.equal(rules.rowsIn({ rows: rows(50) }), 50)
  assert.equal(rules.rowsIn({ values: [["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l"]] }), 1)
  assert.equal(rules.rowsIn({ ids: Array.from({ length: 12 }, (_, i) => `id${i}`) }), 12)
  assert.equal(rules.rowsIn({ columns: Array.from({ length: 12 }, (_, i) => `c${i}`) }), 0)
  assert.equal(rules.rowsIn({ data: { batch: rows(11) } }), 11)
  assert.equal(rules.rowsIn({ rows: JSON.stringify(rows(30)) }), 30)
  assert.equal(rules.rowsIn({ name: "x" }), 0)
})

test("a scheduled run changing 50 rows in one call asks first; the same by Run now runs alone", async () => {
  start("a-bulk", "agent-run-101", true)
  const asked = await call("a-bulk", "agent-run-101", "Batch_Update_Rows", { rows: rows(50) })
  assert.equal(asked.status, "waiting_for_approval"); assert.match(asked.why ?? "", /not started by the person/)
  const card = needs.openNeedsOf("tasks").find(n => n.id === asked.need)
  assert.ok(card); assert.equal(ran.length, 0)
  assert.match(String(db.prepare("SELECT detail FROM needs_item WHERE id = ?").get(String(asked.need))?.detail ?? ""), /50 items at once/)
  // the person's own Run now: the same call goes on its own
  start("a-bulk", "agent-run-102", false)
  const alone = await call("a-bulk", "agent-run-102", "Batch_Update_Rows", { rows: rows(50) })
  assert.equal(alone.status, "done"); assert.equal(ran.length, 1)
})

test("the 11th single-row change of one action in an unattended run asks; Run now's 11th does not", async () => {
  ran.length = 0
  start("a-count", "agent-run-201", true)
  for (let i = 1; i <= 10; i++) assert.equal((await call("a-count", "agent-run-201", "Update_Row", { row: i })).status, "done", `change ${i}`)
  assert.equal((await call("a-count", "agent-run-201", "Update_Row", { row: 11 })).status, "waiting_for_approval")
  assert.equal(ran.length, 10)
  // another action has its own count
  assert.equal((await call("a-count", "agent-run-201", "Add_Row", { row: 1 })).status, "done")
  // a run the person started never counts
  start("a-count", "agent-run-202", false)
  for (let i = 1; i <= 12; i++) assert.equal((await call("a-count", "agent-run-202", "Update_Row", { row: i })).status, "done", `Run now ${i}`)
  // a Run now beside a scheduled run of the same agent does not change what the scheduled run is
  start("a-count", "agent-run-203", true)
  start("a-count", "agent-run-204", false)
  assert.equal((await call("a-count", "agent-run-203", "Batch_Update_Rows", { rows: rows(11) })).status, "waiting_for_approval")
})

test("a forward outside the person's own addresses asks in an unattended run; to themselves, or a Run now, does not", async () => {
  ran.length = 0
  start("a-fwd", "agent-run-301", true)
  const out = await call("a-fwd", "agent-run-301", "Forward_Email", { to: "stranger@elsewhere.com", messageId: "m1" })
  assert.equal(out.status, "waiting_for_approval"); assert.match(out.why ?? "", /forwards outside/); assert.equal(ran.length, 0)
  assert.equal((await call("a-fwd", "agent-run-301", "Forward_Email", { to: "me@acme.com", messageId: "m2" })).status, "done")
  assert.equal((await call("a-fwd", "agent-run-301", "Forward_Email", { to: "colleague@acme.com", messageId: "m3" })).status, "done", "a colleague on the company's own domain is inside")
  start("a-fwd", "agent-run-302", false)
  assert.equal((await call("a-fwd", "agent-run-302", "Forward_Email", { to: "stranger@elsewhere.com", messageId: "m4" })).status, "done", "a run the person started is unchanged")
})

const own = new Set(["me@gmail.com", "me@acme.com"])
test("a free mail domain is never 'the same domain'; no address to read counts as outside", () => {
    assert.equal(rules.forwardsOutside(["me@gmail.com"], own), false)
  assert.equal(rules.forwardsOutside(["other@gmail.com"], own), true)
  assert.equal(rules.forwardsOutside(["x@acme.com", "Me <me@gmail.com>"], own), false)
  assert.equal(rules.forwardsOutside(["x@acme.com", "y@evil.com"], own), true)
  assert.equal(rules.forwardsOutside(["#general"], own), true)
  assert.equal(rules.isForward("Forward_Email"), true); assert.equal(rules.isForward("Send_Email"), false)
  for (const k of ["Create_Forwarding_Address", "Enable_Auto_Forwarding", "Create_Forward_Draft"]) assert.equal(rules.isForward(k), false, k)
  // a second @ or a quoted address with another domain after it is outside; so is any text that is not an address
  for (const r of ["me@acme.com@evil.com", '"me@acme.com"@evil.com', "me@acme.com evil@evil.com", "me@acme.com, #general", "Me <me@acme.com>@evil.com"]) assert.equal(rules.forwardsOutside([r], own), true, r)
  assert.equal(rules.forwardsOutside(["Me <me@acme.com>", "me@gmail.com, x@acme.com"], own), false)
  for (const d of ["yahoo.co.in", "outlook.in", "rediffmail.com", "web.de", "qq.com", "hey.com"]) assert.equal(rules.forwardsOutside([`x@${d}`], new Set([`me@${d}`, "me@acme.com"])), true, `${d} is not a shared domain`)
})

test("a card left a day is skipped: never approved, never sent; a fresh one, a Run now's and a person-started one stay", async () => {
  ran.length = 0
  start("a-late", "agent-run-401", true)
  const old = await call("a-late", "agent-run-401", "Forward_Email", { to: "stranger@elsewhere.com", messageId: "x" })
  const fresh = await call("a-late", "agent-run-401", "Forward_Email", { to: "stranger@elsewhere.com", messageId: "y" })
  start("a-late", "agent-run-402", false)
  tasks.settingsForTest({ actKindOf: k => (/^Forward/.test(k) ? "outside" : "delete"), actsAlone: () => false }) // a delete always asks, Run now or not
  const byHand = await call("a-late", "agent-run-402", "Delete_Row", { row: 1 })
  assert.equal(byHand.status, "waiting_for_approval")
  const row = (need?: string) => db.prepare("SELECT id, status, unattended FROM tasks_task WHERE need_id = ?").get(String(need)) as { id: number; status: string; unattended: number }
  assert.equal(row(old.need).unattended, 1); assert.equal(row(byHand.need).unattended, 0)
  const longAgo = new Date(Date.now() - 25 * 3_600_000).toISOString()
  db.prepare("UPDATE tasks_task SET created_at = ?, asked_at = ? WHERE need_id IN (?, ?)").run(longAgo, longAgo, String(old.need), String(byHand.need))
  assert.equal(tasks.NO_ANSWER_HOURS, 24)
  const skipped = tasks.skipUnanswered("a-late")
  assert.equal(skipped.length, 1)
  assert.equal(row(old.need).status, "cancelled")
  assert.equal(needs.openNeedsOf("tasks").some(n => n.id === old.need), false, "its Needs you item is closed")
  assert.equal(row(fresh.need).status, "needs", "under a day stays")
  assert.equal(row(byHand.need).status, "needs", "a card from a run the person started stays")
  assert.deepEqual(ran, [], "nothing was sent or changed")
  assert.deepEqual(tasks.skipUnanswered("a-late"), [], "once")
})

test("fail closed: an agent's call with no run entry is unattended, and its counts still sum", async () => {
  ran.length = 0
  tasks.settingsForTest({ actKindOf: (k, o) => (/^Forward/.test(k) ? (o?.toSelf ? "to_you" : "outside") : "change"), actsAlone: () => true })
  tasks.actionTools("a-nowhere", { by, apps: ["sheets"], unattended: false }) // the scope flag says attended; no run was registered
  const hdr = async (action: string, inputs: unknown, run?: string) => (await (await tasks.default.hooks!.request("/a/a-nowhere/run_action", { method: "POST", headers: { "content-type": "application/json", ...(run ? { [RUN_HEADER]: run } : {}) }, body: JSON.stringify({ app: "sheets", action, inputs, summary: action }) })).json()) as { status?: string }
  for (let i = 0; i < 10; i++) assert.equal((await hdr("Update_Row", { row: i })).status, "done")
  assert.equal((await hdr("Update_Row", { row: 11 })).status, "waiting_for_approval", "11 across calls, no header")
  assert.equal((await hdr("Batch_Update_Rows", { rows: rows(11) }, "agent-run-9999")).status, "waiting_for_approval", "a run key nothing registered is unattended too")
})

test("a run key is per workspace: another workspace's run with the same number does not share its entry or count", async () => {
  const W = await import("@/server/workspace")
  ran.length = 0
  const inWs = <T,>(id: string, fn: () => Promise<T>) => W.inWorkspace({ ...W.legacy(), id } as never, undefined as never, fn)
  await inWs("ws-one", async () => { start("a-ws", "agent-run-555", true); for (let i = 0; i < 10; i++) await call("a-ws", "agent-run-555", "Update_Row", { row: i }) })
  const other = await inWs("ws-two", async () => { start("a-ws", "agent-run-555", false); return call("a-ws", "agent-run-555", "Update_Row", { row: 99 }) })
  assert.equal(other.status, "done", "ws-two's attended run is its own")
  const back = await inWs("ws-one", () => call("a-ws", "agent-run-555", "Update_Row", { row: 11 }))
  assert.equal(back.status, "waiting_for_approval", "ws-one's count held")
})

test("held calls do not count; 30 single-row writes make one run's group of cards, 10 done, 20 held together", async () => {
  ran.length = 0
  start("a-grp", "agent-run-601", true)
  const out: { status?: string; need?: string }[] = []
  for (let i = 0; i < 30; i++) out.push(await call("a-grp", "agent-run-601", "Update_Row", { row: i }))
  assert.equal(out.filter(o => o.status === "done").length, 10); assert.equal(ran.length, 10)
  const held = out.filter(o => o.status === "waiting_for_approval")
  assert.equal(held.length, 20)
  const groups = new Set(held.map(h => String(db.prepare("SELECT group_key FROM needs_item WHERE id = ?").get(String(h.need))?.group_key)))
  assert.deepEqual([...groups], ["agent-run-601"], "all in the run's one group")
})

test("the day restarts when a card is reopened", async () => {
  tasks.settingsForTest({ actKindOf: k => (/^Forward/.test(k) ? "outside" : "delete"), actsAlone: () => false })
  start("a-reopen", "agent-run-701", true)
  const r = await call("a-reopen", "agent-run-701", "Delete_Row", { row: 1 })
  const id = (db.prepare("SELECT id FROM tasks_task WHERE need_id = ?").get(String(r.need)) as { id: number }).id
  const longAgo = new Date(Date.now() - 30 * 3_600_000).toISOString()
  db.prepare("UPDATE tasks_task SET status = 'held', created_at = ?, asked_at = ? WHERE id = ?").run(longAgo, longAgo, id)
  const undo = await tasks.default.api!.request(`/${id}/undo`, { method: "POST" })
  assert.equal(undo.status, 200)
  assert.deepEqual(tasks.skipUnanswered("a-reopen"), [], "just reopened: a fresh day")
  db.prepare("UPDATE tasks_task SET asked_at = NULL WHERE id = ?").run(id)
  assert.equal(tasks.skipUnanswered("a-reopen").length, 1, "no asked_at: falls back to created_at")
})
