// C3 part B: the crew's records hook through recordsDo, and Captain's app_records (find, add, change; no delete).
import { test, before, beforeEach } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

/** Captain's find answers its records fenced as data (C3 review): read them back as the array. */
const unfence = (r: Record<string, any>) => typeof r.records === "string" ? { ...r, records: JSON.parse(r.records.split("\n").slice(1, -1).join("\n")) } : r
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "apps-records-"))
let AS: typeof import("@/features/agents/server/store"), Apps: typeof import("../server"), S: typeof import("./store"), R: typeof import("../recipes"), G: typeof import("./records-guard"), db: typeof import("@/server/db")["db"]

before(async () => {
  const m = await import("@/server/db"); db = m.db
  AS = await import("@/features/agents/server/store"); m.migrate("agents", AS.MIGRATIONS)
  ;(await import("@/features/agents/server/deps")).depsForTest({})
  S = await import("./store"); m.migrate("apps", S.MIGRATIONS)
  const act = await import("@/features/activity/server"); m.migrate("activity", (act.default as { migrations: string[] }).migrations)
  Apps = await import("../server"); R = await import("../recipes"); G = await import("./records-guard")
})
beforeEach(() => G.resetGuard())

const newApp = (name = "Leads") => AS.createAgent({ kind: "app", name, face: "sorter", job: name, apps: [], wake: { type: "manual" }, config: structuredClone(R.recipeOf("leads")!.spec) as unknown as Record<string, unknown>, build: [] })
const CHAT = "chief-1234567890abcdef"
const hooks = () => Apps.default.hooks as { request: (u: string, init?: RequestInit) => Response | Promise<Response> }
const call = async (input: Record<string, unknown>, chat: string | null = CHAT) =>
  unfence(await (await hooks().request("/app_records", { method: "POST", headers: { "content-type": "application/json", ...(chat ? { "x-50agents-chat": chat } : {}) }, body: JSON.stringify(input) })).json() as Record<string, any>)
const story = (app: string, id: number) => S.storyOf(app, id)

test("the crew hook still answers as before, now through recordsDo", async () => {
  const app = newApp("Crew leads"), me = AS.createAgent({ kind: "agent", name: "Closer", face: "closer", job: "x", apps: [], wake: { type: "manual" }, build: [], app: app.id })
  S.setMember(app.id, "closer", { agent: me.id })
  const crew = async (tool: string, body: unknown) => (await hooks().request(`/a/${me.id}/${tool}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json() as Promise<Record<string, any>>
  const added = await crew("records_add", { list: "leads", data: JSON.stringify({ name: "Priya" }) })
  assert.equal(added.ok, true); assert.match(added.next, /added by you/)
  assert.equal(S.getRecord(app.id, added.id)!.source, me.id)
  assert.equal(story(app.id, added.id)[0].by.kind, "agent")
  const found = await crew("records_find", { list: "leads", query: "priya" })
  assert.deepEqual(Object.keys(found), ["ok", "list", "page", "shown", "counts", "records", "about"]); assert.equal(found.shown, "1 of 1")
  assert.equal(unfence(found).records[0].name, "Priya")
  assert.equal((await crew("records_change", { id: added.id, set: { stage: "Won" } })).ok, true)
  assert.equal((await crew("records_note", { id: added.id, note: "hi" })).next, "Noted on the record.")
  assert.equal((await crew("records_change", { id: 99999, set: {} })).error, "No record with that id. Find it first.")
})

test("app by name (any case), by id; ambiguous asks which; unknown lists the names; a crew member is not an app", async () => {
  const a = newApp("Orders"), one = newApp("Twin"), two = newApp("Twin")
  assert.equal((await call({ app: "orders", action: "find" })).ok, true)
  assert.equal((await call({ app: a.id, action: "find" })).app, "Orders")
  const amb = await call({ app: "TWIN", action: "find" })
  assert.equal(amb.ok, false); assert.match(amb.error, /^Which one\? Twin or Twin/); assert.equal(amb.which.length, 2)
  assert.ok(amb.which.some((w: string) => w.includes(one.id)) && amb.which.some((w: string) => w.includes(two.id)))
  assert.equal((await call({ app: two.id, action: "find" })).ok, true, "the id settles it")
  const none = await call({ app: "Nope", action: "find" })
  assert.match(none.error, /No app called "Nope"\. The apps are: .*Orders/)
  const m = AS.createAgent({ kind: "agent", name: "Scout", face: "closer", job: "x", apps: [], wake: { type: "manual" }, build: [], app: a.id })
  for (const x of ["Scout", m.id]) { const r = await call({ app: x, action: "find" }); assert.equal(r.ok, false); assert.match(r.error, /No app called/) }
})

test("find shows at most 10 with 'of N', title, stage and up to 4 fields, and a hint to narrow", async () => {
  const app = newApp("Big leads")
  for (let i = 0; i < 13; i++) S.addRecord(app.id, "leads", { name: `Lead ${i}`, stage: "New", email: `l${i}@x.com`, note: "n" }, { kind: "you", name: "You" })
  const r = await call({ app: "Big leads", action: "find", list: "leads" })
  assert.equal(r.records.length, 10); assert.equal(r.shown, "10 of 13"); assert.match(r.next, /Narrow it with query/)
  assert.equal(r.records[0].title, "Lead 12"); assert.equal(r.records[0].stage, "New")
  assert.ok(Object.keys(r.records[0].fields).length <= 4)
  const q = await call({ app: "Big leads", action: "find", list: "leads", query: "lead 1" })
  assert.equal(q.shown, "4 of 4"); assert.equal(q.next, undefined)
})

test("add and change write as Captain, with the header's chat on the record; Activity gets a line", async () => {
  const app = newApp("Writes")
  const added = await call({ app: "Writes", action: "add", list: "leads", data: JSON.stringify({ name: "Ravi", stage: "New" }) })
  assert.equal(added.ok, true)
  const rows = story(app.id, added.id)
  assert.ok(rows.some(r => r.what === "added" && r.by.kind === "chief" && r.by.name === "Captain"))
  const note = rows.find(r => r.what === "note")!
  assert.equal((note.after as { chat: string }).chat, `/chief/${CHAT}`)
  // change: only after a find in this chat
  assert.equal((await call({ app: "Writes", action: "find", query: "ravi" })).records[0].id, added.id)
  const changed = await call({ app: "Writes", action: "change", id: added.id, set: JSON.stringify({ stage: "Won" }) })
  assert.equal(changed.ok, true)
  assert.equal(S.getRecord(app.id, added.id)!.data.stage, "Won")
  assert.ok(story(app.id, added.id).some(r => r.what === "changed" && r.by.kind === "chief"))
  await new Promise(r => setTimeout(r, 100))
  const lines = db.prepare("SELECT agent, what FROM activity_event ORDER BY id").all() as { agent: string; what: string }[]
  assert.ok(lines.some(l => l.agent === "Captain" && /Added lead "Ravi" to Writes/.test(l.what)))
  assert.ok(lines.some(l => l.agent === "Captain" && /Changed lead "Ravi" in Writes: Stage/.test(l.what)))
})

test("a change to a record not found in this chat is refused; so is a stale find, another chat and no chat header", async () => {
  const app = newApp("Guarded"), r = S.addRecord(app.id, "leads", { name: "Mina", stage: "New" }, { kind: "you", name: "You" })
  const refuse = async (chat: string | null) => { const x = await call({ app: "Guarded", action: "change", id: r.id, set: { stage: "Won" } }, chat); assert.equal(x.ok, false); return x.error as string }
  assert.equal(await refuse(CHAT), G.FIND_FIRST)
  await call({ app: "Guarded", action: "find" })
  assert.equal(await refuse("chief-otherchat123456"), G.FIND_FIRST, "another chat found nothing")
  assert.match(await refuse(null), /Find it first/)
  assert.match(await refuse("not-a-captain-chat-id"), /Find it first/, "only a chief- header counts (P78)")
  const old = "chief-oldfindchat12345"
  G.noteFound(old, app.id, [r.id], Date.now() - 31 * 60_000)
  assert.equal(G.wasFound(old, app.id, r.id), false, "a find 31 minutes ago is too old")
  assert.equal(await refuse(old), G.FIND_FIRST)
  const ok = await call({ app: "Guarded", action: "change", id: r.id, set: { stage: "Won" } })
  assert.equal(ok.ok, true, "the find in this chat just now counts")
  assert.equal(S.getRecord(app.id, r.id)!.data.stage, "Won")
  assert.equal((await call({ app: "Guarded", action: "add", data: { name: "X" } }, null)).ok, false, "an add with no chat header is refused too")
})

test("20 adds or changes per chat per hour, then refused; another chat is not held", async () => {
  const app = newApp("Capped")
  for (let i = 0; i < 20; i++) assert.equal((await call({ app: "Capped", action: "add", data: { name: `n${i}` } })).ok, true)
  const over = await call({ app: "Capped", action: "add", data: { name: "n20" } })
  assert.equal(over.ok, false); assert.equal(over.error, G.OVER_CAP)
  assert.equal(S.recordsOf(app.id).length, 20)
  assert.equal((await call({ app: "Capped", action: "add", data: { name: "ok" } }, "chief-anotherchat98765")).ok, true)
  G.resetGuard(); G.countWrite("c", 0)
  assert.equal(G.writesLeft("c", 61 * 60_000), 20, "an hour later it is forgotten")
})

test("there is no delete: action delete or note is refused and the record stays", async () => {
  const app = newApp("Keep"), r = S.addRecord(app.id, "leads", { name: "Stay", stage: "New" }, { kind: "you", name: "You" })
  await call({ app: "Keep", action: "find" })
  for (const action of ["delete", "remove", "note", ""]) { const x = await call({ app: "Keep", action, id: r.id }); assert.equal(x.ok, false) }
  assert.equal(S.getRecord(app.id, r.id)!.deletedAt, null)
  assert.ok(!story(app.id, r.id).some(c => c.what === "removed"))
  const t = (Apps.default.tools!() as { name: string; fields: Record<string, { enum?: string[] }> }[]).find(x => x.name === "app_records")!
  assert.deepEqual(t.fields.action.enum, ["find", "add", "change"])
})

test("the tool is lent by Apps, with a description under 1,000 characters, and sits under More tools", async () => {
  const t = (Apps.default.tools!() as import("viasocket-apps").AiTool[]).find(x => x.name === "app_records")!
  assert.ok(t.description.length < 1000, String(t.description.length))
  assert.match(t.description, /only when the person asked/i); assert.match(t.description, /never deletes/)
  const { toolboxFor, CORE } = await import("@/features/chief/server/toolbox")
  assert.ok(!CORE.has("app_records"))
  const box = toolboxFor([t])
  assert.match(box.list, /- app_records: Reads, adds or changes one record in one of the person's own apps\. Fields: app\*, action\*/)
})

test("the crew's find is 10 a page, with field keys, fenced; page 3 of 30 is the last 10; Captain's answer is untouched", async () => {
  const app = newApp("Thirty leads"), me = AS.createAgent({ kind: "agent", name: "Closer", face: "closer", job: "x", apps: [], wake: { type: "manual" }, build: [], app: app.id })
  S.setMember(app.id, "closer", { agent: me.id })
  for (let i = 0; i < 30; i++) S.addRecord(app.id, "leads", { name: `Lead ${i}`, stage: "New", email: `l${i}@x.com`, notes: i === 0 ? "x".repeat(500) : "" }, { kind: "you", name: "You" })
  const crew = async (body: unknown) => unfence(await (await hooks().request(`/a/${me.id}/records_find`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json() as Record<string, any>)
  const p1 = await crew({ list: "leads" })
  assert.equal(p1.records.length, 10); assert.equal(p1.shown, "10 of 30"); assert.equal(p1.page, 1); assert.match(p1.next, /query or ask for page 2/)
  assert.deepEqual(Object.keys(p1.records[0]).sort(), ["email", "id", "name", "stage"], "keys, empty fields left out")
  const p3 = await crew({ list: "leads", page: 3 })
  assert.equal(p3.records.length, 10); assert.equal(p3.shown, "10 of 30"); assert.equal(p3.next, undefined)
  assert.equal(new Set([...p1.records, ...p3.records, ...(await crew({ list: "leads", page: 2 })).records].map((r: any) => r.id)).size, 30, "three pages, no overlap")
  assert.match((await crew({ list: "leads", page: 9 })).next, /only 3 pages/)
  assert.equal((await crew({ list: "leads", page: "nope" })).page, 1, "a bad page is the first")
  const long = (await crew({ list: "leads", query: "lead 0" })).records.find((r: any) => r.name === "Lead 0")
  assert.equal(long.notes.length, 200, "a value is cut to 200")
  const raw = await (await hooks().request(`/a/${me.id}/records_find`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).json() as Record<string, any>
  assert.match(raw.records, /^\[DATA-/, "the values come fenced as data")
  const cap = await call({ app: "Thirty leads", action: "find", list: "leads" })
  assert.equal(cap.records.length, 10); assert.equal(cap.shown, "10 of 30"); assert.match(cap.next, /Narrow it with query/)
  assert.equal(cap.page, undefined, "Captain has no page")
})

test("the crew's records_find tool takes a page and its description stays under 1,000 characters", () => {
  const t = Apps.recordsTools("x").find(x => x.name === "records_find")!
  assert.ok(t.fields && "page" in t.fields); assert.ok(t.description.length < 1000)
  assert.match(Apps.memberInstructionsFor("A", structuredClone(R.recipeOf("leads")!.spec), { key: "k", name: "Closer", kind: "agent", duties: [] }), /10 at a time; narrow with query or ask for the next page/)
})

test("1f-b item 8: the crew's find counts every match by stage and takes since; Captain's answer is untouched", async () => {
  const app = newApp("Counted leads"), me = AS.createAgent({ kind: "agent", name: "Closer", face: "closer", job: "x", apps: [], wake: { type: "manual" }, build: [], app: app.id })
  S.setMember(app.id, "closer", { agent: me.id })
  const ids: number[] = []
  for (let i = 0; i < 25; i++) ids.push(S.addRecord(app.id, "leads", { name: `L${i}`, stage: i < 15 ? "New" : "Won" }, { kind: "you", name: "You" }).id)
  // the first 5 were last touched long ago
  for (const id of ids.slice(0, 5)) db.prepare("UPDATE apps_record SET created_at = '2026-01-01T00:00:00.000Z', updated_at = '2026-01-02T00:00:00.000Z' WHERE id = ?").run(id)
  const crew = async (body: unknown) => unfence(await (await hooks().request(`/a/${me.id}/records_find`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json() as Record<string, any>)
  const all = await crew({ list: "leads" })
  assert.deepEqual(all.counts, { New: 15, Won: 10 }, "over all 25, not the 10 on the page"); assert.equal(all.shown, "10 of 25")
  const since = await crew({ list: "leads", since: "2026-06-01" })
  assert.deepEqual(since.counts, { New: 10, Won: 10 }); assert.equal(since.shown, "10 of 20"); assert.equal(since.next.includes("not a date"), false)
  assert.equal((await crew({ list: "leads", since: "2026-01-02" })).shown, "10 of 25", "on or after the date")
  const bad = await crew({ list: "leads", since: "last week" })
  assert.equal(bad.shown, "10 of 25"); assert.match(bad.next, /since "last week" is not a date as YYYY-MM-DD, so it was ignored/)
  assert.equal((await crew({ list: "leads", since: "2026-02-31" })).shown, "10 of 25", "a date that does not exist is ignored")
  assert.deepEqual((await crew({ list: "leads", query: "L2" })).counts, { New: 1, Won: 5 }, "counts follow the query")
  // Captain's find: no counts, no since
  const cap = await call({ app: "Counted leads", action: "find", list: "leads", since: "2026-06-01" })
  assert.equal(cap.counts, undefined); assert.equal(cap.shown, "10 of 25")
  // a list with no stage field leaves counts out
  const plain = AS.createAgent({ kind: "app", name: "Plain", face: "sorter", job: "p", apps: [], wake: { type: "manual" }, build: [], config: { lists: [{ key: "things", name: "Things", one: "Thing", title: "name", fields: [{ key: "name", label: "Name", type: "text" }] }], screens: [], overview: [] } })
  const pm = AS.createAgent({ kind: "agent", name: "Helper", face: "closer", job: "x", apps: [], wake: { type: "manual" }, build: [], app: plain.id })
  S.setMember(plain.id, "helper", { agent: pm.id }); S.addRecord(plain.id, "things", { name: "a" }, { kind: "you", name: "You" })
  const none = unfence(await (await hooks().request(`/a/${pm.id}/records_find`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ list: "things" }) })).json() as Record<string, any>)
  assert.equal(none.ok, true); assert.ok(!("counts" in none))
})
