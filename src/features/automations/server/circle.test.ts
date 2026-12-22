// P172: a build going round in circles stops and says so. The rerun 7 sequence, replayed without a model.
import test from "node:test"
import assert from "node:assert/strict"
import { circled, circleWords, CIRCLE_CREDITS, type Circle } from "./circle"
import { measure, factKeys, type Gauge } from "./progress"
import { isHeaderRow } from "./sheet-row"

const refused = (fix: string[], next?: string) => [{ tool: "write_plan", answer: { ok: false, fix, ...(next ? { next } : {}) } }]
const fresh = (): Circle => ({ rounds: [] })

test("P172 the old guard never trips on probes with new answers: it reads the `blocked` field, and rerun 7 showed only say lines", () => {
  const g: Gauge = { seen: [], still: 0, blockers: [] }
  // the lines rerun 7 showed were each turn's `say`, not `blocked`, and each probe is a new answer
  const says = ["The leave decision setup is blocked.", "Recording the setup issue.", "Checking how the sheet update identifies a row.", "Testing the row number supplied by the sheet.", "Testing the sheet's row number as row information.", "The leave decision automation is not finished."]
  const probes = ["row number from the sheet", "row number as row information", "the update's row field", "the row details", "list rows of the tab", "the row, again"]
  assert.equal(says.length, probes.length)
  const out = probes.map((p, i) => measure(g, factKeys({}), factKeys({}), [{ probe: p, n: i }], undefined).stuck)
  assert.deepEqual(out, probes.map(() => null))
})

test("the same refusal a third time stops the build, in plain words", () => {
  const c = fresh()
  assert.equal(circled(c, refused(['"record" is not in a real event; use a path the real event has']), 20), null)
  assert.equal(circled(c, refused(['"record" is not in a real event, use a path the real event has']), 40), null)
  const x = circled(c, refused(['"record" is not in a real event; use a path the real event has']), 60)
  assert.equal(x?.why, "same")
  const words = circleWords(x!)
  assert.equal(words, "I went round in circles on this, so I stopped rather than keep spending. Nothing was built. You can ask again with a little more detail, or ask Care.")
  assert.doesNotMatch(words, /record|event|column|check|credit|test|_/i) // the refusal's own words never reach the person
})
test("different refusals do not count as the same", () => {
  const c = fresh()
  for (const f of ["step mail: to is empty", "a sheet column named Notified is missing", "the subject reads undefined", "the window has only hours"]) assert.equal(circled(c, refused([f]), 10), null)
})
test("told to ask and carrying on stops at once; the question itself never does", () => {
  const c = fresh()
  assert.equal(circled(c, refused(["it stopped before the end: step failed"], "No more tests: three did not pass. Call ask_person with the one thing."), 90), null)
  assert.equal(c.told, true)
  assert.equal(circled(c, [{ tool: "real_event", answer: { real: false } }], 100, true), null)
  assert.equal(circled(c, [{ tool: "real_event", answer: { real: false } }], 110)?.why, "told")
})
test("spend since the first refusal with nothing passing stops it; a build that never failed is not touched", () => {
  const c = fresh()
  assert.equal(circled(c, [{ tool: "real_event", answer: { x: 1 } }], 500), null)
  assert.equal(c.from, undefined)
  assert.equal(circled(c, refused(["step mail: to is empty"]), 60), null)
  assert.equal(circled(c, [{ tool: "read_action", answer: { y: 2 } }], 60 + CIRCLE_CREDITS - 1), null)
  assert.equal(circled(c, [{ tool: "read_action", answer: { y: 3 } }], 60 + CIRCLE_CREDITS)?.why, "spend")
})
test("a plan that passes is never a refusal; unknown spend never trips the spend stop", () => {
  const c = fresh()
  assert.equal(circled(c, [{ tool: "write_plan", answer: { ok: true } }], 300), null)
  assert.equal(circled(c, refused(["a"]), null), null)
  assert.equal(circled(c, [{ tool: "real_event", answer: {} }], null), null)
})
test("a header keyed with underscores is still the header, not a row (P170 hardening)", () => {
  assert.ok(isHeaderRow({ values: { Employee_name: "Employee name", Start_date: "Start date" } }))
  assert.ok(!isHeaderRow({ values: { Employee_name: "Asha Rao", Start_date: "2026-12-15" } }))
  assert.ok(!isHeaderRow({ values: { "": "" } }))
})
test("P172b rerun 8: about 96 credits before the first refusal do not count; it stops 150 after the first, not from the build's start", () => {
  const c = fresh()
  assert.equal(circled(c, [{ tool: "read_action", answer: { a: 1 } }], 96), null)
  assert.equal(circled(c, refused(['"_rowNumber" is not a column "X" writes to S: add it there first']), 96), null)
  assert.equal(c.from, 96)
  assert.equal(circled(c, [{ tool: "real_event", answer: { b: 2 } }], 96 + CIRCLE_CREDITS - 1), null)
  assert.equal(circled(c, [{ tool: "real_event", answer: { b: 3 } }], 96 + CIRCLE_CREDITS)?.why, "spend")
})
