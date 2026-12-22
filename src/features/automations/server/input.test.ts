// Captain C3: the words Captain's run_now carries become the values of a start by call. Pure.
import { test } from "node:test"
import assert from "node:assert/strict"
import { inputValues, type Config } from "./run"

const cfg = (takes?: { key: string; say: string }[]) => ({ plan: { starts: [{ type: "call", say: "When called", ...(takes ? { takes } : {}) }], title: {}, steps: [] } }) as unknown as Config
const two = [{ key: "customer", say: "who" }, { key: "units", say: "how many" }]

test("a JSON object gives the keys it takes and drops the rest", () => {
  assert.deepEqual(inputValues(cfg(two), '{"customer":"Priya","units":40,"junk":"x"}'), { task: '{"customer":"Priya","units":40}' })
})
test("one key takes the words as its value", () => {
  assert.deepEqual(inputValues(cfg([two[0]]), "Priya"), { task: '{"customer":"Priya"}' })
})
test("missing keys, or words for two keys, are refused with what it takes", () => {
  const need = { error: "This automation takes customer, units: give each value." }
  assert.deepEqual(inputValues(cfg(two), '{"customer":"Priya"}'), need)
  assert.deepEqual(inputValues(cfg(two), "40 units for Priya"), need)
})
test("no call start with values: the input is not used", () => {
  assert.deepEqual(inputValues(cfg(), "anything"), { unused: true })
  assert.deepEqual(inputValues(null, "anything"), { unused: true })
  assert.deepEqual(inputValues({ plan: { starts: [{ type: "schedule", say: "Daily" }], title: {}, steps: [] } } as unknown as Config, "x"), { unused: true })
})
