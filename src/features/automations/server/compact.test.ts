import test from "node:test"
import assert from "node:assert/strict"
import { compactFields, compactItems, LOOKUP_BUDGET } from "./compact"
import type { Field } from "./design"

const long = (n: number) => "Explains what this does and how to fill it in. ".repeat(Math.ceil(n / 46)).slice(0, n)
const fields = (n: number): Field[] => Array.from({ length: n }, (_, i) => ({ key: `field_${i}`, label: `Field ${i}`, type: i % 3 ? "string" : "dropdown", required: i < 3, help: long(240), when: i % 4 === 0 ? `context?.inputData?.field_0 && context?.inputData?.field_1 !== 'x' && ${long(300)}` : undefined, fromAccount: i % 3 === 0, needs: i % 3 === 0 ? ["field_1"] : [] } as Field))

test("P167: a field list that fits is not touched", () => {
  const f = fields(2).map(x => ({ ...x, help: "short" }))
  assert.deepEqual(compactFields(f), f)
})
test("a long one is shortened to its budget with every field, key, type, requirement and dependency kept", () => {
  const f = fields(15), before = JSON.stringify(f).length
  const out = compactFields(f)
  assert.ok(before > 2 * LOOKUP_BUDGET, String(before))
  assert.ok(JSON.stringify(out).length <= LOOKUP_BUDGET, String(JSON.stringify(out).length))
  assert.equal(out.length, 15)
  out.forEach((o, i) => { assert.equal(o.key, f[i].key); assert.equal(o.type, f[i].type); assert.equal(o.required, f[i].required); assert.deepEqual(o.needs, f[i].needs); assert.equal(o.fromAccount, f[i].fromAccount) })
  assert.ok(out[0].help && out[0].help.length > 20) // a required field keeps some of its help
})
test("options are never cut below a dozen and the original list is not changed", () => {
  const f = [{ key: "k", label: "K", type: "dropdown", required: true, options: Array.from({ length: 30 }, (_, i) => ({ label: `o${i}`, value: `v${i}` })), help: long(240) } as Field, ...fields(14)]
  const out = compactFields(f)
  assert.equal(out[0].options!.length, 12)
  assert.equal(f[0].options!.length, 30)
})
test("an action list keeps every key and name, its descriptions shortened until it fits", () => {
  const items = Array.from({ length: 50 }, (_, i) => ({ key: `Action_${i}`, name: `Action ${i}`, about: long(160) }))
  const out = compactItems(items)
  assert.equal(out.length, 50)
  assert.deepEqual(out.map(o => o.key), items.map(o => o.key))
  assert.ok(JSON.stringify(out).length <= LOOKUP_BUDGET || out.every(o => !("about" in o)))
  assert.equal(compactItems(items.slice(0, 3)).length, 3)
  assert.equal(compactItems(items.slice(0, 3))[0].about, long(160)) // fits: untouched
})
