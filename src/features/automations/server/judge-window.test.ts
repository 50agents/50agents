// P196 (D410, 10 Dec): builder v2's checklist judge failed bench A09 ("every monday email me how many emails I got from
// github last week") three times for not being Monday 00:00 to Monday 00:00, then the build asked; the builder's own rule
// says "last week" on a Monday run is the 168 hours before it, and v1's judge passed the same plan. Both judges now read
// the settled time windows, and v2's examples show the "last week" case.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { it } from "node:test"
import assert from "node:assert/strict"
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "judge-window-"))
process.env.WORKSPACE_ID ??= "ws-test-judge-window"
const { migrate } = await import("@/server/db")
const S = await import("./store")
migrate("automations", S.MIGRATIONS)
const B = await import("./builder")
const V = await import("./v2")

it("both judges read the settled windows: last week is the 168 hours before the run", () => {
  for (const two of [true, false]) {
    const rules = B.judgeRules(two)
    assert.ok(rules.includes(V.SETTLED_WINDOWS), `${two ? "v2" : "v1"} has the settled windows`)
    assert.match(rules, /"last week" on a Monday run is the 168 hours before the run/)
    assert.match(rules, /not Monday 00:00 to Monday 00:00/)
    assert.match(rules, /since the last run/)
  }
})

it("v2 marks a checklist with the last-week example; v1 keeps its own answer shape", () => {
  const two = B.judgeRules(true), one = B.judgeRules(false)
  assert.ok(two.includes(V.CHECKS_ASK) && two.includes(V.CHECKS_EXAMPLES))
  assert.match(V.CHECKS_EXAMPLES, /6\. Asked "every monday email me how many emails I got from github last week"/)
  assert.match(V.CHECKS_EXAMPLES, /All true: that is how "last week" is read/)
  assert.ok(!one.includes(V.CHECKS_ASK) && !one.includes(V.CHECKS_EXAMPLES))
  assert.match(one, /Answer JSON \{"ok": true or false/)
})

it("a window that plainly misses the words is still a fault", () => {
  assert.match(V.SETTLED_WINDOWS, /today only for "last week"/)
  assert.match(V.CHECKS_EXAMPLES, /A window of today only would be content false/)
})

it("the judge and the builder say the same thing about last week", () => {
  const src = fs.readFileSync(new URL("./builder.ts", import.meta.url), "utf8")
  assert.match(src, /"Last week" on a Monday run is a window of 168 hours/, "the builder's rule")
  assert.match(V.SETTLED_WINDOWS, /168 hours/, "the judge's")
})
