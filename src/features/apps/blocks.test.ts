// Blocks (B1): the registry, the layouts, the Overview as blocks. Run with `npm test`.
import { test } from "node:test"
import assert from "node:assert/strict"
import { check, flatParts, homeOf, LIMITS, RECORD_ONLY, type AppSpec, type Part } from "./spec"
import { apply, bindParts } from "./ops"
import { BLOCK_TYPES, BLOCKS } from "./blocks"
import { RECIPES, recipeOf } from "./recipes"

const leads = () => structuredClone(recipeOf("leads")!.spec)
const board: Part = { type: "board", list: "leads", group: "stage", card: ["company"] }
const withScreen = (parts: Part[], home?: Part[]): AppSpec => { const s = leads(); s.screens[0].parts = parts; if (home) s.home = home; return s }
const sentences = (s: AppSpec) => check(s)

test("every recipe still passes check()", () => {
  for (const r of RECIPES) assert.deepEqual(check(r.spec), [], r.key)
})

test("homeOf: with no home it is today's page in today's order, and nothing is written", () => {
  for (const r of RECIPES) {
    const s = structuredClone(r.spec), before = JSON.stringify(s), first = s.screens[0]
    const home = homeOf(s)
    assert.deepEqual(home, [
      ...(s.overview.length ? [{ type: "numbers", items: s.overview }] : []),
      { type: "needs" }, { type: "crew" },
      { type: "section", title: first.name, open: first.key, parts: first.parts.filter(p => p.type !== "numbers") },
    ], r.key)
    assert.equal(JSON.stringify(s), before, "read only")
    assert.equal("home" in s, false)
    assert.deepEqual(check({ ...s, home }), [], `${r.key}: the default is itself sound`)
  }
})

test("homeOf: a spec's own home wins; no overview numbers and no screens are left out", () => {
  const s = leads(), own: Part[] = [{ type: "text", text: "Hello" }]
  s.home = own
  assert.equal(homeOf(s), own)
  const bare = leads(); bare.overview = []
  assert.deepEqual(homeOf(bare).map(p => p.type), ["needs", "crew", "section"])
  assert.deepEqual(homeOf({ ...bare, screens: [] }).map(p => p.type), ["needs", "crew"])
})

test("the registry has an entry for every type and the planner's words come from it", async () => {
  assert.deepEqual(BLOCK_TYPES, ["board", "table", "numbers", "cards", "calendar", "chart", "form", "filter", "needs", "crew", "activity", "text", "record_header", "file_list", "comments", "progress", "gallery", "buttons", "section", "columns", "tabs"])
  for (const b of BLOCKS) assert.ok(b.words.startsWith(`- ${b.type}:`) && b.words.includes("Example: {"), b.type)
  const { PARTS } = await import("./server/ai")
  for (const b of BLOCKS) assert.ok(PARTS.includes(b.words), b.type)
  assert.ok(PARTS.startsWith("Screen parts (a screen holds 1 to 12 blocks"))
  // the three lines that were there before are unchanged
  for (const line of [
    `- board: records as cards in columns by a choice field (stages, status). Use for anything that moves through steps. Not for lists without a choice field. Example: {"type":"board","list":"leads","group":"stage","card":["company","value"],"total":"value"}`,
    `- table: rows and columns, sortable, searchable; "where" narrows it to the rows that matter (a "Late" or "Follow up" screen). At most 8 columns. Example: {"type":"table","list":"leads","columns":["name","company","stage"],"sort":{"field":"next_follow_up"},"where":[{"field":"next_follow_up","op":"before_today"}]}`,
    `- numbers: up to 4 counts or sums; each opens the rows behind it. Example: {"type":"numbers","items":[{"label":"Open deals","list":"leads","sum":"value","where":[{"field":"stage","op":"not","value":"Won"}]}]}`,
  ]) assert.ok(PARTS.split("\n").includes(line))
  assert.ok(PARTS.includes("Conditions (\"where\")") && PARTS.includes("Field types:"))
  // every example in the registry is a block that passes check() on the leads app
  for (const b of BLOCKS) {
    const ex = JSON.parse(b.words.slice(b.words.indexOf("Example: ") + 9)) as Part
    // B4: the leads app gets a picture, a file and a percent field; a record-only block's example goes on the list's record page
    const s = leads(); const l = s.lists[0]
    l.fields.push({ key: "photo", label: "Photo", type: "image" }, { key: "contract", label: "Contract", type: "file" })
    if (RECORD_ONLY.includes(b.type)) l.record = [ex]; else s.screens.push({ key: "x", name: "X", parts: [ex] })
    assert.deepEqual(check(s), [], b.type)
  }
})

test("needs and crew", () => {
  assert.deepEqual(sentences(withScreen([board, { type: "needs" }, { type: "crew" }, { type: "needs", max: 5 }])), [])
  assert.match(sentences(withScreen([{ type: "needs", max: 0 }]))[0], /how many must be a whole number from 1 to 20/)
  assert.match(sentences(withScreen([{ type: "needs", max: 21 }]))[0], /from 1 to 20/)
})

test("activity", () => {
  assert.deepEqual(sentences(withScreen([{ type: "activity" }, { type: "activity", lists: ["leads"], max: 20 }])), [])
  assert.match(sentences(withScreen([{ type: "activity", lists: ["nope"] }]))[0], /activity: no list "nope"/)
  assert.match(sentences(withScreen([{ type: "activity", max: 21 }]))[0], /from 1 to 20/)
  assert.match(sentences(withScreen([{ type: "activity", max: 2.5 }]))[0], /whole number/)
})

test("text", () => {
  assert.deepEqual(sentences(withScreen([{ type: "text", text: "x".repeat(300), tone: "warning" }])), [])
  assert.match(sentences(withScreen([{ type: "text", text: "  " }]))[0], /needs words/)
  assert.match(sentences(withScreen([{ type: "text", text: "x".repeat(301) }]))[0], /at most 300 characters/)
  assert.match(sentences(withScreen([{ type: "text", text: "hi", tone: "loud" as never }]))[0], /plain, note or warning/)
})

test("section, columns and tabs: good and bad", () => {
  const good: Part[] = [
    { type: "section", title: "Pipeline", note: "All of it", open: "pipeline", parts: [board] },
    { type: "columns", cols: [[board], [{ type: "activity" }], [{ type: "text", text: "hi" }]] },
    { type: "tabs", tabs: [{ name: "A", parts: [board] }, { name: "B", parts: [{ type: "table", list: "leads", columns: ["name"] }] }] },
  ]
  assert.deepEqual(sentences(withScreen(good)), [])
  const one = (p: Part) => sentences(withScreen([p]))
  assert.match(one({ type: "section", title: "", parts: [board] })[0], /needs a title/)
  assert.match(one({ type: "section", title: "S", parts: [] })[0], /section "S" is empty/)
  assert.match(one({ type: "section", title: "S", open: "nowhere", parts: [board] })[0], /opens a screen that is not in the app/)
  assert.match(one({ type: "section", title: "S", open: "overview", parts: [board] })[0], /not in the app/, "overview is not a screen key to open")
  assert.match(one({ type: "columns", cols: [[board]] })[0], /2 or 3 columns/)
  assert.match(one({ type: "columns", cols: [[board], [board], [board], [board]] })[0], /2 or 3 columns/)
  assert.match(one({ type: "columns", cols: [[board], []] })[0], /a column is empty/)
  assert.match(one({ type: "tabs", tabs: [{ name: "A", parts: [board] }] })[0], /2 to 5 tabs/)
  assert.match(one({ type: "tabs", tabs: [0, 1, 2, 3, 4, 5].map(i => ({ name: `T${i}`, parts: [board] })) })[0], /2 to 5 tabs/)
  assert.match(one({ type: "tabs", tabs: [{ name: "A", parts: [board] }, { name: "B", parts: [] }] })[0], /tab "B" is empty/)
  assert.match(one({ type: "tabs", tabs: [{ name: " ", parts: [board] }, { name: "B", parts: [board] }] })[0], /every tab needs a name/)
  assert.match(one({ type: "map" } as never)[0], /"map" is not a part \(board, table, numbers, cards, calendar, chart, form, filter, needs, crew, activity, text, record_header, file_list, comments, progress, gallery, buttons, section, columns, tabs\)/)
})

test("blocks inside layouts are checked like any other", () => {
  const bad = sentences(withScreen([{ type: "columns", cols: [[{ type: "board", list: "leads", group: "email", card: ["nope"] }], [board]] }]))
  assert.ok(bad.some(x => x.includes('"Email" must be choice')), bad.join(" | "))
  assert.ok(bad.some(x => x.includes('no field "nope"')))
})

test("the 12-block cap counts layouts and what they hold", () => {
  const text: Part = { type: "text", text: "hi" }
  assert.equal(LIMITS.blocks, 12)
  assert.deepEqual(sentences(withScreen(Array(12).fill(text))), [])
  assert.match(sentences(withScreen(Array(13).fill(text)))[0], /at most 12 blocks/)
  // 1 section + 11 inside = 12 passes; 1 section + 12 inside = 13 refused
  const inSection = (n: number): Part => ({ type: "section", title: "S", parts: Array(n).fill(text) })
  assert.deepEqual(sentences(withScreen([inSection(11)])), [])
  assert.match(sentences(withScreen([inSection(12)]))[0], /at most 12 blocks/)
  // two columns holding 5 each plus the layout itself = 11; plus two more = 13
  const cols: Part = { type: "columns", cols: [Array(5).fill(text), Array(5).fill(text)] }
  assert.deepEqual(sentences(withScreen([cols])), [])
  assert.match(sentences(withScreen([cols, text, text]))[0], /at most 12 blocks/)
})

test("nesting: a layout may hold a layout once, not deeper", () => {
  const text: Part = { type: "text", text: "hi" }
  const sec = (parts: Part[]): Part => ({ type: "section", title: "S", parts })
  assert.deepEqual(sentences(withScreen([sec([sec([text])])])), [])
  assert.deepEqual(sentences(withScreen([{ type: "columns", cols: [[sec([text])], [text]] }])), [])
  const deep = sentences(withScreen([sec([sec([sec([text])])])]))
  assert.match(deep[0], /nest at most 2 deep/)
  assert.equal(deep.length, 1)
  assert.match(sentences(withScreen([{ type: "tabs", tabs: [{ name: "A", parts: [sec([{ type: "columns", cols: [[text], [text]] }])] }, { name: "B", parts: [text] }] }]))[0], /nest at most 2 deep/)
})

test("flatParts finds every block, nested ones included", () => {
  const s = withScreen([{ type: "numbers", items: [] }, { type: "tabs", tabs: [{ name: "A", parts: [{ type: "columns", cols: [[board], [{ type: "text", text: "x" }]] }] }, { name: "B", parts: [{ type: "table", list: "leads", columns: ["name"] }] }] }])
  assert.deepEqual(flatParts(s.screens[0].parts).map(p => p.type), ["numbers", "tabs", "columns", "board", "text", "table"])
  assert.deepEqual(flatParts(undefined), [])
  const b = flatParts(s.screens[0].parts).find(p => p.type === "board")
  assert.equal(b, board)
})

test("bindParts binds a board nested in columns, and activity lists, by label", () => {
  const s = leads()
  const out = bindParts(s, [{ type: "section", title: "S", parts: [{ type: "columns", cols: [[{ type: "board", list: "Leads", group: "Stage", card: ["Company"] }], [{ type: "activity", lists: ["Leads"] }]] }] }])
  const [b, a] = flatParts(out).filter(p => p.type === "board" || p.type === "activity")
  assert.deepEqual(b, { type: "board", list: "leads", group: "stage", card: ["company"], where: undefined, total: undefined })
  assert.deepEqual(a, { type: "activity", lists: ["leads"] })
  assert.deepEqual(bindParts(s, [{ type: "needs" }, { type: "crew" }, { type: "text", text: "x" }]), [{ type: "needs" }, { type: "crew" }, { type: "text", text: "x" }])
})

test("change_screen sets a screen with nested blocks, bound by label", () => {
  const { spec } = apply(leads(), [{ op: "change_screen", screen: "Pipeline", parts: JSON.stringify([{ type: "columns", cols: [[{ type: "board", list: "Leads", group: "Stage", card: ["Company"] }], [{ type: "activity" }]] }]) }])
  assert.deepEqual(check(spec), [])
  assert.equal(flatParts(spec.screens[0].parts).filter(p => p.type === "board").length, 1)
})

test("removing a field or a list takes it out of nested blocks too, and empty layouts go", () => {
  const s = withScreen([{ type: "columns", cols: [[board], [{ type: "section", title: "S", parts: [board] }]] }, { type: "text", text: "kept" }])
  const out = apply(s, [{ op: "remove_field", list: "leads", field: "Stage" }]).spec
  assert.deepEqual(out.screens[0].parts, [{ type: "text", text: "kept" }])
  const out2 = apply(withScreen([{ type: "tabs", tabs: [{ name: "A", parts: [board] }, { name: "B", parts: [{ type: "text", text: "t" }] }] }, { type: "text", text: "k" }]), [{ op: "remove_field", list: "leads", field: "Stage" }]).spec
  assert.deepEqual(out2.screens[0].parts, [{ type: "text", text: "t" }, { type: "text", text: "k" }], "tabs left with one fall into the screen")
  const calls = apply(leads(), [{ op: "add_list", name: "Calls", fields: [{ label: "Topic", type: "text" }] }]).spec
  calls.screens[0].parts = [{ type: "activity", lists: ["calls"] }, board]
  const gone = apply(calls, [{ op: "remove_list", list: "calls" }]).spec
  assert.deepEqual(gone.screens[0].parts, [board])
})

test("set_overview: without home it writes only spec.overview; with home it also replaces the first numbers block, or puts one on top", () => {
  const n = JSON.stringify([{ label: "All", list: "Leads" }])
  const plain = apply(leads(), [{ op: "set_overview", numbers: n }]).spec
  assert.deepEqual(plain.overview, [{ label: "All", list: "leads", sum: undefined, where: undefined }])
  assert.equal("home" in plain, false)

  const s = leads(); s.home = [{ type: "text", text: "hi" }, { type: "section", title: "S", parts: [{ type: "numbers", items: [{ label: "Old", list: "leads" }] }] }]
  const out = apply(s, [{ op: "set_overview", numbers: n }]).spec
  const nums = flatParts(out.home).filter(p => p.type === "numbers")
  assert.equal(nums.length, 1)
  assert.deepEqual((nums[0] as { items: unknown[] }).items.map(i => (i as { label: string }).label), ["All"])
  assert.equal(out.home![0].type, "text", "nothing put on top when one was found")

  const t = leads(); t.home = [{ type: "needs" }]
  const out2 = apply(t, [{ op: "set_overview", numbers: n }]).spec
  assert.deepEqual(out2.home!.map(p => p.type), ["numbers", "needs"])
})

test("change_screen on overview sets home (bound and checked); overview stays a reserved key", () => {
  const parts = JSON.stringify([{ type: "numbers", items: [{ label: "All", list: "Leads" }] }, { type: "section", title: "Board", open: "pipeline", parts: [{ type: "board", list: "Leads", group: "Stage", card: ["Company"] }] }])
  const { spec, did } = apply(leads(), [{ op: "change_screen", screen: "overview", parts }])
  assert.deepEqual(did, ["Changed the Overview"])
  assert.equal(spec.home!.length, 2)
  assert.equal((flatParts(spec.home).find(p => p.type === "board") as { group: string }).group, "stage")
  assert.deepEqual(homeOf(spec), spec.home)
  assert.deepEqual(spec.screens.map(s => s.key), leads().screens.map(s => s.key), "no screen was made")
  assert.throws(() => apply(leads(), [{ op: "change_screen", screen: "Overview" }]), /needs its blocks/)
  assert.throws(() => apply(leads(), [{ op: "change_screen", screen: "overview", parts: JSON.stringify([{ type: "section", title: "S", open: "ghost", parts: [board] }]) }]), /not in the app/)
  assert.throws(() => apply(leads(), [{ op: "change_screen", screen: "overview", parts: JSON.stringify([{ type: "board", list: "leads", group: "email", card: [] }]) }]), /must be choice/)
  const clash = leads(); clash.screens.push({ key: "overview", name: "O", parts: [board] })
  assert.ok(check(clash).some(x => x.includes("key must be new")))
})

test("a home is checked with the same rules; an empty one is refused", () => {
  assert.match(sentences(withScreen([board], []))[0], /Overview: needs at least one block/)
  assert.match(sentences(withScreen([board], [{ type: "section", title: "S", parts: [] }]))[0], /Overview: section "S" is empty/)
  assert.match(sentences(withScreen([board], [{ type: "numbers", items: Array(5).fill({ label: "x", list: "leads" }) }]))[0], /Overview: at most 4 numbers/)
  assert.match(sentences(withScreen([board], Array(13).fill({ type: "crew" })))[0], /Overview: at most 12 blocks/)
})

test("removing a screen drops a section's Open link to it", () => {
  const s = leads(); s.home = [{ type: "section", title: "S", open: "follow_up", parts: [board] }]
  const out = apply(s, [{ op: "remove_screen", screen: "follow_up" }]).spec
  assert.equal((out.home![0] as { open?: string }).open, undefined)
})

// ---------- review fixes ----------

test("a board needs fields on its cards; numbers needs items in a screen and in home", () => {
  const noCard = { type: "board", list: "leads", group: "stage" } as unknown as Part
  assert.ok(sentences(withScreen([noCard])).some(x => x.includes("a board needs at least one field on its cards")))
  assert.ok(sentences(withScreen([{ ...board, card: [] }])).some(x => x.includes("at least one field")))
  for (const bad of [{ type: "numbers" }, { type: "numbers", items: [] }] as unknown as Part[]) {
    assert.ok(sentences(withScreen([bad])).some(x => x.includes("numbers block needs")), "screen")
    assert.ok(sentences(withScreen([board], [bad])).some(x => x.includes("numbers block needs")), "home")
  }
  assert.deepEqual(sentences(withScreen([board])), [])
})

test("caps: section title and tab names 60, section note 120", () => {
  const t: Part = { type: "text", text: "x" }
  assert.deepEqual(sentences(withScreen([{ type: "section", title: "a".repeat(60), note: "b".repeat(120), parts: [t] }])), [])
  assert.ok(sentences(withScreen([{ type: "section", title: "a".repeat(61), parts: [t] }])).some(x => x.includes("section title holds at most 60")))
  assert.ok(sentences(withScreen([{ type: "section", title: "a", note: "b".repeat(121), parts: [t] }])).some(x => x.includes("note holds at most 120")))
  const tabs = (name: string): Part => ({ type: "tabs", tabs: [{ name, parts: [t] }, { name: "B", parts: [t] }] })
  assert.deepEqual(sentences(withScreen([tabs("n".repeat(60))])), [])
  assert.ok(sentences(withScreen([tabs("n".repeat(61))])).some(x => x.includes("tab name holds at most 60")))
})

test("BlockSafe: a throwing child shows the quiet line, the page does not throw", async () => {
  const { createElement: h } = await import("react")
  const { renderToString } = await import("react-dom/server")
  const { BlockSafe } = await import("./safe")
  assert.deepEqual(BlockSafe.getDerivedStateFromError(), { bad: true })
  const Boom = () => { throw new Error("secret") }
  const bad = new BlockSafe({ children: h(Boom) }); bad.state = { bad: true }
  assert.match(renderToString(h("div", null, bad.render() as never)), /This part could not be shown\./)
  assert.match(renderToString(h(BlockSafe, null, h("p", null, "fine"))), /fine/)
})

test("the plan preview wraps each block in BlockSafe (source check: rendering it needs the server and hooks)", async () => {
  const { readFileSync } = await import("node:fs")
  const src = readFileSync(new URL("../../widgets/kit/app_plan/view.tsx", import.meta.url), "utf8")
  assert.match(src, /<BlockSafe key=\{i\}><PartView[\s\S]*?preview \/><\/BlockSafe>/)
})
