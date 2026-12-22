// P171 (1 Dec): "make it greener and show the numbers as cards" lost the Overview's crew and board, because the only op that could change a
// block was `change_screen`, which replaces the whole list, and the chat model could not see the Overview's real blocks (they are read from
// today's page, not stored). `change_block` changes one block's settings and leaves every other block alone; the chat prompt now lists the
// Overview's real blocks. No model, no network.
import { test } from "node:test"
import assert from "node:assert/strict"
import { apply, expandOp, toTerse, type Op } from "../ops"
import { describe } from "./ai"
import { check, homeOf, type AppSpec } from "../spec"

const base = (): AppSpec => ({
  lists: [{ key: "leads", name: "Leads", one: "Lead", title: "name", fields: [{ key: "name", label: "Name", type: "text" }, { key: "stage", label: "Stage", type: "choice", options: ["New", "Won"] }] }],
  screens: [{ key: "pipeline", name: "Pipeline", parts: [{ type: "board", list: "leads", group: "stage", card: ["name"] }, { type: "table", list: "leads", columns: ["name", "stage"] }] }],
  overview: [{ label: "Leads", list: "leads" }, { label: "Won", list: "leads", where: [{ field: "stage", op: "is", value: "Won" }] }],
  crew: [{ key: "closer", name: "Closer", kind: "agent", duties: [{ key: "follow", title: "Follows up", starts: { on: "added", list: "leads" }, does: "Write a follow-up.", apps: [], asks: [] }] }] as AppSpec["crew"],
})
const op = (o: Partial<Op>): Op => ({ op: "change_block", ...o })

test("change_block on the Overview of an app with no stored home keeps every block it was not asked to change", () => {
  const s = base(), before = homeOf(s)
  assert.ok(before.length >= 3, "numbers, needs, crew and a section are read from today's page")
  const out = apply(s, [op({ screen: "overview", field: "0", parts: JSON.stringify({ look: "big" }) })]).spec
  assert.deepEqual(check(out), [])
  assert.equal(out.home?.length, before.length)
  assert.deepEqual(out.home!.map(p => p.type), before.map(p => p.type), "the same blocks in the same order")
  assert.equal((out.home![0] as { look?: string }).look, "big")
  assert.equal(JSON.stringify(out.home!.slice(1)), JSON.stringify(before.slice(1)), "the rest is untouched")
})

test("change_block on a screen changes one block and no other", () => {
  const out = apply(base(), [op({ screen: "Pipeline", field: "0", parts: JSON.stringify({ look: "stack" }) })]).spec
  assert.deepEqual(check(out), [])
  assert.equal((out.screens[0].parts[0] as { look?: string }).look, "stack")
  assert.equal(out.screens[0].parts.length, 2)
  assert.deepEqual(out.screens[0].parts[1], base().screens[0].parts[1])
})

test("change_block: null removes a setting; a bad one is refused by check() and nothing is written", () => {
  const withLook = apply(base(), [op({ screen: "pipeline", field: "0", parts: '{"look":"stack"}' })]).spec
  const cleared = apply(withLook, [op({ screen: "pipeline", field: "0", parts: '{"look":null}' })]).spec
  assert.equal("look" in cleared.screens[0].parts[0], false)
  assert.throws(() => apply(base(), [op({ screen: "pipeline", field: "0", parts: '{"look":"sparkly"}' })]), /not a board look/) // apply() runs check(): nothing is written
})

test("change_block refuses what it cannot do, in words", () => {
  const s = base()
  assert.throws(() => apply(s, [op({ screen: "nowhere", field: "0", parts: '{"look":"big"}' })]), /No screen/)
  assert.throws(() => apply(s, [op({ screen: "pipeline", field: "9", parts: '{"look":"big"}' })]), /numbered from 0/)
  assert.throws(() => apply(s, [op({ screen: "pipeline", field: "x", parts: '{"look":"big"}' })]), /numbered from 0/)
  assert.throws(() => apply(s, [op({ screen: "pipeline", field: "0", parts: "not json" })]), /JSON object/)
  assert.throws(() => apply(s, [op({ screen: "pipeline", field: "0", parts: "{}" })]), /JSON object/)
  assert.throws(() => apply(s, [op({ screen: "pipeline", field: "0", parts: '{"type":"table"}' })]), /type does not change/)
})

test("change_block flat and terse round trip", () => {
  const o = op({ screen: "overview", field: "0", parts: '{"look":"big"}' })
  const t = toTerse(o)
  assert.deepEqual(t.args, ["overview", "0", '{"look":"big"}'])
  const back = expandOp(t)
  assert.equal(back.op, "change_block"); assert.equal(back.screen, "overview"); assert.equal(back.field, "0"); assert.equal(back.parts, '{"look":"big"}')
})

test("the chat's view of the app lists the Overview's real blocks; a recipe's description in the plan prompt does not", () => {
  const s = base()
  const chat = JSON.parse(describe(s, true)), plan = JSON.parse(describe(s))
  assert.deepEqual(chat.overviewBlocks.map((p: { type: string }) => p.type), homeOf(s).map(p => p.type))
  assert.equal("overviewBlocks" in plan, false)
})
