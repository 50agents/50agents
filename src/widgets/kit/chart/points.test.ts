import { describe, test } from "node:test"
import assert from "node:assert/strict"
import { formatsOf, groupsOf, MAX_POINTS, pieGroups, PIE_MAX } from "./points"

describe("chart points (X5)", () => {
  test("at most 12 drawn, the rest counted", () => {
    const r = groupsOf(Array.from({ length: 13 }, (_, i) => ({ label: `W${i + 1}`, value: i })))
    assert.equal(r.groups.length, MAX_POINTS); assert.equal(r.more, 1); assert.equal(r.groups.at(-1)?.label, "W12")
  })
  test("not a number: left out and counted; negative: drawn at 0; numeric text accepted", () => {
    const r = groupsOf([{ label: "a", value: 5 }, { label: "b", value: "x" }, { label: "c", value: -3 }, { label: "d", value: "7" }, { label: "e", value: null }])
    assert.deepEqual(r.groups.map(g => [g.label, g.value]), [["a", 5], ["c", 0], ["d", 7]]); assert.equal(r.dropped, 2)
  })
  test("labels plain and short; a blank label gets a place name", () => {
    const r = groupsOf([{ label: "  a\nvery   long label that goes on and on past forty characters ", value: 1 }, { label: "", value: 2 }])
    assert.ok(r.groups[0].label.length <= 40 && !r.groups[0].label.includes("\n")); assert.equal(r.groups[1].label, "Point 2")
  })
  test("units", () => {
    assert.match(formatsOf("money", "eur").fmt(1234.5), /1,234\.5|1\.234,5|1 234,5/)
    assert.equal(formatsOf("percent").fmt(12.34), "12.3%")
    assert.equal(formatsOf("count").whole, true); assert.equal(formatsOf(undefined).whole, false)
    assert.ok(formatsOf("money", "not a code").fmt(1).includes("$"))
  })
})

describe("pie slices (X5)", () => {
  const g = (n: number) => Array.from({ length: n }, (_, i) => ({ key: `p${i}`, label: `S${i}`, value: i + 1 }))
  test("six or fewer: as given", () => assert.equal(pieGroups(g(6)).length, 6))
  test("more: five and one Other holding the rest", () => {
    const r = pieGroups(g(9))
    assert.equal(r.length, PIE_MAX); assert.equal(r.at(-1)?.label, "Other"); assert.equal(r.at(-1)?.value, 6 + 7 + 8 + 9)
    assert.equal(r.reduce((t, x) => t + x.value, 0), 45)
  })
})
