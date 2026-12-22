// Blocks B2: cards, calendar, chart, form, filter; looks on numbers, board, cards and calendar; code's pick of a look; and the pure
// helpers each block draws from (views.ts). Run with `npm test`. The planner's fill is tested with a stubbed model in
// server/looks-b2.test.ts.
import { test } from "node:test"
import assert from "node:assert/strict"
import { check, flatParts, homeOf, LIMITS, type AppSpec, type Part, type Rec } from "./spec"
import { apply, bindParts, fillLooks } from "./ops"
import { BLOCKS, LOOKS, LOOK_WORDS, lookFor, looksThatFit, pickLook } from "./blocks"
import { RECIPES, recipeOf } from "./recipes"
import { addDays, agenda, axisTicks, calendarDays, capDay, capGroups, capList, chartGroups, formValue, dayKey, formCheck, monthGrid, narrow, passes, readFilter, todayKey, weekly, weekStart, whenRange, writeFilter, NO_FILTER } from "./views"

const leads = () => structuredClone(recipeOf("leads")!.spec)
const withScreen = (parts: Part[]): AppSpec => { const s = leads(); s.screens[0].parts = parts; return s }
const one = (p: Part) => check(withScreen([p]))
const has = (out: string[], re: RegExp) => assert.ok(out.some(x => re.test(x)), `expected ${re} in: ${out.join(" | ")}`)
const board: Part = { type: "board", list: "leads", group: "stage", card: ["company"], total: "value" }

// a fixed "now": Wednesday 2 Dec 2026, midday local
const NOW = new Date(2026, 11, 2, 12, 0, 0).getTime()
let nid = 1
const rec = (data: Record<string, unknown>, createdAt = new Date(NOW).toISOString(), list = "leads"): Rec => ({ id: nid++, list, data, createdAt, updatedAt: createdAt, source: null })

// ---------- check(): each new block, good and bad ----------

test("cards: good, and each bad setting in a plain sentence", () => {
  assert.deepEqual(one({ type: "cards", list: "leads", fields: ["company", "email"], status: "stage", sort: { field: "value", desc: true }, where: [{ field: "stage", op: "not", value: "Lost" }] }), [])
  assert.deepEqual(one({ type: "cards", list: "leads", title: "company", fields: ["email", "phone", "value", "source"] }), [])
  has(one({ type: "cards", list: "leads", fields: [] }), /cards show 1 to 4 fields/)
  has(one({ type: "cards", list: "leads", fields: ["name", "email", "phone", "value", "source"] }), /cards show 1 to 4 fields/)
  has(one({ type: "cards", list: "leads", fields: ["nope"] }), /Leads has no field "nope"/)
  has(one({ type: "cards", list: "leads", fields: ["email"], status: "company" }), /cards status: "Company" must be choice/)
  has(one({ type: "cards", list: "leads", fields: ["email"], image: "company" }), /cards image: "Company" must be url/)
  has(one({ type: "cards", list: "ghosts", fields: ["email"] }), /no list "ghosts"/)
})

test("calendar: good, and bad", () => {
  assert.deepEqual(one({ type: "calendar", list: "leads", date: "next_follow_up", end: "last_contact", color: "stage" }), [])
  has(one({ type: "calendar", list: "leads", date: "company" }), /calendar date: "Company" must be date/)
  has(one({ type: "calendar", list: "leads", date: "next_follow_up", end: "value" }), /calendar end: "Deal size" must be date/)
  has(one({ type: "calendar", list: "leads", date: "next_follow_up", color: "email" }), /calendar colour: "Email" must be choice/)
})

test("chart: good, and bad", () => {
  for (const ok of [
    { type: "chart", list: "leads", kind: "bars", by: "stage" },
    { type: "chart", list: "leads", kind: "donut", by: "source", sum: "value" },
    { type: "chart", list: "leads", kind: "line", by: { field: "_created", bucket: "week" } },
    { type: "chart", list: "leads", kind: "area", by: { field: "next_follow_up", bucket: "month" }, sum: "value" },
  ] as Part[]) assert.deepEqual(one(ok), [], JSON.stringify(ok))
  has(one({ type: "chart", list: "leads", kind: "pie" as never, by: "stage" }), /the kind is bars, line, donut or area/)
  has(one({ type: "chart", list: "leads", kind: "bars", by: "company" }), /chart by: "Company" must be choice/)
  has(one({ type: "chart", list: "leads", kind: "bars", by: { field: "company", bucket: "week" } }), /chart by: "Company" must be date/)
  has(one({ type: "chart", list: "leads", kind: "bars", by: { field: "_created", bucket: "day" as never } }), /by week or by month/)
  has(one({ type: "chart", list: "leads", kind: "bars", by: 3 as never }), /"by" is a choice field/)
  has(one({ type: "chart", list: "leads", kind: "donut", by: { field: "_created", bucket: "week" } }), /a donut .* by a choice field/)
  has(one({ type: "chart", list: "leads", kind: "bars", by: "stage", sum: "company" }), /chart sum: "Company" must be number or money/)
})

test("form: good, and bad", () => {
  assert.deepEqual(one({ type: "form", list: "leads", fields: ["name", "email", "stage", "value", "next_follow_up", "notes"], required: ["name", "email"], button: "Add a lead" }), [])
  has(one({ type: "form", list: "leads", fields: [] }), /asks for 1 to 12 fields/)
  has(one({ type: "form", list: "leads", fields: Array(13).fill("name") }), /asks for 1 to 12 fields/)
  has(one({ type: "form", list: "leads", fields: ["email"] }), /must ask for Name, which names each lead/)
  has(one({ type: "form", list: "leads", fields: ["name"], required: ["email"] }), /"email" is required but not on the form/)
  has(one({ type: "form", list: "leads", fields: ["name"], button: "x".repeat(31) }), /1 to 30 characters/)
  has(one({ type: "form", list: "leads", fields: ["name"], button: " " }), /1 to 30 characters/)
  has(one({ type: "form", list: "leads", fields: ["name", "_created"] }), /filled in by itself/)
})

test("filter: good, bad, and one per list on a screen", () => {
  assert.deepEqual(one({ type: "filter", list: "leads", search: ["name", "company", "email"], chip: "stage", date: "next_follow_up" }), [])
  assert.deepEqual(one({ type: "filter", list: "leads", date: "_created" }), [])
  has(one({ type: "filter", list: "leads", search: ["name", "company", "email", "phone"] }), /at most 3 fields/)
  has(one({ type: "filter", list: "leads", search: ["value"] }), /filter search: "Deal size" must be text or long or email or phone or url/)
  has(one({ type: "filter", list: "leads", chip: "company" }), /filter chips: "Company" must be choice/)
  has(one({ type: "filter", list: "leads", date: "stage" }), /filter date: "Stage" must be date/)
  has(one({ type: "filter", list: "leads" }), /give it something to filter by/)
  const f: Part = { type: "filter", list: "leads", chip: "stage" }
  has(check(withScreen([f, board, { type: "section", title: "S", parts: [f] }])), /one filter for Leads on a screen, not two/)
  assert.deepEqual(check(withScreen([f, board])), [])
})

test("looks: each type's own names, unknown refused, and the ones that need a setting", () => {
  for (const [type, looks] of Object.entries(LOOKS)) assert.equal(looks.length, 4, type)
  const ok: Part[] = [
    { type: "numbers", items: [{ label: "All", list: "leads" }], look: "trend" },
    { ...board, look: "totals" } as Part,
    { type: "board", list: "leads", group: "stage", card: ["company"], look: "lanes", lanes: "source" },
    { type: "board", list: "leads", group: "stage", card: ["company"], look: "stack" },
    { type: "cards", list: "leads", fields: ["company"], look: "compact" },
    { type: "calendar", list: "leads", date: "next_follow_up", look: "agenda" },
  ]
  assert.deepEqual(check(withScreen(ok)), [])
  has(one({ type: "numbers", items: [{ label: "All", list: "leads" }], look: "month" }), /"month" is not a numbers look \(strip, big, trend, list\)/)
  has(one({ type: "cards", list: "leads", fields: ["company"], look: "columns" }), /"columns" is not a cards look/)
  has(one({ type: "table", list: "leads", columns: ["name"], look: "striped" } as never), /a table has one look; leave "look" out/)
  has(one({ type: "board", list: "leads", group: "stage", card: ["company"], look: "lanes" }), /the lanes look needs "lanes"/)
  has(one({ type: "board", list: "leads", group: "stage", card: ["company"], look: "totals" }), /the totals look needs a total/)
  has(one({ type: "board", list: "leads", group: "stage", card: ["company"], lanes: "company" }), /board lanes: "Company" must be choice/)
  has(one({ type: "board", list: "leads", group: "stage", card: ["company"], lanes: "stage" }), /lanes and columns are the same field/)
  has(one({ type: "cards", list: "leads", fields: ["company"], look: "image" }), /the image look needs "image"/)
})

test("the 12-block cap and the depth rule hold with the new blocks", () => {
  const c: Part = { type: "cards", list: "leads", fields: ["company"] }
  assert.equal(LIMITS.blocks, 12)
  assert.deepEqual(check(withScreen(Array(12).fill(c))), [])
  has(check(withScreen(Array(13).fill(c))), /at most 12 blocks/)
  const sec = (parts: Part[]): Part => ({ type: "section", title: "S", parts })
  has(check(withScreen([sec([sec([sec([c])])])])), /nest at most 2 deep/)
})

// ---------- the planner's words ----------

test("PARTS teaches the new blocks and the looks, and stays under 7,500 characters (B4 raised it from 5,500: six more blocks and the record layout line)", async () => {
  const { PARTS } = await import("./server/ai")
  assert.ok(PARTS.length < 7500, `PARTS is ${PARTS.length}`)
  for (const t of ["cards", "calendar", "chart", "form", "filter"]) {
    const b = BLOCKS.find(x => x.type === t)!
    assert.ok(b.words.length <= 300, `${t} is ${b.words.length}`)
    assert.ok(PARTS.includes(b.words), t)
  }
  assert.ok(PARTS.includes(LOOK_WORDS))
  assert.match(LOOK_WORDS, /lanes \(needs "lanes"\)/)
  assert.match(LOOK_WORDS, /totals \(needs "total"\)/)
  assert.match(BLOCKS.find(b => b.type === "chart")!.words, /never a screen's only block/)
})

// ---------- bind and prune ----------

test("bindParts binds each new block by label, and adds no setting that was not given", () => {
  const s = leads()
  const out = bindParts(s, [
    { type: "cards", list: "Leads", title: "Company", fields: ["Email", "Deal size"], status: "Stage", sort: { field: "Next follow-up" }, where: [{ field: "Stage", op: "not", value: "Lost" }] },
    { type: "calendar", list: "Lead", date: "Next follow-up", end: "Last contact", color: "Stage" },
    { type: "chart", list: "leads", kind: "bars", by: "Source", sum: "Deal size" },
    { type: "chart", list: "leads", kind: "line", by: { field: "Next follow-up", bucket: "week" } },
    { type: "chart", list: "leads", kind: "line", by: { field: "_created", bucket: "month" } },
    { type: "form", list: "Leads", fields: ["Name", "Email"], required: ["Name"] },
    { type: "filter", list: "Leads", search: ["Name", "Company"], chip: "Stage", date: "Next follow-up" },
    { type: "board", list: "Leads", group: "Stage", card: ["Company"], lanes: "Source", look: "lanes" },
  ] as Part[])
  assert.deepEqual(out[0], { type: "cards", list: "leads", title: "company", fields: ["email", "value"], status: "stage", sort: { field: "next_follow_up" }, where: [{ field: "stage", op: "not", value: "Lost" }] })
  assert.deepEqual(out[1], { type: "calendar", list: "leads", date: "next_follow_up", end: "last_contact", color: "stage" })
  assert.deepEqual(out[2], { type: "chart", list: "leads", kind: "bars", by: "source", sum: "value" })
  assert.deepEqual(out[3], { type: "chart", list: "leads", kind: "line", by: { field: "next_follow_up", bucket: "week" } })
  assert.deepEqual(out[4], { type: "chart", list: "leads", kind: "line", by: { field: "_created", bucket: "month" } })
  assert.deepEqual(out[5], { type: "form", list: "leads", fields: ["name", "email"], required: ["name"] })
  assert.deepEqual(out[6], { type: "filter", list: "leads", search: ["name", "company"], chip: "stage", date: "next_follow_up" })
  assert.equal((out[7] as { lanes?: string }).lanes, "source")
  assert.deepEqual(check(withScreen(out)), [])
  // nested in a layout too
  const nested = bindParts(s, [{ type: "tabs", tabs: [{ name: "A", parts: [{ type: "calendar", list: "Leads", date: "Next follow-up" }] }, { name: "B", parts: [{ type: "text", text: "x" }] }] }])
  assert.equal((flatParts(nested).find(p => p.type === "calendar") as { date: string }).date, "next_follow_up")
})

test("remove_field prunes the new blocks, and drops a block that stood on the field", () => {
  const parts: Part[] = [
    { type: "cards", list: "leads", title: "company", fields: ["company", "email"], status: "stage", sort: { field: "email" }, where: [{ field: "email", op: "filled" }] },
    { type: "calendar", list: "leads", date: "next_follow_up", end: "last_contact", color: "source" },
    { type: "chart", list: "leads", kind: "bars", by: "source", sum: "value" },
    { type: "form", list: "leads", fields: ["name", "email"], required: ["name", "email"] },
    { type: "filter", list: "leads", search: ["email"], chip: "source" },
    { type: "board", list: "leads", group: "stage", card: ["company"], total: "value", look: "totals", lanes: "source" },
  ]
  const s = withScreen(parts)
  assert.deepEqual(check(s), [])
  const email = apply(s, [{ op: "remove_field", list: "leads", field: "Email" }]).spec.screens[0].parts
  const cards = email.find(p => p.type === "cards") as Extract<Part, { type: "cards" }>
  assert.deepEqual(cards.fields, ["company"])
  assert.equal(cards.sort, undefined)
  assert.deepEqual(cards.where, [])
  assert.deepEqual((email.find(p => p.type === "form") as { fields: string[]; required: string[] }).fields, ["name"])
  assert.deepEqual((email.find(p => p.type === "form") as { required: string[] }).required, ["name"])
  assert.equal((email.find(p => p.type === "filter") as { search?: string[] }).search!.length, 0, "the chip is still there, so the filter stays")

  const source = apply(s, [{ op: "remove_field", list: "leads", field: "source" }]).spec.screens[0].parts
  assert.equal(source.some(p => p.type === "chart"), false, "a chart by the field goes")
  assert.equal((source.find(p => p.type === "calendar") as { color?: string }).color, undefined)
  const b = source.find(p => p.type === "board") as Extract<Part, { type: "board" }>
  assert.equal(b.lanes, undefined)
  assert.equal(b.look, "totals", "a look that did not need it stays")
  assert.equal((source.find(p => p.type === "filter") as { chip?: string }).chip, undefined, "the filter keeps its search")
  const both = apply(apply(s, [{ op: "remove_field", list: "leads", field: "source" }]).spec, [{ op: "remove_field", list: "leads", field: "email" }]).spec.screens[0].parts
  assert.equal(both.some(p => p.type === "filter"), false, "a filter with nothing left goes")

  const date = apply(s, [{ op: "remove_field", list: "leads", field: "next_follow_up" }]).spec.screens[0].parts
  assert.equal(date.some(p => p.type === "calendar"), false, "a calendar on the field goes")
  const value = apply(s, [{ op: "remove_field", list: "leads", field: "value" }]).spec.screens[0].parts
  assert.equal((value.find(p => p.type === "chart") as { sum?: string }).sum, undefined)
  const vb = value.find(p => p.type === "board") as Extract<Part, { type: "board" }>
  assert.equal(vb.total, undefined)
  assert.equal(vb.look, undefined, "the totals look goes with the total")

  // a lanes board loses its look with its lanes
  const lanes = apply(withScreen([{ type: "board", list: "leads", group: "stage", card: ["company"], look: "lanes", lanes: "source" }]), [{ op: "remove_field", list: "leads", field: "source" }]).spec.screens[0].parts[0] as Extract<Part, { type: "board" }>
  assert.equal(lanes.look, undefined)
  assert.equal(lanes.lanes, undefined)
  // a cards block whose fields all leave goes; a section left empty goes with it
  const gone = apply(withScreen([{ type: "section", title: "S", parts: [{ type: "cards", list: "leads", fields: ["email"] }] }, { type: "text", text: "k" }]), [{ op: "remove_field", list: "leads", field: "email" }]).spec
  assert.deepEqual(gone.screens[0].parts, [{ type: "text", text: "k" }])
})

test("remove_list takes the new blocks of that list away, nested ones too", () => {
  const s = apply(leads(), [{ op: "add_list", name: "Rooms", fields: [{ label: "Name", type: "text" }, { label: "Booked", type: "date" }] }]).spec
  s.screens[0].parts = [
    { type: "columns", cols: [[{ type: "cards", list: "rooms", fields: ["name"] }], [{ type: "calendar", list: "rooms", date: "booked" }]] },
    { type: "filter", list: "rooms", search: ["name"] }, { type: "form", list: "rooms", fields: ["name"] }, { type: "chart", list: "rooms", kind: "line", by: { field: "_created", bucket: "week" } },
    board,
  ]
  assert.deepEqual(check(s), [])
  const out = apply(s, [{ op: "remove_list", list: "rooms" }]).spec
  assert.deepEqual(out.screens[0].parts, [board])
})

// ---------- code's pick of a look ----------

test("pickLook is stable, varies by build, and only picks looks that fit", () => {
  assert.equal(pickLook("b1", "board", 0), pickLook("b1", "board", 0))
  assert.equal(pickLook("b1", "table", 0), "", "a type with one look gets none")
  for (let i = 0; i < 300; i++) {
    const seed = `build-${i}`
    assert.ok(["columns", "stack"].includes(pickLook(seed, "board", i, {})), "no lanes without lanes, no totals without total")
    assert.ok(["columns", "stack", "totals"].includes(pickLook(seed, "board", i, { total: "value" })))
    assert.ok(["tile", "row", "compact"].includes(pickLook(seed, "cards", i, {})), "no image look without an image field")
    assert.ok(LOOKS.calendar.includes(pickLook(seed, "calendar", i)))
    assert.ok(LOOKS.numbers.includes(pickLook(seed, "numbers", i)))
  }
  const seen = new Set(Array.from({ length: 40 }, (_, i) => pickLook(`seed-${i}`, "numbers", 0)))
  assert.equal(seen.size, 4, "different builds land on every look")
  assert.deepEqual(looksThatFit("board", { lanes: "source", total: "value" }), ["columns", "lanes", "stack", "totals"])
})

test("fillLooks fills only what is missing, never over a set look, and the spec still passes", () => {
  const s = withScreen([board, { type: "board", list: "leads", group: "stage", card: ["company"], look: "stack" }, { type: "table", list: "leads", columns: ["name"] }, { type: "cards", list: "leads", fields: ["company"] }, { type: "section", title: "S", parts: [{ type: "calendar", list: "leads", date: "next_follow_up" }] }])
  s.home = [{ type: "numbers", items: [{ label: "All", list: "leads" }] }]
  const out = fillLooks(structuredClone(s), "build-1")
  const all = flatParts([...out.screens.flatMap(x => x.parts), ...out.home!])
  for (const p of all) if (LOOKS[p.type]) assert.ok((p as { look?: string }).look, p.type)
  assert.equal((all.filter(p => p.type === "board")[1] as { look: string }).look, "stack", "kept")
  assert.equal("look" in all.find(p => p.type === "table")!, false)
  assert.deepEqual(check(out), [])
  assert.deepEqual(fillLooks(structuredClone(s), "build-1"), out, "the same build picks the same")
})

test("an app with no looks gets none from anything but the plan: changes, check, homeOf", () => {
  const looks = (s: AppSpec) => flatParts([...s.screens.flatMap(x => x.parts), ...homeOf(s)]).filter(p => "look" in p)
  for (const r of RECIPES) {
    const s = structuredClone(r.spec)
    assert.equal(looks(s).length, 0, r.key)
    check(s); homeOf(s)
    assert.equal(looks(s).length, 0, `${r.key}: read only`)
  }
  const s = leads()
  const out = apply(s, [
    { op: "add_field", list: "leads", label: "City", type: "text" },
    { op: "change_screen", screen: "pipeline", parts: JSON.stringify([{ type: "board", list: "Leads", group: "Stage", card: ["Company"] }, { type: "cards", list: "leads", fields: ["company"] }]) },
    { op: "add_screen", name: "Dates", parts: JSON.stringify([{ type: "calendar", list: "leads", date: "next_follow_up" }]) },
    { op: "set_overview", numbers: JSON.stringify([{ label: "All", list: "leads" }]) },
  ]).spec
  assert.equal(looks(out).length, 0)
})

test("on a phone the wide looks draw as their phone default; no look is today's look", () => {
  assert.equal(lookFor("board", "columns", true), "stack")
  assert.equal(lookFor("board", "totals", true), "stack")
  assert.equal(lookFor("calendar", "month", true), "agenda")
  assert.equal(lookFor("cards", "tile", true), "compact")
  assert.equal(lookFor("board", "columns", false), "columns")
  assert.equal(lookFor("board", "lanes", true), "lanes")
  assert.equal(lookFor("board", undefined, true), "", "no look: today's board (stage pills on a phone)")
  assert.equal(lookFor("numbers", undefined, false), "")
  assert.equal(lookFor("cards", undefined, false), "tile")
  assert.equal(lookFor("cards", undefined, true), "compact")
  assert.equal(lookFor("calendar", undefined, true), "agenda")
  assert.equal(lookFor("calendar", "nope", false), "month", "an unknown look draws the default")
})

// ---------- chart ----------

test("chart groups: counts and sums by a choice, in option order, none left out", () => {
  const s = leads(), l = s.lists[0]
  const rs = [rec({ stage: "New", value: 100 }), rec({ stage: "New", value: 50 }), rec({ stage: "Won", value: 1000 }), rec({ stage: "won", value: "7" }), rec({}), rec({ stage: "Odd" })]
  const count = chartGroups({ type: "chart", list: "leads", kind: "bars", by: "stage" }, l, rs, NOW)
  assert.deepEqual(count.map(g => [g.label, g.value]), [["New", 2], ["Contacted", 0], ["Replied", 0], ["Won", 2], ["Lost", 0], ["Odd", 1], ["No stage", 1]])
  const sum = chartGroups({ type: "chart", list: "leads", kind: "bars", by: "stage", sum: "value" }, l, rs, NOW)
  assert.equal(sum.find(g => g.label === "Won")!.value, 1007)
  assert.equal(sum.find(g => g.label === "No stage")!.value, 0, "an empty sum counts 0")
  const where = chartGroups({ type: "chart", list: "leads", kind: "bars", by: "stage", where: [{ field: "stage", op: "is", value: "New" }] }, l, rs, NOW)
  assert.equal(where.reduce((t, g) => t + g.value, 0), 2)
  assert.equal(chartGroups({ type: "chart", list: "leads", kind: "bars", by: "stage" }, l, [rec({ stage: "New" }, undefined, "other")], NOW).reduce((t, g) => t + g.value, 0), 0, "only its own list")
})

test("chart groups: past 12 the rest are summed as Other", () => {
  const s = leads(), l = s.lists[0]
  const rs = Array.from({ length: 15 }, (_, i) => rec({ company: `C${i}`, source: `S${i}` }))
  const g = chartGroups({ type: "chart", list: "leads", kind: "bars", by: "source" }, l, rs, NOW)
  assert.equal(g.length, LIMITS.chartGroups)
  assert.equal(g.at(-1)!.label, "Other")
  assert.equal(g.reduce((t, x) => t + x.value, 0), 15, "nothing lost")
})

test("chart over time: the last 8 weeks (Monday first, oldest left) or 6 months; outside is not counted", () => {
  const s = leads(), l = s.lists[0]
  const at = (d: string) => new Date(`${d}T10:00:00`).toISOString()
  const rs = [
    rec({}, at("2026-12-01")), rec({}, at("2026-11-30")), // this week (Mon 30 Nov)
    rec({}, at("2026-11-29")), // the week before (Sun 29 Nov)
    rec({}, at("2026-10-12")), // the oldest bar: the week of Mon 12 Oct
    rec({}, at("2026-10-11")), // the day before it: out
    rec({}, at("2026-12-09")), // the future: out
  ]
  const w = chartGroups({ type: "chart", list: "leads", kind: "line", by: { field: "_created", bucket: "week" } }, l, rs, NOW)
  assert.equal(w.length, 8)
  assert.equal(w[0].key, "2026-10-12", "8 weeks: Oct 12 to the week of Nov 30")
  assert.equal(w.at(-1)!.key, "2026-11-30")
  assert.deepEqual(w.map(g => g.value), [1, 0, 0, 0, 0, 0, 1, 2])
  assert.equal(w.at(-1)!.label, "30 Nov")
  // a date field holds date-only strings: they stay on their own day
  const due = [rec({ next_follow_up: "2026-07-31" }), rec({ next_follow_up: "2026-08-01" }), rec({ next_follow_up: "2026-12-31" }), rec({ next_follow_up: "2026-06-30" })]
  const m = chartGroups({ type: "chart", list: "leads", kind: "bars", by: { field: "next_follow_up", bucket: "month" }, sum: undefined }, l, due, NOW)
  assert.deepEqual(m.map(g => g.label), ["Jul", "Aug", "Sep", "Oct", "Nov", "Dec"])
  assert.deepEqual(m.map(g => g.value), [1, 1, 0, 0, 0, 1])
})

test("numbers' trend: 8 weekly values of the matching records, oldest first", () => {
  const at = (d: string) => new Date(`${d}T10:00:00`).toISOString()
  const rs = [rec({ stage: "Won", value: 5 }, at("2026-12-01")), rec({ stage: "Won", value: 7 }, at("2026-11-24")), rec({ stage: "New", value: 100 }, at("2026-11-24"))]
  assert.deepEqual(weekly({ label: "Won", list: "leads", where: [{ field: "stage", op: "is", value: "Won" }] }, rs, NOW), [0, 0, 0, 0, 0, 0, 1, 1])
  assert.deepEqual(weekly({ label: "Value", list: "leads", sum: "value" }, rs, NOW), [0, 0, 0, 0, 0, 0, 107, 5])
})

// ---------- calendar ----------

test("calendar days: date-only values stay on their day in any time zone; spans; no date is counted", () => {
  const was = process.env.TZ
  try {
    for (const tz of ["America/Los_Angeles", "Asia/Kolkata", "Pacific/Auckland", "UTC"]) {
      process.env.TZ = tz
      assert.equal(dayKey("2026-12-01"), "2026-12-01", tz)
      const { days, undated } = calendarDays([rec({ next_follow_up: "2026-12-01" }), rec({ next_follow_up: "2026-12-03", last_contact: "2026-12-05" }), rec({}), rec({ next_follow_up: "not a date" })], "next_follow_up", "last_contact")
      assert.deepEqual([...days.keys()].sort(), ["2026-12-01", "2026-12-03", "2026-12-04", "2026-12-05"], tz)
      assert.equal(undated, 2)
    }
  } finally { if (was === undefined) delete process.env.TZ; else process.env.TZ = was }
  // an end before the start is the start alone; a long span stops at 62 days
  assert.equal(calendarDays([rec({ next_follow_up: "2026-12-10", last_contact: "2026-12-01" })], "next_follow_up", "last_contact").days.size, 1)
  assert.equal(calendarDays([rec({ next_follow_up: "2026-01-01", last_contact: "2027-12-31" })], "next_follow_up", "last_contact").days.size, 63)
})

test("calendar grids: a month as whole Monday weeks, the agenda's next 30 days and Earlier", () => {
  const g = monthGrid("2026-12-15")
  assert.equal(g[0][0], "2026-11-30")
  assert.ok(g.every(w => w.length === 7))
  assert.equal(g.at(-1)!.at(-1), "2027-01-03")
  assert.equal(monthGrid("2026-02-01").length, 5) // Feb 2026 starts on a Sunday
  assert.equal(weekStart("2026-12-06"), "2026-11-30")
  assert.equal(addDays("2026-12-31", 1), "2027-01-01")
  const { days } = calendarDays([rec({ next_follow_up: "2026-11-20" }), rec({ next_follow_up: "2026-12-02" }), rec({ next_follow_up: "2027-01-01" }), rec({ next_follow_up: "2027-01-02" })], "next_follow_up")
  const a = agenda(days, "2026-12-02")
  assert.deepEqual(a.next.map(([k]) => k), ["2026-12-02", "2027-01-01"])
  assert.deepEqual(a.earlier.map(([k]) => k), ["2026-11-20"])
  assert.equal(todayKey(NOW), "2026-12-02")
})

// ---------- filter ----------

test("filter: search every word across the search fields, chips, and date ranges", () => {
  const f: Extract<Part, { type: "filter" }> = { type: "filter", list: "leads", search: ["name", "company"], chip: "stage", date: "next_follow_up" }
  const a = rec({ name: "Asha Rao", company: "Northwind", stage: "New", next_follow_up: "2026-12-03", email: "x@acme.io" })
  const b = rec({ name: "Leo Park", company: "Lumen Dental", stage: "Won", next_follow_up: "2026-11-10" })
  const c = rec({ name: "Mina", stage: "Contacted" })
  const go = (s: Partial<typeof NO_FILTER>) => [a, b, c].filter(r => passes(r, f, { ...NO_FILTER, ...s }, NOW)).map(r => r.data.name)
  assert.deepEqual(go({}), ["Asha Rao", "Leo Park", "Mina"])
  assert.deepEqual(go({ q: "north" }), ["Asha Rao"])
  assert.deepEqual(go({ q: "leo dental" }), ["Leo Park"], "every word, across fields")
  assert.deepEqual(go({ q: "acme" }), [], "only the search fields are read")
  assert.deepEqual(go({ chips: ["new", "Won"] }), ["Asha Rao", "Leo Park"], "several chips, case ignored")
  assert.deepEqual(go({ when: "week" }), ["Asha Rao"], "this week: 30 Nov to 6 Dec")
  assert.deepEqual(go({ when: "month" }), ["Asha Rao"])
  assert.deepEqual(go({ when: "30" }), ["Leo Park"], "last 30 days: 3 Nov to 2 Dec")
  assert.deepEqual(go({ q: "a", chips: ["Contacted"] }), ["Mina"])
  assert.deepEqual(whenRange("week", NOW), ["2026-11-30", "2026-12-06"])
  assert.deepEqual(whenRange("30", NOW), ["2026-11-03", "2026-12-02"])
  assert.equal(whenRange("", NOW), null)
  // narrow touches only the filter's own list
  const other = rec({ name: "Room 1" }, undefined, "rooms")
  assert.deepEqual(narrow([a, b, other], f, { ...NO_FILTER, chips: ["Won"] }, NOW).map(r => r.data.name), ["Leo Park", "Room 1"])
  assert.equal(narrow([a, b], f, NO_FILTER, NOW).length, 2)
})

test("filter state lives in the URL query, and a second list's filter keys by its list", () => {
  const q = writeFilter("?add=1", "leads", true, { q: "asha", chips: ["New", "Won"], when: "week" })
  assert.equal(q, "?add=1&q=asha&chip=New%2CWon&when=week")
  assert.deepEqual(readFilter(q, "leads", true), { q: "asha", chips: ["New", "Won"], when: "week" })
  assert.equal(writeFilter(q, "leads", true, NO_FILTER), "?add=1", "clearing takes its keys out")
  const two = writeFilter("", "rooms", false, { q: "big", chips: [], when: "" })
  assert.equal(two, "?q.rooms=big")
  assert.deepEqual(readFilter(two, "rooms", false), { q: "big", chips: [], when: "" })
  assert.deepEqual(readFilter("?when=forever", "leads", true).when, "", "an unknown range reads as any time")
})

// ---------- form ----------

test("form check: required and the title are needed, values are checked by their type", () => {
  const l = leads().lists[0], fields = ["name", "email", "value", "next_follow_up", "stage"]
  assert.deepEqual(formCheck(l, fields, ["email"], {}).missing, ["Name", "Email"])
  assert.deepEqual(formCheck(l, fields, [], { name: "  " }).missing, ["Name"], "spaces are empty")
  const bad = formCheck(l, fields, [], { name: "Asha", email: "nope", value: "lots", stage: "Maybe" })
  assert.deepEqual(bad.missing, [])
  assert.deepEqual(bad.wrong, ["Email must be an email address.", "Deal size must be a number.", "Stage must be one of: New, Contacted, Replied, Won, Lost."])
  const good = formCheck(l, fields, ["email"], { name: "Asha", email: "ASHA@x.io", value: "$1,200", next_follow_up: "3/12/2026", stage: "won" })
  assert.deepEqual(good, { missing: [], wrong: [], data: { name: "Asha", email: "asha@x.io", value: 1200, next_follow_up: "2026-12-03", stage: "Won" } })
})

test("capDay and capList: a day shows 3 (2 and a +N past 3); lists stop at 50 with the rest counted", () => {
  const n = (k: number) => Array.from({ length: k }, (_, i) => i)
  assert.deepEqual(capDay(n(3)), { shown: [0, 1, 2], more: 0 })
  assert.deepEqual(capDay(n(4)), { shown: [0, 1], more: 2 })
  assert.equal(capDay(n(40)).more, 38)
  assert.equal(capList(n(50)).more, 0)
  assert.deepEqual([capList(n(120)).shown.length, capList(n(120)).more], [50, 70])
  const g = capGroups([["a", n(30)], ["b", n(30)], ["c", n(5)]] as [string, number[]][])
  assert.deepEqual([g.shown.map(([k, rs]) => `${k}${rs.length}`), g.more], [["a30", "b20"], 15])
})

test("check(): a system field is a date, a sort or a column, never a choice or a number", () => {
  has(one({ type: "board", list: "leads", group: "_created", card: ["company"] }), /_created/)
  has(one({ type: "board", list: "leads", group: "stage", card: ["company"], total: "_updated" }), /_updated/)
  has(one({ type: "chart", list: "leads", kind: "bars", by: "stage", sum: "_created" } as Part), /_created/)
  has(one({ type: "cards", list: "leads", fields: ["company"], status: "_created" } as Part), /_created/)
  has(one({ type: "calendar", list: "leads", date: "next_follow_up", color: "_updated" } as Part), /_updated/)
  has(one({ type: "filter", list: "leads", chip: "_created" } as Part), /_created/)
  has(one({ type: "numbers", items: [{ label: "x", list: "leads", sum: "_created" }] } as Part), /_created/)
  assert.deepEqual(one({ type: "calendar", list: "leads", date: "_created" } as Part), [])
  assert.deepEqual(one({ type: "table", list: "leads", columns: ["company", "_created"], sort: { field: "_updated", desc: true } }), [])
  assert.deepEqual(one({ type: "chart", list: "leads", kind: "bars", by: { field: "_created", bucket: "week" } } as Part), [])
  assert.deepEqual(one({ type: "filter", list: "leads", date: "_created" } as Part), [])
})
