// Apps B4: the comment route (POST /:id/records/:rid/comment) and the thread's data (GET story?notes=1). A good comment, an empty
// one, 1,000 and 1,001 characters, a removed record, another app's record, a crew note in the same thread, the 50 an hour cap, and
// that a comment changes no record data. No model is called anywhere here.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "apps-b4-"))
let AS: typeof import("@/features/agents/server/store"), Apps: typeof import("../server"), S: typeof import("./store"), db: typeof import("@/server/db").db
import { check, type AppSpec } from "../spec"

before(async () => {
  const m = await import("@/server/db"); db = m.db
  AS = await import("@/features/agents/server/store"); m.migrate("agents", AS.MIGRATIONS)
  ;(await import("@/features/agents/server/deps")).depsForTest({})
  S = await import("./store"); m.migrate("apps", S.MIGRATIONS)
  const act = await import("@/features/activity/server"); m.migrate("activity", (act.default as { migrations: string[] }).migrations)
  Apps = await import("../server")
})

const SPEC: AppSpec = {
  lists: [{ key: "leads", name: "Leads", one: "Lead", title: "name", fields: [{ key: "name", label: "Name", type: "text" }, { key: "stage", label: "Stage", type: "choice", options: ["New", "Won"] }],
    record: [{ type: "comments", max: 20 }] }],
  screens: [{ key: "all", name: "All", parts: [{ type: "table", list: "leads", columns: ["name", "stage"] }] }],
  overview: [],
} as unknown as AppSpec

const YOU = { kind: "you", name: "You" } as const
const newApp = (name = "Shop") => AS.createAgent({ kind: "app", name, face: "sorter", job: name, apps: [], wake: { type: "manual" }, config: structuredClone(SPEC) as unknown as Record<string, unknown>, build: [] })
const api = () => Apps.default.api as { request: (u: string, init?: RequestInit) => Response | Promise<Response> }
const hooks = () => Apps.default.hooks as { request: (u: string, init?: RequestInit) => Response | Promise<Response> }
const comment = async (app: string, rid: number, body: unknown) => {
  const r = await api().request(`/${app}/records/${rid}/comment`, { method: "POST", headers: { "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) })
  return { status: r.status, body: await r.json() as Record<string, any> }
}
const thread = async (app: string, rid: number) => (await (await api().request(`/${app}/records/${rid}/story?notes=1`)).json()) as { id: number; by: { kind: string; name: string }; what: string; after: Record<string, any> | null; at: string }[]
const lead = (app: string, name = "Priya") => S.addRecord(app, "leads", { name }, YOU)

test("the spec with a comments block on the record layout passes check()", () => {
  assert.deepEqual(check(SPEC), [])
})

test("a good comment: stored as a note from the person, the shape crew notes use, text kept as text", async () => {
  const a = newApp(), r = lead(a.id)
  const before = JSON.stringify(S.getRecord(a.id, r.id)!.data), updated = S.getRecord(a.id, r.id)!.updatedAt
  const out = await comment(a.id, r.id, { text: "  Called her. <script>alert(1)</script> & more\nSecond line  " })
  assert.equal(out.status, 200); assert.equal(out.body.ok, true)
  const t = await thread(a.id, r.id)
  assert.equal(t.length, 1)
  assert.deepEqual([t[0].what, t[0].by], ["note", { kind: "you", name: "You" }])
  assert.deepEqual(t[0].after, { note: "Called her. <script>alert(1)</script> & more\nSecond line" }, "trimmed; kept as plain text, never HTML")
  assert.equal(JSON.stringify(S.getRecord(a.id, r.id)!.data), before, "the record's data is untouched")
  assert.equal(S.getRecord(a.id, r.id)!.updatedAt, updated)
  // control characters are dropped, a tab and new lines stay
  await comment(a.id, r.id, { text: "a\u0000b\u0007c\td‮" })
  assert.equal((await thread(a.id, r.id))[0].after!.note, "abc\td")
})

test("empty, missing and wrong-typed text are refused with a sentence", async () => {
  const a = newApp(), r = lead(a.id)
  for (const body of [{ text: "" }, { text: "   \n " }, {}, { text: 5 }, { text: null }, { text: ["x"] }, "not json", "null"]) {
    const out = await comment(a.id, r.id, body)
    assert.equal(out.status, 400, JSON.stringify(body)); assert.equal(out.body.error, "Write something first.")
  }
  assert.equal((await thread(a.id, r.id)).length, 0)
})

test("1,000 characters go in; 1,001 do not", async () => {
  const a = newApp(), r = lead(a.id)
  assert.equal((await comment(a.id, r.id, { text: "x".repeat(1000) })).status, 200)
  const over = await comment(a.id, r.id, { text: "x".repeat(1001) })
  assert.equal(over.status, 400); assert.match(over.body.error, /A comment holds at most 1,000 characters\. This one is 1,001\./)
  assert.equal((await comment(a.id, r.id, { text: `  ${"y".repeat(1000)}  ` })).status, 200, "the spaces around do not count")
  assert.equal((await thread(a.id, r.id)).length, 2)
})

test("a removed record, a record that is not there, another app's record and a non-app are refused", async () => {
  const a = newApp("Mine"), b = newApp("Other"), r = lead(a.id), rb = lead(b.id, "Other lead")
  S.removeRecord(a.id, r.id, YOU)
  const gone = await comment(a.id, r.id, { text: "hello" })
  assert.equal(gone.status, 404); assert.match(gone.body.error, /That record is gone/)
  S.restoreRecord(a.id, r.id, YOU)
  assert.equal((await comment(a.id, r.id, { text: "hello again" })).status, 200, "back from Undo it takes comments again")
  assert.equal((await comment(a.id, 999_999, { text: "x" })).status, 404)
  const wrong = await comment(a.id, rb.id, { text: "not yours" })
  assert.equal(wrong.status, 404, "another app's record id never takes a comment through this app")
  assert.equal((await thread(b.id, rb.id)).length, 0)
  const ghost = await comment("no-such-app", r.id, { text: "x" })
  assert.equal(ghost.status, 404); assert.equal(ghost.body.error, "No such app.")
  const member = AS.createAgent({ kind: "agent", name: "Closer", face: "closer", job: "x", apps: [], wake: { type: "manual" }, build: [], app: a.id })
  assert.equal((await comment(member.id, r.id, { text: "x" })).status, 404, "an agent that is not an app")
})

test("a crew note shows in the same thread, labelled by its member; only notes, newest first", async () => {
  const a = newApp(), r = lead(a.id)
  await comment(a.id, r.id, { text: "First, by a person" })
  S.noteOn(a.id, r.id, { kind: "agent", name: "Closer" }, "Followed up by email.", "need-1")
  S.changeRecord(a.id, r.id, { stage: "Won" }, YOU)
  S.noteOn(a.id, r.id, { kind: "chief", name: "Captain" }, "Asked for in this Captain chat.", null, "/chief/abc")
  await comment(a.id, r.id, { text: "Last, by a person" })
  const t = await thread(a.id, r.id)
  assert.deepEqual(t.map(c => c.what), ["note", "note", "note", "note"], "the stage change is not in the thread")
  assert.deepEqual(t.map(c => c.by.kind), ["you", "chief", "agent", "you"])
  assert.deepEqual(t.map(c => c.after!.note), ["Last, by a person", "Asked for in this Captain chat.", "Followed up by email.", "First, by a person"])
  assert.equal(t[2].by.name, "Closer"); assert.equal(t[2].after!.need, "need-1")
  assert.ok(t[0].id > t[1].id && t[1].id > t[2].id)
  // the full story (no notes=1) still has everything, so "What happened" without a comments block is as it was
  const all = (await (await api().request(`/${a.id}/records/${r.id}/story`)).json()) as { what: string }[]
  assert.ok(all.some(c => c.what === "changed") && all.filter(c => c.what === "note").length === 4)
})

test("the crew still writes notes only as itself: its hook adds an agent note, and the hooks have no comment route", async () => {
  const a = newApp(), r = lead(a.id)
  const me = AS.createAgent({ kind: "agent", name: "Closer", face: "closer", job: "x", apps: [], wake: { type: "manual" }, build: [], app: a.id })
  S.setMember(a.id, "closer", { agent: me.id })
  const out = await (await hooks().request(`/a/${me.id}/records_note`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: r.id, note: "Replied to her." }) })).json() as Record<string, any>
  assert.equal(out.ok, true)
  const t = await thread(a.id, r.id)
  assert.deepEqual([t[0].by.kind, t[0].by.name, t[0].after!.note], ["agent", "Closer", "Replied to her."])
  const via = await hooks().request(`/a/${me.id}/comment`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: r.id, text: "x" }) })
  assert.equal(via.status, 404, "no way for the crew to write a comment as a person")
  assert.equal((await thread(a.id, r.id)).length, 1)
})

test("at most 50 comments an hour on one record, with a sentence; crew notes and other records do not count; an hour on frees it", async () => {
  const a = newApp(), r = lead(a.id), other = lead(a.id, "Other")
  for (let i = 0; i < 5; i++) S.noteOn(a.id, r.id, { kind: "agent", name: "Closer" }, `crew ${i}`)
  for (let i = 0; i < 50; i++) assert.equal((await comment(a.id, r.id, { text: `c${i}` })).status, 200, `comment ${i + 1}`)
  const over = await comment(a.id, r.id, { text: "one too many" })
  assert.equal(over.status, 429); assert.match(over.body.error, /That is 50 comments on this lead in an hour\. Try again later\./)
  assert.equal((await comment(a.id, other.id, { text: "fine here" })).status, 200, "another record is its own count")
  const old = new Date(Date.now() - 2 * 3_600_000).toISOString()
  db.prepare("UPDATE apps_change SET at = ? WHERE app = ? AND record = ? AND by_kind = 'you'").run(old, a.id, r.id)
  assert.equal((await comment(a.id, r.id, { text: "an hour later" })).status, 200)
  assert.equal(S.commentsSince(a.id, r.id, new Date(Date.now() - 3_600_000).toISOString()), 1)
})
