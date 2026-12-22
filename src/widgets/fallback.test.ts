import { describe, test } from "node:test"
import assert from "node:assert/strict"
import { fallbackEntry, shapeOf, whyNot } from "./fallback"
import list from "./kit/list/schema"
import stats from "./kit/stats/schema"

describe("widget fallbacks reported (P154)", () => {
  test("unknown type, missing prop, wrong value type", () => {
    assert.deepEqual(whyNot({ type: "email", props: {} }, undefined), { why: "unknown type" })
    assert.deepEqual(whyNot({ type: "stats", props: { stats: [] } }, stats), { why: "missing prop", missing: ["items"] })
    assert.deepEqual(whyNot({ type: "list", props: { items: "Ravi: invoice" } }, list), { why: "wrong value type", wrong: ["items"] })
    assert.equal(whyNot({ type: "list", props: { items: [{ title: "a" }] } }, list), null)
  })
  test("the shape keeps kinds and sizes, never the text", () => {
    const e = fallbackEntry({ type: "list", props: { items: [{ title: "Ravi Shah: Invoice 1043 overdue", subtitle: "pay now" }] } }, { why: "crashed", error: "Objects are not valid as a React child" }, "/agents/:id/runs")
    const j = JSON.stringify(e)
    assert.ok(!/Ravi|Invoice|pay now/.test(j), j)
    assert.deepEqual(shapeOf({ items: [{ title: "abc" }] }), { items: { array: 1, first: { title: "string(3)" } } })
  })
  test("at most 2 KB", () => {
    const big = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`k${i}`, Object.fromEntries(Array.from({ length: 12 }, (_, j) => [`x${j}`.repeat(10), { a: { b: 1 } }]))]))
    assert.ok(JSON.stringify(fallbackEntry({ type: "table", props: big }, { why: "crashed" }, "/x")).length <= 2048)
  })
})
