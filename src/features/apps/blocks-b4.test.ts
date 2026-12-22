// Blocks B4: record header, file list, comments, progress, gallery, buttons, and per-list record layouts. The registry entries, the
// check() sentence for each bad setting, which blocks a record's page may hold, an app with no layout unchanged, the op that sets a
// layout (bound by label, pruned when a field or list goes), and the pure helpers each block draws from. Run with `npm test`.
import { test } from "node:test"
import assert from "node:assert/strict"
import { check, flatParts, LIMITS, RECORD_BLOCKS, RECORD_ONLY, safeLink, type AppSpec, type FileValue, type Part, type Rec } from "./spec"
import { apply, bindParts, expandOp, toTerse } from "./ops"
import { BLOCKS, BLOCK_TYPES } from "./blocks"
import { RECIPES, recipeOf } from "./recipes"
import { contactHref, galleryPicks, notesOf, progressBars, progressOf, progressWords, recordPictures, recordProgress, sortFiles } from "./views"

/** The leads app with a picture, a file, a percent and a number field. */
const base = (): AppSpec => {
  const s = structuredClone(recipeOf("leads")!.spec)
  s.lists[0].fields.push({ key: "photo", label: "Photo", type: "image" }, { key: "contract", label: "Contract", type: "file" }, { key: "done", label: "Done", type: "percent" }, { key: "qty", label: "Quantity", type: "number" })
  return s
}
const onScreen = (p: Part): string[] => { const s = base(); s.screens[0].parts = [p]; return check(s) }
const onRecord = (...ps: Part[]): string[] => { const s = base(); s.lists[0].record = ps; return check(s) }
const has = (out: string[], re: RegExp) => assert.ok(out.some(x => re.test(x)), `expected ${re} in: ${out.join(" | ")}`)
const clear = (out: string[]) => assert.deepEqual(out, [])

// ---------- the registry ----------

test("the registry holds the six B4 blocks, each with a line the planner reads", async () => {
  const six = ["record_header", "file_list", "comments", "progress", "gallery", "buttons"]
  for (const t of six) {
    const b = BLOCKS.find(x => x.type === t)!
    assert.ok(b, t)
    assert.ok(BLOCK_TYPES.includes(t))
    assert.ok(b.words.startsWith(`- ${t}:`) && b.words.includes("Example: {"), t)
    assert.ok(b.words.length <= 345, `${t} is ${b.words.length}`)
    assert.ok(!/—/.test(b.words), "no em dash")
    assert.equal(b.looks, undefined, "no looks (B4)")
    assert.equal(b.layout, undefined)
  }
  const { PARTS } = await import("./server/ai")
  for (const t of six) assert.ok(PARTS.includes(BLOCKS.find(b => b.type === t)!.words), t)
  assert.match(PARTS, /Record layout: a list's own record page can hold blocks above its details \(set_record_layout: list, parts\)/)
  assert.deepEqual(RECORD_ONLY, ["record_header", "file_list", "comments"])
  assert.deepEqual(RECORD_BLOCKS, [...RECORD_ONLY, "progress", "gallery", "buttons", "text", "section", "columns"])
})

test("the planner's op for a record layout is in both schemas and the words", async () => {
  const ai = await import("./server/ai")
  assert.equal(typeof ai.PARTS, "string")
  const src = (await import("node:fs")).readFileSync(new URL("./server/ai.ts", import.meta.url), "utf8")
  assert.ok(src.includes('"rename_member", "set_record_layout", "set_look"]'))
  assert.ok(src.includes("- set_record_layout: list, parts"))
  assert.ok(src.includes("- set_record_layout: [list,"))
})

// ---------- an app with no layout is unchanged ----------

test("a spec with no `record` checks as before, and nothing is added to it", () => {
  for (const r of RECIPES) {
    const s = structuredClone(r.spec), before = JSON.stringify(s)
    assert.deepEqual(check(s), [], r.key)
    for (const l of s.lists) assert.equal("record" in l, false, r.key)
    assert.equal(JSON.stringify(s), before)
  }
  const s = base(), a = check(s), t = structuredClone(s)
  t.lists[0].record = [{ type: "text", text: "hi" }]
  assert.deepEqual(check(t), a, "a layout that is sound changes no other sentence")
  delete t.lists[0].record
  assert.equal(JSON.stringify(t), JSON.stringify(s))
})

// ---------- record layouts: which blocks, how many ----------

test("a record page holds the allowed blocks; anything else is refused naming the list", () => {
  clear(onRecord(
    { type: "record_header", subtitle: "company", image: "photo", contacts: ["email", "phone"] },
    { type: "file_list", field: "contract", upload: false, sort: "name" },
    { type: "comments", post: true, max: 50 },
    { type: "progress", field: "done", warn_below: 50 },
    { type: "gallery", field: "photo", columns: 4 },
    { type: "buttons", items: [{ label: "Won", action: "set", field: "stage", value: "Won", tone: "primary", confirm: "Mark it won?" }] },
  ))
  clear(onRecord({ type: "section", title: "More", parts: [{ type: "text", text: "x" }, { type: "columns", cols: [[{ type: "progress", field: "done" }], [{ type: "file_list", field: "contract" }]] }] }))
  assert.deepEqual(onRecord({ type: "table", list: "leads", columns: ["name"] }), ["Leads' record page cannot hold a table. Use record header, file list, comments, progress, gallery, buttons or text."])
  const refused: [Part, string][] = [
    [{ type: "board", list: "leads", group: "stage", card: ["company"] }, "a board"],
    [{ type: "numbers", items: [{ label: "n", list: "leads" }] }, "numbers"],
    [{ type: "cards", list: "leads", fields: ["email"] }, "cards"],
    [{ type: "calendar", list: "leads", date: "next_follow_up" }, "a calendar"],
    [{ type: "chart", list: "leads", kind: "bars", by: "stage" }, "a chart"],
    [{ type: "form", list: "leads", fields: ["name"] }, "a form"],
    [{ type: "filter", list: "leads", chip: "stage" }, "a filter"],
    [{ type: "needs" }, "needs"], [{ type: "crew" }, "the crew"], [{ type: "activity" }, "activity"],
    [{ type: "tabs", tabs: [{ name: "A", parts: [{ type: "text", text: "a" }] }, { name: "B", parts: [{ type: "text", text: "b" }] }] }, "tabs"],
  ]
  for (const [p, word] of refused) assert.deepEqual(onRecord(p), [`Leads' record page cannot hold ${word}. Use record header, file list, comments, progress, gallery, buttons or text.`], p.type)
  // a refused block inside a section is found too
  has(onRecord({ type: "section", title: "S", parts: [{ type: "table", list: "leads", columns: ["name"] }] }), /cannot hold a table/)
  // a list whose name does not end in s
  const s = base(); s.lists[0].name = "Lead"; s.lists[0].record = [{ type: "crew" }]
  assert.deepEqual(check(s), ["Lead's record page cannot hold the crew. Use record header, file list, comments, progress, gallery, buttons or text."])
})

test("a record page holds at most 6 blocks at the top, 12 in all, depth 2, one header and one comments", () => {
  const t = (n: number): Part[] => Array.from({ length: n }, (_, i) => ({ type: "text", text: `t${i}` }) as Part)
  clear(onRecord(...t(6)))
  has(onRecord(...t(7)), /Leads' record page: at most 6 blocks at the top/)
  const deep: Part = { type: "section", title: "a", parts: [{ type: "section", title: "b", parts: [{ type: "section", title: "c", parts: t(1) }] }] }
  has(onRecord(deep), /sits too deep/)
  has(onRecord({ type: "section", title: "S", parts: [{ type: "columns", cols: [t(5), t(5)] }, ...t(1)] }, ...t(1)), /at most 12 blocks/)
  has(onRecord({ type: "comments" }, { type: "comments" }), /one comments block, not two/)
  has(onRecord({ type: "record_header" }, { type: "record_header" }), /one record header, not two/)
  const s = base(); s.lists[0].record = []
  assert.deepEqual(check(s), ["Leads' record page: its layout needs at least one block. Leave it out for the plain page."])
  s.lists[0].record = "x" as never
  assert.deepEqual(check(s).length, 1)
})

test("the three record-only blocks are refused on a screen, in a layout too, with a plain sentence", () => {
  assert.deepEqual(onScreen({ type: "record_header" }), ['Screen "Pipeline": a record header belongs on a record\'s own page, not a screen. Put it in the list\'s record layout.'])
  has(onScreen({ type: "file_list", field: "contract" }), /a file list belongs on a record's own page, not a screen/)
  has(onScreen({ type: "comments" }), /comments belongs on a record's own page, not a screen/)
  has(onScreen({ type: "section", title: "S", parts: [{ type: "comments" }] }), /comments belongs on a record's own page/)
  const s = base(); s.home = [{ type: "comments" }]
  has(check(s), /Overview: comments belongs on a record's own page/)
})

// ---------- each block: bad settings ----------

test("record header: every field must exist and fit", () => {
  has(onRecord({ type: "record_header", subtitle: "nope" }), /Leads has no field "nope"/)
  has(onRecord({ type: "record_header", subtitle: "photo" }), /"Photo" holds files, so it can't be shown as words/)
  has(onRecord({ type: "record_header", subtitle: "_created" }), /is a time the app keeps itself/)
  has(onRecord({ type: "record_header", image: "company" }), /record header picture: "Company" must be image/)
  has(onRecord({ type: "record_header", contacts: ["company"] }), /record header contact: "Company" must be email or phone/)
  has(onRecord({ type: "record_header", contacts: ["email", "phone", "email"] }), /contacts is a list of at most 2 email or phone fields/)
})

test("file list: a file or image field, upload and sort", () => {
  has(onRecord({ type: "file_list", field: "company" }), /file list: "Company" must be file or image/)
  has(onRecord({ type: "file_list", field: "nope" }), /no field "nope"/)
  has(onRecord({ type: "file_list", field: "photo", upload: "yes" as never }), /upload is true or false/)
  has(onRecord({ type: "file_list", field: "photo", sort: "oldest" as never }), /sort is newest, name, size/)
  clear(onRecord({ type: "file_list", field: "photo" }))
})

test("comments: post and max", () => {
  has(onRecord({ type: "comments", max: 0 }), /how many must be a whole number from 1 to 50/)
  has(onRecord({ type: "comments", max: 51 }), /from 1 to 50/)
  has(onRecord({ type: "comments", max: 2.5 }), /whole number/)
  has(onRecord({ type: "comments", post: "no" as never }), /post is true or false/)
  clear(onRecord({ type: "comments", post: false, max: 1 }))
})

test("progress: the screen form and the record form each need their own settings", () => {
  clear(onScreen({ type: "progress", list: "leads", target: 10 }))
  clear(onScreen({ type: "progress", list: "leads", sum: "value", by: "stage", where: [{ field: "stage", op: "not", value: "Lost" }], target: 5000, unit: "USD", warn_below: 40 }))
  has(onScreen({ type: "progress", target: 10 }), /on a screen it needs "list"/)
  has(onScreen({ type: "progress", list: "ghosts", target: 10 }), /no list "ghosts"/)
  has(onScreen({ type: "progress", list: "leads" }), /on a screen it needs a target, a number above 0/)
  has(onScreen({ type: "progress", list: "leads", target: 0 }), /the target is a number above 0/)
  has(onScreen({ type: "progress", list: "leads", target: -3 }), /the target is a number above 0/)
  has(onScreen({ type: "progress", list: "leads", target: "9" as never }), /the target is a number above 0/)
  has(onScreen({ type: "progress", list: "leads", target: 5, sum: "company" }), /progress sum: "Company" must be number or money or percent/)
  has(onScreen({ type: "progress", list: "leads", target: 5, by: "company" }), /progress by: "Company" must be choice/)
  has(onScreen({ type: "progress", list: "leads", target: 5, unit: "x".repeat(13) }), /the unit is 1 to 12 characters/)
  has(onScreen({ type: "progress", list: "leads", target: 5, warn_below: 101 }), /warn_below is a percent of the target, 0 to 100/)
  has(onScreen({ type: "progress", list: "leads", target: 5, warn_below: -1 }), /warn_below is a percent/)
  has(onScreen({ type: "progress", list: "leads", target: 5, field: "done" }), /"field" is for a record page/)
  const many = base(); many.lists[0].fields.push({ key: "big", label: "Big", type: "choice", options: Array.from({ length: 10 }, (_, i) => `o${i}`) })
  many.screens[0].parts = [{ type: "progress", list: "leads", target: 5, by: "big" }]
  has(check(many), /it draws up to 8 bars and Big has 10 options/)
  clear(onRecord({ type: "progress", field: "done" }))
  clear(onRecord({ type: "progress", field: "qty", target: 20, unit: "units" }))
  has(onRecord({ type: "progress" }), /on a record page it needs "field"/)
  has(onRecord({ type: "progress", field: "company" }), /"Company" must be number or percent/)
  has(onRecord({ type: "progress", field: "qty" }), /Quantity needs a target/)
  has(onRecord({ type: "progress", field: "done", list: "leads" }), /leave out list, sum, by and where/)
})

test("gallery: an image field, list on a screen only, 2 to 4 columns", () => {
  clear(onScreen({ type: "gallery", list: "leads", field: "photo", title: "name", caption: "company", columns: 2 }))
  clear(onRecord({ type: "gallery", field: "photo" }))
  clear(onRecord({ type: "gallery", list: "leads", field: "photo" }))
  has(onScreen({ type: "gallery", field: "photo" }), /on a screen it needs "list"/)
  has(onScreen({ type: "gallery", list: "leads", field: "contract" }), /gallery pictures: "Contract" must be image/)
  has(onScreen({ type: "gallery", list: "leads", field: "company" }), /"Company" must be image/)
  has(onScreen({ type: "gallery", list: "leads", field: "photo", title: "contract" }), /"Contract" holds files/)
  has(onScreen({ type: "gallery", list: "leads", field: "photo", caption: "nope" }), /no field "nope"/)
  has(onScreen({ type: "gallery", list: "leads", field: "photo", columns: 5 as never }), /columns is 2, 3 or 4/)
  has(onScreen({ type: "gallery", list: "leads", field: "photo", columns: 1 as never }), /columns is 2, 3 or 4/)
  has(onRecord({ type: "gallery", list: "other", field: "photo" }), /leave "list" out/)
})

test("buttons: 1 to 4, each action's own rules, one primary, no crew", () => {
  clear(onScreen({ type: "buttons", items: [
    { label: "Add lead", action: "add", list: "leads", data: { stage: "New", company: "Acme", value: "100" }, tone: "primary" },
    { label: "Docs", action: "link", url: "https://example.com/docs" },
    { label: "Mail us", action: "link", url: "mailto:hi@example.com" },
  ] }))
  has(onScreen({ type: "buttons", items: [] }), /1 to 4 buttons/)
  has(onScreen({ type: "buttons", items: Array.from({ length: 5 }, (_, i) => ({ label: `B${i}`, action: "link", url: "https://a.co" })) as never }), /1 to 4 buttons/)
  has(onScreen({ type: "buttons", items: [{ label: "A", action: "link", url: "https://a.co", tone: "primary" }, { label: "B", action: "link", url: "https://b.co", tone: "primary" }] }), /only one button is primary/)
  has(onScreen({ type: "buttons", items: [{ label: "x".repeat(31), action: "link", url: "https://a.co" }] }), /label is 1 to 30 characters/)
  has(onScreen({ type: "buttons", items: [{ label: "", action: "link", url: "https://a.co" }] }), /label is 1 to 30 characters/)
  has(onScreen({ type: "buttons", items: [{ label: "A", action: "link", url: "https://a.co", tone: "loud" as never }] }), /the tone is plain, primary, danger/)
  has(onScreen({ type: "buttons", items: [{ label: "A", action: "link", url: "https://a.co", confirm: "y".repeat(121) }] }), /what it asks first is 1 to 120 characters/)
  // the actions that start something are refused with a sentence
  for (const action of ["run", "crew", "duty", "start", "call", ""]) has(onScreen({ type: "buttons", items: [{ label: "A", action: action as never }] }), /is not something a button does\. Buttons add \(opens a new record\), set \(one field of this record\) or link; they never start the crew\./)
  // add
  has(onScreen({ type: "buttons", items: [{ label: "A", action: "add" }] }), /"add" needs a list in the app/)
  has(onScreen({ type: "buttons", items: [{ label: "A", action: "add", list: "ghosts" }] }), /"add" needs a list in the app/)
  has(onScreen({ type: "buttons", items: [{ label: "A", action: "add", list: "leads", data: { nope: "x" } }] }), /Leads has no field "nope"/)
  has(onScreen({ type: "buttons", items: [{ label: "A", action: "add", list: "leads", data: { contract: "x" } }] }), /holds files/)
  has(onScreen({ type: "buttons", items: [{ label: "A", action: "add", list: "leads", data: { stage: "Nowhere" } }] }), /Stage must be one of/)
  has(onScreen({ type: "buttons", items: [{ label: "A", action: "add", list: "leads", data: { _created: "x" } }] }), /no field "_created"/)
  has(onScreen({ type: "buttons", items: [{ label: "A", action: "add", list: "leads", data: ["x"] as never }] }), /data is the values to fill in/)
  has(onScreen({ type: "buttons", items: [{ label: "A", action: "add", list: "leads", data: Object.fromEntries(["name", "email", "phone", "company", "source", "stage", "value"].map(k => [k, "x"])) }] }), /fills in at most 6 fields/)
  // links: only https and mailto
  for (const url of ["http://a.co", "javascript:alert(1)", "data:text/html,x", "//a.co", "https://", "https://a .co", "mailto:", "mailto:nobody", "ftp://a.co", ""]) has(onScreen({ type: "buttons", items: [{ label: "A", action: "link", url }] }), /an address that starts with https:\/\/ or mailto:/)
  has(onScreen({ type: "buttons", items: [{ label: "A", action: "link", url: `https://a.co/${"x".repeat(500)}` }] }), /an address that starts with https/)
  // set: a record page only
  has(onScreen({ type: "buttons", items: [{ label: "A", action: "set", field: "stage", value: "Won" }] }), /"set" changes a record, so it belongs on a record's page, not a screen/)
  clear(onRecord({ type: "buttons", items: [
    { label: "Won", action: "set", field: "stage", value: "Won", tone: "primary", confirm: "Mark it won?" },
    { label: "Lost", action: "set", field: "stage", value: "Lost", tone: "danger", confirm: "Mark it lost?" },
    { label: "Chased", action: "set", field: "last_contact", value: "2026-12-01" },
    { label: "Ten", action: "set", field: "qty", value: "10" },
    ] }))
  has(onRecord({ type: "buttons", items: [{ label: "A", action: "set", field: "nope", value: "x" }] }), /Lead has no field "nope"|Leads has no field "nope"/)
  has(onRecord({ type: "buttons", items: [{ label: "A", action: "set", field: "stage", value: "Nowhere" }] }), /Stage must be one of/)
  has(onRecord({ type: "buttons", items: [{ label: "A", action: "set", field: "stage" }] }), /"set" needs the value as words/)
  has(onRecord({ type: "buttons", items: [{ label: "A", action: "set", field: "stage", value: 5 as never }] }), /"set" needs the value as words/)
  has(onRecord({ type: "buttons", items: [{ label: "A", action: "set", field: "contract", value: "x" }] }), /can't set Contract/)
  has(onRecord({ type: "buttons", items: [{ label: "A", action: "set", field: "qty", value: "lots" }] }), /Quantity must be a number/)
  has(onRecord({ type: "buttons", items: [{ label: "A", action: "set", field: "_created", value: "x" }] }), /has no field "_created"/)
  // an add from a record page is fine
  clear(onRecord({ type: "buttons", items: [{ label: "Add lead", action: "add", list: "leads" }] }))
})

test("safeLink: https with a host, or mailto with an address; nothing else", () => {
  assert.equal(safeLink("https://example.com/a?b=1"), "https://example.com/a?b=1")
  assert.equal(safeLink("  https://example.com  "), "https://example.com/")
  assert.equal(safeLink("mailto:hi@example.com"), "mailto:hi@example.com")
  for (const bad of ["http://a.co", "javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,x", "file:///etc/passwd", "https://", "mailto:x", "https://a.co/\nx", "https://a.co/ b", 5, null, undefined, {}]) assert.equal(safeLink(bad), null, String(bad))
  assert.equal(safeLink(`https://a.co/${"x".repeat(500)}`), null)
})

// ---------- the op that sets a layout ----------

test("set_record_layout: bound by label, checked, cleared by an empty list, and never trusts unknown keys", () => {
  const s = base()
  const parts = JSON.stringify([
    { type: "record_header", subtitle: "Company", image: "Photo", contacts: ["Email", "Phone"], junk: 1, evil: "<script>" },
    { type: "file_list", field: "Contract", sort: "size", extra: true },
    { type: "comments", max: 5, x: 1 },
    { type: "progress", list: "leads", field: "Done", warn_below: 20 },
    { type: "gallery", list: "Leads", field: "Photo", title: "Name" },
    { type: "buttons", items: [{ label: "Won", action: "set", field: "Stage", value: "Won", tone: "primary", run: "duty", z: 1 }, { label: "New", action: "add", list: "Leads", data: { Stage: "New" } }] },
  ])
  const out = apply(s, [{ op: "set_record_layout", list: "Leads", parts }])
  assert.deepEqual(out.did, ["Set the record page layout of Leads"])
  const rec = out.spec.lists[0].record!
  assert.deepEqual(rec[0], { type: "record_header", subtitle: "company", image: "photo", contacts: ["email", "phone"] })
  assert.deepEqual(rec[1], { type: "file_list", field: "contract", sort: "size" })
  assert.deepEqual(rec[2], { type: "comments", max: 5 })
  assert.deepEqual(rec[3], { type: "progress", field: "done", warn_below: 20 })
  assert.deepEqual(rec[4], { type: "gallery", field: "photo", title: "name" })
  assert.deepEqual(rec[5], { type: "buttons", items: [{ label: "Won", action: "set", field: "stage", value: "Won", tone: "primary" }, { label: "New", action: "add", list: "leads", data: { stage: "New" } }] })
  assert.deepEqual(check(out.spec), [])
  assert.equal(JSON.stringify(s).includes("record\""), false, "the input spec is untouched")
  // empty clears
  const cleared = apply(out.spec, [{ op: "set_record_layout", list: "leads", parts: "[]" }])
  assert.equal("record" in cleared.spec.lists[0], false)
  assert.deepEqual(cleared.did, ["Cleared the record page layout of Leads"])
  assert.equal("record" in apply(out.spec, [{ op: "set_record_layout", list: "leads" }]).spec.lists[0], false)
  // refused: a table, an unknown list, a bad field, a screen-only setting
  assert.throws(() => apply(s, [{ op: "set_record_layout", list: "leads", parts: JSON.stringify([{ type: "table", list: "leads", columns: ["name"] }]) }]), /Leads' record page cannot hold a table/)
  assert.throws(() => apply(s, [{ op: "set_record_layout", list: "ghosts", parts: parts }]), /No list "ghosts"/)
  assert.throws(() => apply(s, [{ op: "set_record_layout", list: "leads", parts: JSON.stringify([{ type: "file_list", field: "company" }]) }]), /must be file or image/)
  assert.throws(() => apply(s, [{ op: "set_record_layout", list: "leads", parts: "not json" }]), /did not read as a list/)
  assert.throws(() => apply(s, [{ op: "set_record_layout", list: "leads", parts: JSON.stringify([{ type: "progress", list: "leads", target: 5 }]) }]), /on a record page it needs "field"/)
})

test("set_record_layout through the terse shape the plan uses", () => {
  const op = { op: "set_record_layout" as const, list: "leads", parts: JSON.stringify([{ type: "comments" }]) }
  assert.deepEqual(toTerse(op), { op: "set_record_layout", because: undefined, args: ["leads", op.parts] })
  const back = expandOp(toTerse(op))
  assert.equal(back.list, "leads"); assert.equal(back.parts, op.parts)
  assert.deepEqual(apply(base(), [back]).spec.lists[0].record, [{ type: "comments" }])
})

test("new blocks bind on a screen too (list and fields by label, unknown keys dropped)", () => {
  const out = bindParts(base(), [{ type: "gallery", list: "Leads", field: "Photo", title: "Name", junk: 1 } as never, { type: "progress", list: "Leads", sum: "Deal size", by: "Stage", target: 5 }])
  assert.deepEqual(out[0], { type: "gallery", list: "leads", field: "photo", title: "name" })
  assert.deepEqual(out[1], { type: "progress", list: "leads", sum: "value", by: "stage", target: 5 })
})

test("removing a field or list prunes the record layout and buttons; nothing else changes", () => {
  const s = base()
  s.lists[0].record = [
    { type: "record_header", subtitle: "company", image: "photo", contacts: ["email", "phone"] },
    { type: "file_list", field: "contract" },
    { type: "progress", field: "done" },
    { type: "gallery", field: "photo", title: "company" },
    { type: "buttons", items: [{ label: "Won", action: "set", field: "stage", value: "Won" }, { label: "Add", action: "add", list: "leads", data: { company: "Acme", stage: "New" } }] },
  ]
  s.screens.push({ key: "extra", name: "Extra", parts: [{ type: "progress", list: "leads", sum: "value", by: "stage", target: 5 }, { type: "gallery", list: "leads", field: "photo", caption: "company" }] })
  const noCompany = apply(s, [{ op: "remove_field", list: "leads", field: "company" }]).spec
  const rec = noCompany.lists[0].record!
  assert.deepEqual(rec[0], { type: "record_header", image: "photo", contacts: ["email", "phone"] })
  assert.deepEqual(rec[3], { type: "gallery", field: "photo" })
  assert.deepEqual((rec[4] as Extract<Part, { type: "buttons" }>).items[1].data, { stage: "New" })
  const noContract = apply(s, [{ op: "remove_field", list: "leads", field: "contract" }]).spec.lists[0].record!
  assert.deepEqual(noContract.map(p => p.type), ["record_header", "progress", "gallery", "buttons"])
  const noStage = apply(s, [{ op: "remove_field", list: "leads", field: "stage" }]).spec
  const btns = noStage.lists[0].record!.find(p => p.type === "buttons") as Extract<Part, { type: "buttons" }>
  assert.deepEqual(btns.items.map(i => i.label), ["Add"], "the set of the removed field goes")
  assert.deepEqual(btns.items[0].data, { company: "Acme" })
  const extra = noStage.screens.find(x => x.key === "extra")!.parts[0] as Extract<Part, { type: "progress" }>
  assert.equal(extra.by, undefined, "the screen's progress loses its split")
  const noPhoto = apply(s, [{ op: "remove_field", list: "leads", field: "photo" }]).spec
  assert.deepEqual(noPhoto.screens.find(x => x.key === "extra")!.parts.map(p => p.type), ["progress"], "a gallery on the removed picture field goes")
  // a list removal: another list's button that adds to it goes; the list's own layout goes with it
  const two = base()
  two.lists.push({ key: "notes", name: "Notes", one: "Note", title: "t", fields: [{ key: "t", label: "T", type: "text" }], record: [{ type: "buttons", items: [{ label: "Add lead", action: "add", list: "leads" }, { label: "Docs", action: "link", url: "https://a.co" }] }, { type: "comments" }] })
  delete two.crew
  two.screens.push({ key: "notes_all", name: "Notes", parts: [{ type: "table", list: "notes", columns: ["t"] }] })
  two.lists[0].record = [{ type: "buttons", items: [{ label: "Add note", action: "add", list: "notes" }] }]
  const gone = apply(two, [{ op: "remove_list", list: "leads" }]).spec
  assert.deepEqual(gone.lists.map(l => l.key), ["notes"])
  assert.deepEqual((gone.lists[0].record![0] as Extract<Part, { type: "buttons" }>).items.map(i => i.label), ["Docs"])
  const gone2 = apply(two, [{ op: "remove_list", list: "notes" }]).spec
  assert.equal("record" in gone2.lists[0], false, "the leads page had only a button to notes, so it has no layout left")
})

test("removing a screen drops the Open link of a section on a record page", () => {
  const s = base()
  s.lists[0].record = [{ type: "section", title: "S", open: "all_leads", parts: [{ type: "text", text: "x" }] }]
  const out = apply(s, [{ op: "remove_screen", screen: "all_leads" }]).spec
  assert.equal((out.lists[0].record![0] as Extract<Part, { type: "section" }>).open, undefined)
})

test("flatParts still walks screens only; a record layout is its own list", () => {
  const s = base()
  s.lists[0].record = [{ type: "comments" }]
  assert.equal(flatParts(s.screens.flatMap(x => x.parts)).some(p => p.type === "comments"), false)
  assert.equal(LIMITS.recordBlocks, 6)
})

// ---------- the pure sums ----------

test("progressOf: the percent is the truth, the bar is capped, amber is only below the warning", () => {
  assert.deepEqual(progressOf(31, 50, 50), { pct: 62, bar: 62, warn: false, over: false })
  assert.deepEqual(progressOf(10, 50, 50), { pct: 20, bar: 20, warn: true, over: false })
  assert.deepEqual(progressOf(25, 50, 50), { pct: 50, bar: 50, warn: false, over: false }, "exactly at the line is not below it")
  assert.deepEqual(progressOf(75, 50), { pct: 150, bar: 100, warn: false, over: true })
  assert.deepEqual(progressOf(-5, 50, 10), { pct: -10, bar: 0, warn: true, over: false })
  assert.deepEqual(progressOf(5, 0, 50), { pct: 0, bar: 0, warn: false, over: false })
  assert.deepEqual(progressOf(NaN, 10), { pct: 0, bar: 0, warn: false, over: false })
  assert.equal(progressWords({ value: 31000, target: 50000 }, "USD"), `${(31000).toLocaleString()} USD of ${(50000).toLocaleString()} USD`)
  assert.equal(progressWords({ value: 0, target: 100 }, "%"), "0% of 100%")
  assert.equal(progressWords({ value: 10500, target: 10000 }, "$"), `$${(10500).toLocaleString()} of $${(10000).toLocaleString()}`)
  assert.equal(progressWords({ value: 3, target: 5 }), "3 of 5")
})

const NOW = new Date(2026, 11, 2, 12, 0, 0).getTime()
let nid = 1
const rec = (data: Record<string, unknown>, createdAt = new Date(NOW).toISOString(), list = "leads"): Rec => ({ id: nid++, list, data, createdAt, updatedAt: createdAt, source: null })
const pic = (id: string, url: string | null = `https://files/${id}`): FileValue => ({ id, name: `${id}.png`, type: "image/png", size: 10, ...(url ? { url } : {}) })

test("progressBars: one bar of a sum or a count, or one per choice option up to 8", () => {
  const s = base(), l = s.lists[0]
  const rs = [rec({ stage: "Won", value: 30000 }), rec({ stage: "Won", value: 5000 }), rec({ stage: "New", value: 100 }), rec({ stage: "Lost", value: 999 }), rec({ stage: "Won", value: 7 }, undefined, "other")]
  const sum = progressBars({ type: "progress", list: "leads", sum: "value", target: 50000, where: [{ field: "stage", op: "not", value: "Lost" }], warn_below: 90 }, l, rs, NOW)
  assert.equal(sum.length, 1)
  assert.equal(sum[0].value, 35100); assert.equal(sum[0].pct, 70); assert.equal(sum[0].warn, true); assert.equal(sum[0].label, "Deal size")
  const count = progressBars({ type: "progress", list: "leads", target: 4 }, l, rs, NOW)
  assert.deepEqual([count[0].value, count[0].pct, count[0].label], [4, 100, "Leads"])
  const by = progressBars({ type: "progress", list: "leads", by: "stage", target: 1 }, l, rs, NOW)
  assert.deepEqual(by.map(b => [b.label, b.value]), [["New", 1], ["Contacted", 0], ["Replied", 0], ["Won", 2], ["Lost", 1]])
  assert.equal(by[3].over, true); assert.equal(by[3].bar, 100); assert.equal(by[3].pct, 200)
  const big = structuredClone(l); big.fields.push({ key: "k", label: "K", type: "choice", options: Array.from({ length: 11 }, (_, i) => `o${i}`) })
  assert.equal(progressBars({ type: "progress", list: "leads", by: "k", target: 1 }, big, [], NOW).length, 8)
})

test("recordProgress: a record's own number against its target; a percent defaults to 100", () => {
  const l = base().lists[0]
  const b = recordProgress({ type: "progress", field: "done", warn_below: 50 }, l, rec({ done: 30 }))!
  assert.deepEqual([b.pct, b.warn, b.label, b.target], [30, true, "Done", 100])
  assert.equal(recordProgress({ type: "progress", field: "done" }, l, rec({}))!, null)
  assert.equal(recordProgress({ type: "progress", field: "qty" }, l, rec({ qty: 5 })), null, "no target and not a percent: nothing")
  const q = recordProgress({ type: "progress", field: "qty", target: 4 }, l, rec({ qty: 6 }))!
  assert.deepEqual([q.pct, q.bar, q.over], [150, 100, true])
  assert.equal(recordProgress({ type: "progress", field: "nope" }, l, rec({ nope: 1 })), null)
  assert.equal(recordProgress({ type: "progress", field: "qty", target: 4 }, l, rec({ qty: "abc" })), null)
})

test("galleryPicks: the first picture with a link of each record, newest first, at most 24; none leaves it empty", () => {
  const rs = Array.from({ length: 30 }, (_, i) => rec({ photo: [pic(`a${i}`), pic(`b${i}`)] }, new Date(NOW + i * 1000).toISOString()))
  const picks = galleryPicks(rs, "leads", "photo")
  assert.equal(picks.length, 24)
  assert.equal(picks[0].file.id, "a29"); assert.equal(picks[23].file.id, "a6")
  const odd = [rec({ photo: [pic("x", null), pic("y")] }), rec({ photo: [] }), rec({}), rec({ photo: "junk" }), rec({ photo: [pic("z", null)] }), rec({ photo: [pic("o")] }, undefined, "other")]
  assert.deepEqual(galleryPicks(odd, "leads", "photo").map(x => x.file.id), ["y"], "a missing link, no picture, junk and another list are all left out")
  assert.deepEqual(galleryPicks([], "leads", "photo"), [])
  assert.deepEqual(recordPictures(rec({ photo: [pic("a"), pic("b", null), pic("c")] }), "photo").map(f => f.id), ["a", "c"])
  assert.deepEqual(recordPictures(rec({}), "photo"), [])
})

test("contactHref: Call keeps digits and a leading +, Email is encoded; empty or odd values give none", () => {
  assert.deepEqual(contactHref("phone", "+1 (415) 555-0100"), { href: "tel:+14155550100", label: "Call" })
  assert.deepEqual(contactHref("phone", "98765 43210"), { href: "tel:9876543210", label: "Call" })
  assert.deepEqual(contactHref("phone", "+91 98+765"), { href: "tel:+9198765", label: "Call" })
  assert.equal(contactHref("phone", "ext 12"), null)
  assert.equal(contactHref("phone", "\"><script>1</script>"), null)
  assert.equal(contactHref("phone", ""), null); assert.equal(contactHref("phone", null), null); assert.equal(contactHref("phone", 5), null)
  assert.deepEqual(contactHref("email", "a.b+c@example.com"), { href: "mailto:a.b%2Bc%40example.com", label: "Email" })
  assert.equal(contactHref("email", "a@b.co?subject=x&bcc=y@z.co"), contactHref("email", "a@b.co?subject=x&bcc=y@z.co"))
  assert.ok(!contactHref("email", "a@b.co?bcc=y@z.co")?.href.includes("?"), "no raw query reaches the link")
  for (const bad of ["", "nobody", "a b@c.co", "a@b", `${"x".repeat(250)}@b.co`, null, undefined, 7]) assert.equal(contactHref("email", bad), null, String(bad))
})

test("sortFiles: newest (the last added first), name, size", () => {
  const fs: FileValue[] = [{ id: "1", name: "b.pdf", type: "", size: 5 }, { id: "2", name: "a.pdf", type: "", size: 50 }, { id: "3", name: "c.pdf", type: "", size: 20 }]
  assert.deepEqual(sortFiles(fs).map(f => f.id), ["3", "2", "1"])
  assert.deepEqual(sortFiles(fs, "name").map(f => f.id), ["2", "1", "3"])
  assert.deepEqual(sortFiles(fs, "size").map(f => f.id), ["2", "3", "1"])
  assert.deepEqual(fs.map(f => f.id), ["1", "2", "3"], "the input is not reordered")
})

test("notesOf: the thread is the notes only, newest first, capped, text as it was written", () => {
  const row = (id: number, what: string, after: Record<string, unknown> | null, kind = "you", name = "You") => ({ id, by: { kind, name }, what, after, at: "2026-12-02T10:00:00.000Z" })
  const story = [row(5, "note", { note: "<b>hi</b>" }), row(4, "changed", { stage: "Won" }), row(3, "note", { note: "Asked for a quote.", need: "n1" }, "agent", "Closer"), row(2, "note", { note: "   " }), row(1, "note", null), row(0, "files", { added: "x" })]
  const t = notesOf(story)
  assert.deepEqual(t.map(n => n.id), [5, 3])
  assert.equal(t[0].text, "<b>hi</b>", "kept as plain text; the screen renders it as text")
  assert.deepEqual([t[1].by.name, t[1].need], ["Closer", "n1"])
  assert.equal(notesOf(Array.from({ length: 30 }, (_, i) => row(i + 1, "note", { note: `n${i}` })), 20).length, 20)
  assert.equal(notesOf(Array.from({ length: 30 }, (_, i) => row(i + 1, "note", { note: `n${i}` })), 3)[0].id, 30)
})

// ---------- the drawings, rendered on the server (no browser): empty states, the record scope, safe links ----------

test("the blocks draw their empty states and what a record holds, as text, with no broken image or raw link", async () => {
  // the screens' router listens to the window at import; there is none here
  const g = globalThis as Record<string, unknown>
  if (typeof g.addEventListener !== "function") g.addEventListener = () => {}
  const { createElement: h } = await import("react")
  const { renderToStaticMarkup } = await import("react-dom/server")
  const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query")
  const R = await import("./record-blocks")
  const s = base(), l = s.lists[0]
  const wrap = (el: unknown, scope?: { rec: Rec; list: typeof l }) => renderToStaticMarkup(h(QueryClientProvider, { client: new QueryClient() }, scope ? h(R.RecCtx.Provider, { value: scope }, el as never) : (el as never)))
  const noop = () => {}
  // gallery: no pictures is a quiet line, never an image tag
  const empty = wrap(h(R.GalleryBlock, { spec: s, part: { type: "gallery", list: "leads", field: "photo" }, recs: [rec({ name: "A" })], onOpen: noop }))
  assert.match(empty, /No pictures in leads yet\./); assert.ok(!/<img/.test(empty))
  const withPics = wrap(h(R.GalleryBlock, { spec: s, part: { type: "gallery", list: "leads", field: "photo", title: "name", columns: 4 }, recs: [rec({ name: "Ann", photo: [pic("a")] }), rec({ name: "Bo", photo: [pic("b", null)] })], onOpen: noop }))
  assert.equal((withPics.match(/<img/g) ?? []).length, 1, "a missing link is left out, not a broken image"); assert.match(withPics, /loading="lazy"/); assert.match(withPics, /alt="Ann"/); assert.match(withPics, /sm:grid-cols-4/); assert.match(withPics, /grid-cols-2/)
  const r1 = rec({ name: "Priya <b>", company: "Acme", email: "p@acme.co", phone: "+1 (415) 555-0100", photo: [pic("p")], done: 30, qty: 6 })
  const here = { rec: r1, list: l }
  assert.match(wrap(h(R.GalleryBlock, { spec: s, part: { type: "gallery", field: "photo" }, recs: [], onOpen: noop }), here), /<a href="https:\/\/files\/p" target="_blank" rel="noopener noreferrer"/)
  assert.match(wrap(h(R.GalleryBlock, { spec: s, part: { type: "gallery", field: "photo" }, recs: [], onOpen: noop }), { rec: rec({ name: "N" }), list: l }), /No pictures yet\./)
  // header: title escaped, subtitle, contact hrefs built from the value, never raw
  const head = wrap(h(R.RecordHeaderBlock, { part: { type: "record_header", subtitle: "company", image: "photo", contacts: ["email", "phone"] } }), here)
  assert.match(head, /Priya &lt;b&gt;/); assert.match(head, /Acme/); assert.match(head, /href="mailto:p%40acme\.co"/); assert.match(head, /href="tel:\+14155550100"/); assert.match(head, /Call/); assert.match(head, /Email/)
  const bare = wrap(h(R.RecordHeaderBlock, { part: { type: "record_header", contacts: ["email", "phone"] } }), { rec: rec({ name: "N", email: "nope", phone: "" }), list: l })
  assert.ok(!/href=/.test(bare), "an empty or odd value gives no button")
  // progress: the number says the truth, amber has words, over 100 is capped on the bar but told
  const low = wrap(h(R.ProgressBlock, { spec: s, part: { type: "progress", field: "done", warn_below: 50 }, recs: [] }), here)
  assert.match(low, /30%/); assert.match(low, /bg-warning/); assert.match(low, /Below 50% of the target/)
  const over = wrap(h(R.ProgressBlock, { spec: s, part: { type: "progress", field: "qty", target: 4 }, recs: [] }), here)
  assert.match(over, /150%/); assert.match(over, /width:100%/); assert.match(over, /Over the target/); assert.ok(!/bg-warning/.test(over))
  const screen = wrap(h(R.ProgressBlock, { spec: s, part: { type: "progress", list: "leads", by: "stage", target: 2 }, recs: [rec({ stage: "Won" })] }))
  assert.equal((screen.match(/role="progressbar"/g) ?? []).length, 5)
  assert.match(wrap(h(R.ProgressBlock, { spec: s, part: { type: "progress", list: "leads", target: 2 }, recs: [], preview: true })), /A progress bar shows here\./)
  // buttons: a link is an anchor with rel and target; an unsafe one is a disabled button; set is off a record page
  const btn = wrap(h(R.ButtonsBlock, { app: "x", part: { type: "buttons", items: [{ label: "Docs", action: "link", url: "https://a.co/d" }, { label: "Bad", action: "link", url: "javascript:alert(1)" }, { label: "Won", action: "set", field: "stage", value: "Won" }, { label: "Add", action: "add", list: "leads" }] }, onOpen: noop }))
  assert.match(btn, /<a [^>]*href="https:\/\/a\.co\/d"[^>]*target="_blank"[^>]*rel="noopener noreferrer"/); assert.ok(!/javascript:/.test(btn))
  assert.equal((btn.match(/disabled=""/g) ?? []).length, 2, "the bad link and the set off a record page are disabled")
  // comments: the box and its empty state shape (data loads in the browser)
  const box = wrap(h(R.CommentsBlock, { app: "x", part: { type: "comments" } }), here)
  assert.match(box, /Write a comment/); assert.match(box, />Post</)
  assert.ok(!/Write a comment/.test(wrap(h(R.CommentsBlock, { app: "x", part: { type: "comments", post: false } }), here)), "post false has no box")
})

test("RecordView (source check: rendering it needs Vite's module glob): the layout draws above Details, scoped to the record, and only for a saved one", async () => {
  const { readFileSync } = await import("node:fs")
  const src = readFileSync(new URL("./parts.tsx", import.meta.url), "utf8")
  const at = (x: string) => src.indexOf(x)
  assert.ok(at("<RecCtx.Provider value={{ rec, list: l }}>") > 0 && at("<RecCtx.Provider") < at('<DetailSection title="Details" bare>'), "the layout is above Details")
  assert.ok(at("const layout = rec && Array.isArray(l.record) && l.record.length ? l.record : null") > 0, "no record or no layout: nothing is drawn")
  assert.ok(at('c.what === "note"') > 0 && at("flatParts(layout).some(p => p.type === \"comments\")") > 0, "a comments block takes the notes out of What happened")
  assert.ok(at("{rec && <Related") > at('<DetailSection title="Details" bare>'), "Related stays under Details")
})
