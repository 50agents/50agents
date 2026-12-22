import test from "node:test"
import assert from "node:assert/strict"
import { stateSay, toolStateWords } from "./tool-say"
import type { KnownTool } from "./plan"

const tool = (o: Partial<KnownTool> = {}): KnownTool => ({ id: "t1", name: "Get test API response", method: "GET", fields: [], required: [], live: true, https: true, keyed: true, hasKey: true, ...o })

test("P169 a: a line that says the key and approval are still needed reads the tool's state now", () => {
  const stale = "The API key and tool approval are still needed"
  assert.equal(stateSay(stale, [tool()], ["t1"]), "Get test API response is ready: the key is kept and approved.")
  assert.equal(stateSay(stale, [tool({ hasKey: false })], ["t1"]), "Get test API response still needs its key (add it on its page).")
  assert.equal(stateSay(stale, [tool({ live: false })], ["t1"]), "Get test API response still needs your approval in Needs you.")
  assert.equal(stateSay(stale, [tool({ hasKey: false, live: false })], ["t1"]), "Get test API response still needs its key (add it on its page) and your approval in Needs you.")
})
test("other lines, and lines when no tool is in play, are untouched", () => {
  for (const s of ["Reading what Gmail needs", "Testing it on your latest email, nothing sent", "Calling the test API with the key", "Got your answer: I added it, carry on"]) assert.equal(stateSay(s, [tool({ live: false })], ["t1"]), s)
  assert.equal(stateSay("Its key is still needed", [tool()], []), "Its key is still needed")
  assert.equal(stateSay("Its key is still needed", [tool()], ["nope"]), "Its key is still needed")
})
test("a tool with no key to keep says only approved", () => {
  assert.equal(toolStateWords([tool({ keyed: false, hasKey: false })], ["t1"])?.words, "Get test API response is ready: approved.")
})
