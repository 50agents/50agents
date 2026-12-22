// Apps B3: percent, multi, relation, image and file fields. The upload and remove routes (limits, types, another app's record, a
// removed record, 10 files), the P70 refusals (crew, Captain, the record panel's Save, imports), fresh links on GET records and
// names only for the AI, app delete removing kept files, the type checks, import parsing and the Related list.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "apps-b3-"))
let AS: typeof import("@/features/agents/server/store"), Apps: typeof import("../server"), S: typeof import("./store"), F: typeof import("@/server/files")
let G: typeof import("./records-guard")
import { check, clean, shown, type AppSpec, type Rec } from "../spec"
import { percentOf, review, rowData, splitPicks, guess } from "../importer"
import { expandOps, apply } from "../ops"
import { passes, relatedOf, NO_FILTER } from "../views"
import { refusedBefore } from "../files-field"

before(async () => {
  const m = await import("@/server/db")
  AS = await import("@/features/agents/server/store"); m.migrate("agents", AS.MIGRATIONS)
  ;(await import("@/features/agents/server/deps")).depsForTest({})
  S = await import("./store"); m.migrate("apps", S.MIGRATIONS)
  const act = await import("@/features/activity/server"); m.migrate("activity", (act.default as { migrations: string[] }).migrations)
  Apps = await import("../server"); F = await import("@/server/files"); G = await import("./records-guard")
})

const SPEC: AppSpec = {
  lists: [
    { key: "customers", name: "Customers", one: "Customer", title: "name", fields: [
      { key: "name", label: "Name", type: "text" },
      { key: "tags", label: "Tags", type: "multi", options: ["VIP", "Wholesale", "New"] },
      { key: "progress", label: "Progress", type: "percent" },
      { key: "photos", label: "Photos", type: "image" },
      { key: "docs", label: "Contract", type: "file" },
    ] },
    { key: "orders", name: "Orders", one: "Order", title: "title", fields: [
      { key: "title", label: "Title", type: "text" },
      { key: "customer", label: "Customer", type: "link", to: "customers" },
    ] },
  ],
  screens: [{ key: "all", name: "All", parts: [
    { type: "table", list: "customers", columns: ["name", "tags", "progress", "photos", "docs"] },
    { type: "filter", list: "customers", chip: "tags" },
    { type: "cards", list: "customers", fields: ["name", "progress"], image: "photos", look: "image" },
    { type: "numbers", items: [{ label: "Progress", list: "customers", sum: "progress" }] },
    { type: "table", list: "orders", columns: ["title", "customer"] },
  ] }],
  overview: [],
} as unknown as AppSpec

const YOU = { kind: "you", name: "You" } as const
const newApp = (name = "Shop") => AS.createAgent({ kind: "app", name, face: "sorter", job: name, apps: [], wake: { type: "manual" }, config: structuredClone(SPEC) as unknown as Record<string, unknown>, build: [] })
const api = () => Apps.default.api as { request: (u: string, init?: RequestInit) => Response | Promise<Response> }
const hooks = () => Apps.default.hooks as { request: (u: string, init?: RequestInit) => Response | Promise<Response> }
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
const upload = async (app: string, rid: number, field: string, bytes: Buffer, name: string, type: string) => {
  const body = new FormData(); body.set("field", field); body.set("file", new File([new Uint8Array(bytes)], name, { type }))
  const r = await api().request(`/${app}/records/${rid}/files`, { method: "POST", body })
  return { status: r.status, body: await r.json() as Record<string, any> }
}
const post = async (u: string, body: unknown) => { const r = await api().request(u, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() as Record<string, any> } }

// ---------- spec, checks, clean ----------

test("the new types pass check(); multi needs 2 to 12 options; percent sums; a form never holds files; 2 file fields at most", () => {
  assert.deepEqual(check(SPEC), [])
  const bad = structuredClone(SPEC) as any
  bad.lists[0].fields[1].options = ["VIP"]
  bad.lists[0].fields.push({ key: "more", label: "More pics", type: "image" })
  bad.screens[0].parts.push({ type: "form", list: "customers", fields: ["name", "photos"] })
  bad.screens[0].parts.push({ type: "board", list: "customers", group: "tags", card: ["name"] })
  const out = check(bad).join("\n")
  assert.match(out, /a multi needs at least 2 options/)
  assert.match(out, /at most 2 image or file fields/)
  assert.match(out, /"Photos" holds files, which are added on the saved customer/)
  assert.match(out, /board: "Tags" must be choice/, "a board groups by a single choice, never multi")
  const card = structuredClone(SPEC) as any; card.screens[0].parts[2].image = "name"
  assert.match(check(card).join(), /cards image: "Name" must be url or image/)
})

test("clean(): percent 0 to 100 (45% is 45), multi from a list or 'A, B', files refused with words", () => {
  const [, tags, pct, photos, docs] = SPEC.lists[0].fields
  assert.equal(clean(pct, "45%"), 45); assert.equal(clean(pct, 0), 0); assert.equal(clean(pct, "100"), 100)
  assert.throws(() => clean(pct, 101), /from 0 to 100/); assert.throws(() => clean(pct, "lots"), /from 0 to 100/)
  assert.deepEqual(clean(tags, "vip, New, VIP"), ["VIP", "New"]); assert.deepEqual(clean(tags, ["Wholesale"]), ["Wholesale"])
  assert.equal(clean(tags, []), null); assert.throws(() => clean(tags, "Gold"), /Tags takes only: VIP, Wholesale, New/)
  for (const f of [photos, docs]) {
    assert.throws(() => clean(f, [{ id: "f-00000000-0000-0000-0000-000000000000", name: "x" }]), /added on the record itself/)
    assert.throws(() => clean(f, null), /can't be set here/)
  }
  assert.equal(shown(pct, 45), "45%"); assert.equal(shown(tags, ["VIP", "New"]), "VIP, New")
  assert.equal(shown(photos, [{ id: "f-1", name: "a" }]), "1 picture"); assert.equal(shown(docs, [{ id: "f-1", name: "a" }, { id: "f-2", name: "b" }]), "2 files")
})

test("terse ops read multi, percent, image and file; apply keeps the multi's options", () => {
  const ops = expandOps([{ op: "add_field", args: ["customers", "Skills|multi|Bake|Ice"] }, { op: "add_field", args: ["orders", "Chance|percent"] }])
  const out = apply(structuredClone(SPEC), ops)
  assert.deepEqual(out.spec.lists[0].fields.at(-1), { key: "skills", label: "Skills", type: "multi", options: ["Bake", "Ice"] })
  assert.equal(out.spec.lists[1].fields.at(-1)!.type, "percent")
  assert.throws(() => apply(structuredClone(SPEC), expandOps([{ op: "add_field", args: ["customers", "Scan|file"] }])), /at most 2 image or file fields/)
})

// ---------- filters and Related ----------

test("a multi filters like a choice: a chip passes a record holding that pick", () => {
  const f = SPEC.screens[0].parts[1] as any, r = (tags: unknown) => ({ id: 1, list: "customers", data: { tags }, createdAt: "", updatedAt: "", source: null }) as Rec
  assert.equal(passes(r(["VIP", "New"]), f, { ...NO_FILTER, chips: ["new"] }), true)
  assert.equal(passes(r(["VIP"]), f, { ...NO_FILTER, chips: ["Wholesale"] }), false)
  assert.equal(passes(r(undefined), f, { ...NO_FILTER, chips: ["VIP"] }), false)
})

test("Related: the records of other lists that point here, none and some", () => {
  const rec = (id: number, list: string, data: Record<string, unknown>) => ({ id, list, data, createdAt: "", updatedAt: "", source: null }) as Rec
  const asha = rec(1, "customers", { name: "Asha" }), ben = rec(2, "customers", { name: "Ben" })
  const recs = [asha, ben, rec(3, "orders", { title: "Cake", customer: 1 }), rec(4, "orders", { title: "Bread", customer: 1 }), rec(5, "orders", { title: "Pie", customer: 2 })]
  const a = relatedOf(SPEC, asha, recs)
  assert.equal(a.length, 1); assert.equal(a[0].list.key, "orders"); assert.equal(a[0].field.key, "customer"); assert.deepEqual(a[0].rows.map(r => r.id), [3, 4])
  assert.deepEqual(relatedOf(SPEC, rec(9, "customers", { name: "New" }), recs)[0].rows, [], "none points here")
  assert.deepEqual(relatedOf(SPEC, recs[2], recs), [], "nothing links to orders")
})

// ---------- import ----------

test("import: 45% or 0.45 is 45; a multi splits on commas, its unknown picks are the question; file columns never import", () => {
  assert.equal(percentOf("45%"), 45); assert.equal(percentOf("0.45"), 45); assert.equal(percentOf("60"), 60); assert.equal(percentOf("1"), 1)
  assert.equal(percentOf("150"), null); assert.equal(percentOf("abc"), null)
  assert.deepEqual(splitPicks("VIP, New;  VIP"), ["VIP", "New"])
  const l = SPEC.lists[0], m = guess(l, ["Name", "Tags", "Progress", "Photos", "Contract"])
  assert.deepEqual(m.columns, ["name", "tags", "progress", null, null], "picture and file columns are never matched")
  const forced = { ...m, columns: ["name", "tags", "progress", "photos", "docs"] }
  const row = ["Asha", "vip, Gold", "0.3", "https://x/y.png", "f-00000000-0000-0000-0000-000000000000"]
  const rv = review(SPEC, l, [row], forced, [])
  assert.deepEqual(rv.files, ["Photos", "Contract"])
  assert.equal(rv.unmatched[0]?.field, "tags"); assert.deepEqual(rv.unmatched[0].values, ["Gold"])
  const data = rowData(l, row, { ...forced, values: { tags: { Gold: null } } })
  assert.deepEqual(data, { name: "Asha", tags: ["VIP"], progress: 30 }, "no file value from an import, ever")
  // a relation imports only to a live record our server finds; with no lookup, nothing links
  const o = SPEC.lists[1], om = { columns: ["title", "customer"], values: {} }
  assert.deepEqual(rowData(o, ["Cake", "999"], om), { title: "Cake" })
  assert.deepEqual(rowData(o, ["Cake", "Asha"], om, undefined, (_f, raw) => (raw === "Asha" ? 7 : (() => { throw new Error("no") })())), { title: "Cake", customer: 7 })
})

test("refusedBefore: over 25 MB and a non-picture (SVG) on an image field are said before sending", () => {
  const [, , , photos, docs] = SPEC.lists[0].fields
  assert.match(refusedBefore(photos, { name: "a.svg", type: "image/svg+xml", size: 10 })!, /PNG, JPEG, WebP or GIF/)
  assert.match(refusedBefore(docs, { name: "a.pdf", type: "application/pdf", size: 26 * 1024 * 1024 })!, /over 25 MB/)
  assert.equal(refusedBefore(docs, { name: "a.pdf", type: "application/pdf", size: 10 }), null)
})

// ---------- the upload and remove routes ----------

test("upload: a picture to an image field is kept, its value has no link, one story row; GET records adds a fresh hourly link", async () => {
  const a = newApp(), r = S.addRecord(a.id, "customers", { name: "Asha" }, YOU)
  const up = await upload(a.id, r.id, "photos", PNG, "shop front.png", "image/png")
  assert.equal(up.status, 200, JSON.stringify(up.body))
  const stored = S.getRecord(a.id, r.id)!.data.photos as any[]
  assert.deepEqual(Object.keys(stored[0]).sort(), ["id", "name", "size", "type"], "nothing stores a URL")
  assert.equal(F.fileMeta(stored[0].id)?.keep, true, "kept: never swept")
  const story = S.storyOf(a.id, r.id)[0]
  assert.equal(story.what, "files"); assert.deepEqual(story.after, { field: "photos", added: "shop front.png" })
  const got = await (await api().request(`/${a.id}/records`)).json() as Rec[]
  const url = new URL((got.find(x => x.id === r.id)!.data.photos as any[])[0].url)
  const e = Number(url.searchParams.get("e")), H = 3600_000
  assert.equal(e % H, 0, "rounded to the hour"); assert.ok(e - Date.now() >= H && e - Date.now() <= 2 * H)
  const again = await (await api().request(`/${a.id}/records`)).json() as Rec[]
  assert.equal((again.find(x => x.id === r.id)!.data.photos as any[])[0].url, url.toString(), "the same link within the hour")
  assert.equal((await F.serveFile.request(`/${stored[0].id}${url.search}`)).status, 200)
})

test("upload refusals: wrong type, SVG, a fake picture, over 25 MB, not a file field, another app's record, a removed record, 10 files", async () => {
  const a = newApp(), b = newApp("Other"), r = S.addRecord(a.id, "customers", { name: "Ben" }, YOU)
  assert.equal((await upload(a.id, r.id, "photos", Buffer.from("%PDF"), "a.pdf", "application/pdf")).status, 415)
  const svg = await upload(a.id, r.id, "photos", Buffer.from("<svg onload=alert(1)>"), "a.svg", "image/svg+xml")
  assert.equal(svg.status, 415); assert.match(svg.body.error, /PNG, JPEG, WebP or GIF/)
  assert.equal((await upload(a.id, r.id, "photos", Buffer.from("<html>"), "a.png", "image/png")).status, 415, "bytes must match the picture type")
  assert.equal((await upload(a.id, r.id, "docs", Buffer.from("MZ"), "run.exe", "application/x-msdownload")).status, 415)
  assert.equal((await upload(a.id, r.id, "docs", Buffer.alloc(25 * 1024 * 1024 + 1), "big.pdf", "application/pdf")).status, 413)
  assert.equal((await upload(a.id, r.id, "name", Buffer.from("x"), "a.txt", "text/plain")).status, 400)
  assert.equal((await upload(b.id, r.id, "docs", Buffer.from("x"), "a.txt", "text/plain")).status, 404, "a record of another app")
  const gone = S.addRecord(a.id, "customers", { name: "Gone" }, YOU); S.removeRecord(a.id, gone.id, YOU)
  assert.equal((await upload(a.id, gone.id, "docs", Buffer.from("x"), "a.txt", "text/plain")).status, 404, "a removed record")
  assert.equal(S.getRecord(a.id, r.id)!.data.docs, undefined, "nothing written by a refusal")
  for (let i = 0; i < 10; i++) assert.equal((await upload(a.id, r.id, "docs", Buffer.from(`f${i}`), `n${i}.txt`, "text/plain")).status, 200)
  const eleventh = await upload(a.id, r.id, "docs", Buffer.from("x"), "n10.txt", "text/plain")
  assert.equal(eleventh.status, 400); assert.match(eleventh.body.error, /holds 10 already/)
  assert.equal((S.getRecord(a.id, r.id)!.data.docs as unknown[]).length, 10)
})

test("remove: only a file on that record; off the record, then deleted, one story row", async () => {
  const a = newApp(), b = newApp("B"), r = S.addRecord(a.id, "customers", { name: "Cy" }, YOU), o = S.addRecord(b.id, "customers", { name: "Other" }, YOU)
  const mine = (await upload(a.id, r.id, "docs", Buffer.from("%PDF"), "contract.pdf", "application/pdf")).body.file
  const theirs = (await upload(b.id, o.id, "docs", Buffer.from("%PDF"), "theirs.pdf", "application/pdf")).body.file
  assert.equal((await post(`/${a.id}/records/${r.id}/files/${theirs.id}/remove`, {})).status, 404, "another record's file")
  assert.ok(F.fileMeta(theirs.id), "untouched")
  assert.equal((await post(`/${a.id}/records/${r.id}/files/${mine.id}/remove`, {})).status, 200)
  assert.equal(S.getRecord(a.id, r.id)!.data.docs, undefined)
  assert.equal(F.fileMeta(mine.id), null, "deleted")
  assert.deepEqual(S.storyOf(a.id, r.id)[0].after, { field: "docs", removed: "contract.pdf" })
})

test("deleting the app deletes the kept files of its records, live and removed", async () => {
  const a = newApp(), r = S.addRecord(a.id, "customers", { name: "Dee" }, YOU), s = S.addRecord(a.id, "customers", { name: "Soft" }, YOU)
  const f1 = (await upload(a.id, r.id, "photos", PNG, "a.png", "image/png")).body.file, f2 = (await upload(a.id, s.id, "docs", Buffer.from("x"), "b.txt", "text/plain")).body.file
  S.removeRecord(a.id, s.id, YOU)
  assert.ok(F.fileMeta(f2.id), "a removed record keeps its files (Undo brings them back)")
  const { kindOf } = await import("@/features/agents/server")
  kindOf("app")!.onDelete!(AS.getAgent(a.id)!)
  assert.equal(F.fileMeta(f1.id), null); assert.equal(F.fileMeta(f2.id), null)
})

// ---------- who may set what (P70) ----------

test("P70: the record panel's Save, the crew and Captain can't set an image or file value; the AI reads names only", async () => {
  const a = newApp(), r = S.addRecord(a.id, "customers", { name: "Eve" }, YOU)
  const theirs = F.saveFile("voice.webm", "audio/webm", Buffer.from("v"))
  const crafted = [{ id: theirs.id, name: "voice.webm", type: "audio/webm", size: 1 }]
  const save = await post(`/${a.id}/records/${r.id}`, { set: { docs: crafted } })
  assert.equal(save.status, 400); assert.match(save.body.error, /Contract holds files, which are added on the record itself/)
  assert.equal((await post(`/${a.id}/records/${r.id}`, { set: { photos: null } })).status, 400, "nor clear one past the remove route")
  assert.equal((await post(`/${a.id}/records`, { list: "customers", data: { name: "X", docs: crafted } })).status, 400)
  const me = AS.createAgent({ kind: "agent", name: "Closer", face: "closer", job: "x", apps: [], wake: { type: "manual" }, build: [], app: a.id })
  S.setMember(a.id, "closer", { agent: me.id })
  const crew = async (tool: string, body: unknown) => (await hooks().request(`/a/${me.id}/${tool}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json() as Promise<Record<string, any>>
  const add = await crew("records_add", { list: "customers", data: JSON.stringify({ name: "Y", photos: crafted }) })
  assert.equal(add.ok, false); assert.match(add.error, /Photos holds pictures/)
  const ch = await crew("records_change", { id: r.id, set: { docs: crafted } })
  assert.equal(ch.ok, false); assert.match(ch.error, /can't be set here/)
  G.resetGuard()
  const CHAT = "chief-1234567890abcdef", cap = async (input: Record<string, unknown>) => (await (await hooks().request("/app_records", { method: "POST", headers: { "content-type": "application/json", "x-50agents-chat": CHAT }, body: JSON.stringify(input) })).json()) as Record<string, any>
  await cap({ app: a.id, action: "find", list: "customers" })
  const capCh = await cap({ app: a.id, action: "change", id: r.id, set: { docs: crafted } })
  assert.equal(capCh.ok, false); assert.match(capCh.error, /can't be set here/)
  assert.equal(S.getRecord(a.id, r.id)!.data.docs, undefined, "nothing was written")
  // reads: names only, never an id or a link
  await upload(a.id, r.id, "docs", Buffer.from("%PDF"), "contract.pdf", "application/pdf")
  const found = await crew("records_find", { list: "customers", query: "eve" })
  assert.ok(found.records.includes('"docs":["contract.pdf"]'), found.records); assert.ok(!/f-[0-9a-f]{8}|\/files\//.test(found.records))
  const capFound = await cap({ app: a.id, action: "find", list: "customers", query: "eve" })
  assert.ok(!/f-[0-9a-f]{8}|\/files\//.test(JSON.stringify(capFound)))
})

test("P70 import: a column can't be pointed at a file field", async () => {
  const a = newApp(), started = await post(`/${a.id}/imports`, { list: "customers", name: "t.csv", text: "Name,Contract\nAsha,x.pdf\nBen,y.pdf" })
  assert.equal(started.status, 200, JSON.stringify(started.body))
  const moved = await post(`/${a.id}/imports/${started.body.id}`, { column: { index: 1, field: "docs" } })
  assert.equal(moved.status, 400); assert.match(moved.body.error, /Files are added on each record/)
  assert.deepEqual(started.body.review.files, ["Photos", "Contract"])
})

test("relation: a live record's id or exact title (found by our server); another list's, a removed or unknown one is refused", async () => {
  const a = newApp(), asha = S.addRecord(a.id, "customers", { name: "Asha Rao" }, YOU), gone = S.addRecord(a.id, "customers", { name: "Gone" }, YOU)
  S.removeRecord(a.id, gone.id, YOU)
  const order = S.addRecord(a.id, "orders", { title: "Cake" }, YOU)
  const me = AS.createAgent({ kind: "agent", name: "Desk", face: "closer", job: "x", apps: [], wake: { type: "manual" }, build: [], app: a.id })
  S.setMember(a.id, "desk", { agent: me.id })
  const crew = async (tool: string, body: unknown) => (await hooks().request(`/a/${me.id}/${tool}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json() as Promise<Record<string, any>>
  const byTitle = await crew("records_add", { list: "orders", data: JSON.stringify({ title: "Pie", customer: "asha  rao" }) })
  assert.equal(byTitle.ok, true, JSON.stringify(byTitle)); assert.equal(S.getRecord(a.id, byTitle.id)!.data.customer, asha.id)
  for (const bad of [String(order.id), String(gone.id), "99999", "Nobody"]) {
    const r = await crew("records_change", { id: order.id, set: { customer: bad } })
    assert.equal(r.ok, false, bad); assert.match(r.error, /Customer/)
  }
  assert.equal((await crew("records_change", { id: order.id, set: { customer: asha.id } })).ok, true)
  S.addRecord(a.id, "customers", { name: "Asha Rao" }, YOU)
  const twin = await crew("records_change", { id: order.id, set: { customer: "Asha Rao" } })
  assert.equal(twin.ok, false); assert.match(twin.error, /2 customers are named/)
})
