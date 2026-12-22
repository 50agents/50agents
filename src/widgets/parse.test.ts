import { test } from "node:test"
import assert from "node:assert/strict"
import { parse, fits, parseLoose, mdTable } from "./parse"
import table from "./kit/table/schema"

test("text and widgets in order", () => {
  const p = parse('Hi\n```widget\n{"type":"table","props":{"columns":["a"],"rows":[["1"]]}}\n```\nBye')
  assert.deepEqual(p, [{ text: "Hi" }, { widget: { type: "table", props: { columns: ["a"], rows: [["1"]] } } }, { text: "Bye" }])
})
test("bad JSON is broken, unclosed block dropped", () => {
  const parts = parse('A\n```widget\n{"type":\n```\nB\n```widget\n{"type":"ta')
  assert.deepEqual(parts.map(p => ("broken" in p ? { broken: true } : p)), [{ text: "A" }, { broken: true }, { text: "B" }])
})
test("P154: a broken block says why, with no text from the block", () => {
  const p = parse('```widget\n{"type": "list", "props": {"items": [{"title": "Tanuj: "Koffee+" hosting"}]}}\n```')[0] as { broken: true; why?: string; size?: number }
  assert.equal(p.broken, true)
  assert.match(p.why ?? "", /^bad JSON: /)
  assert.doesNotMatch(p.why ?? "", /Tanuj|Koffee|hosting|title/)
  assert.ok((p.size ?? 0) > 0)
})
test("a dropped closing brace is repaired", () => {
  assert.deepEqual(parse('```widget\n{"type":"table","props":{"columns":["a"],"rows":[["1"]]} \n```'), [{ widget: { type: "table", props: { columns: ["a"], rows: [["1"]] } } }])
})
test("a missing ] before }} is repaired", () => {
  assert.deepEqual(parseLoose('{"type":"table","props":{"columns":["a"],"rows":[["1"],["2"]}}'), { type: "table", props: { columns: ["a"], rows: [["1"], ["2"]] } })
  assert.throws(() => parseLoose('{"a": "unclosed'))
})
test("fits checks required keys and arrays", () => {
  assert.equal(fits(table, { columns: ["a"], rows: [] }), true)
  assert.equal(fits(table, { columns: "a", rows: [] }), false)
  assert.equal(fits(table, { columns: ["a"] }), false)
})

test("markdown tables become table props", () => {
  assert.deepEqual(mdTable("| # | Name |\n|---|---|\n| 1 | [A](https://a.com) |"), { columns: ["#", "Name"], rows: [["1", "[A](https://a.com)"]] })
  assert.equal(mdTable("| just a line |"), null)
})
