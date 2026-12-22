import { test } from "node:test"
import assert from "node:assert/strict"
import { pickOf, shows, working } from "./sidebar"

const live = { status: "live" }, building = { status: "building" }, broken = { status: "broken" }, paused = { status: "paused" }
const draft = { status: "paused", draft: true }, held = { status: "live", held: "Paused: out of credits" }, heldDraft = { status: "live", draft: true, held: "Held" }

test("the sidebar shows live, building and broken; not paused, drafts or held", () => {
  assert.deepEqual([live, building, broken, paused, draft, held, heldDraft].map(working), [true, true, true, false, false, false, false])
})
test("each pick holds its own agents and All holds every one", () => {
  const all = [live, building, broken, paused, draft, held, heldDraft]
  assert.deepEqual(all.filter(a => shows(a, "live")), [live, building, broken])
  assert.deepEqual(all.filter(a => shows(a, "paused")), [paused, held])
  assert.deepEqual(all.filter(a => shows(a, "drafts")), [draft, heldDraft])
  assert.equal(all.filter(a => shows(a, "all")).length, all.length)
})
test("?show= wins; else Live, or All when nothing is live but agents exist", () => {
  assert.equal(pickOf("?show=paused", [live]), "paused")
  assert.equal(pickOf("?show=nope", [live]), "live")
  assert.equal(pickOf("", [live, paused]), "live")
  assert.equal(pickOf("", [paused, draft]), "all")
  assert.equal(pickOf("", []), "live")
})

// D379: groups. With none, the fold is one row per agent in the same order, so the board, sidebar and filters are unchanged.
import { foldGroups, rowOf, type Grp } from "./sidebar"
test("no groups: one row per agent, same order, each row reads as its agent", () => {
  const all = [live, building, broken, paused, draft, held, heldDraft]
  const rows = foldGroups(all)
  assert.deepEqual(rows.map(r => r.agent), all)
  assert.deepEqual(rows.map(rowOf), all)
  for (const p of ["live", "paused", "drafts", "all"] as const) assert.equal(rows.filter(r => shows(rowOf(r), p)).length, all.filter(a => shows(a, p)).length)
})
test("a group folds into one row at its first part's place and counts once in every pick", () => {
  const g: Grp = { id: "s", name: "Leave requests", path: "/automations/systems/s", size: 2 }
  const a = { ...live, id: "a" }, p1 = { ...live, id: "p1", group: g }, b = { ...paused, id: "b" }, p2 = { ...live, id: "p2", group: g }
  const rows = foldGroups([a, p1, b, p2])
  assert.equal(rows.length, 3)
  assert.equal(rows[1].group?.id, "s")
  assert.deepEqual(rows[1].parts?.map(x => x.id), ["p1", "p2"])
  assert.equal(rows.filter(r => shows(rowOf(r), "live")).length, 2)
  assert.equal(rows.filter(r => shows(rowOf(r), "all")).length, 3)
})
test("a group's one state: a part to set up, a draft, a hold, a pause", () => {
  const g: Grp = { id: "s", name: "x", path: "/x", size: 2 }
  const one = (parts: object[]) => rowOf({ group: g, parts: parts as never })
  assert.equal(one([live]).status, "building", "part 2 not built yet")
  assert.equal(shows(one([live]), "live"), true)
  assert.equal(shows(one([draft, draft]), "drafts"), true)
  assert.equal(shows(one([paused, paused]), "paused"), true)
  assert.equal(shows(one([live, paused]), "paused"), true, "any paused part pauses the group")
  assert.equal(shows(one([live, held]), "paused"), true)
  assert.equal(working(one([live, live])), true)
  assert.equal(working(one([live, draft])), false)
})
test("a live part that waits on the person or failed keeps its group working and in Live, whatever its siblings are (seam check, 30 Nov)", () => {
  const g: Grp = { id: "s", name: "x", path: "/x", size: 2 }
  const one = (parts: object[]) => rowOf({ group: g, parts: parts as never })
  const waits = { ...live, last: { waits: 2, status: "waits" } }, failed = { ...live, last: { status: "failed" } }
  for (const [sib, name] of [[paused, "paused"], [draft, "draft"], [held, "held"]] as const) {
    assert.equal(working(one([sib, waits])), true, `waits beside a ${name} part: in the sidebar`)
    assert.equal(shows(one([sib, waits]), "live"), true, `waits beside a ${name} part: in Live`)
    assert.equal(working(one([failed, sib])), true, `failed beside a ${name} part: in the sidebar`)
    assert.equal(shows(one([failed, sib]), "live"), true)
  }
  // a part that is itself paused, a draft or held never pulls the group in, whatever its last run
  assert.equal(working(one([{ ...paused, last: { waits: 1 } }, paused])), false)
  assert.equal(working(one([{ ...draft, last: { status: "failed" } }, draft])), false)
  // nothing waits: the old rule holds
  assert.equal(working(one([live, paused])), false)
})
