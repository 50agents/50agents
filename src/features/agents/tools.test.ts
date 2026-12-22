// A custom tool's name in plain words, and which approval cards a new version replaces (P169).
import { test } from "node:test"
import assert from "node:assert/strict"
import { sentence, staleToolCards } from "./tool-title"

test("a tool's name becomes plain words: sentence case, acronyms in capitals", () => {
  assert.equal(sentence("get_test_api_response"), "Get test API response")
  assert.equal(sentence("send-invoice-reminder"), "Send invoice reminder")
  assert.equal(sentence("api_lookup"), "API lookup")
  assert.equal(sentence("x"), "X")
  assert.equal(sentence("__"), "Your tool")
})

test("a new version replaces the older cards of the same tool, and only those", () => {
  const open = [
    { id: "need-a1", kind: "tool_save", payload: { tool: "tool-1", version: 1 } },   // the first attempt
    { id: "need-a2", kind: "tool_save", payload: { tool: "tool-1", version: 2 } },   // the new one
    { id: "need-a3", kind: "tool_test", payload: { tool: "tool-1", version: 1, sample: {} } },
    { id: "need-b1", kind: "tool_save", payload: { tool: "tool-2", version: 1 } },   // another tool
    { id: "need-c1", kind: "build_connect", payload: { tool: "tool-1", version: 1 } }, // not a tool card
    { id: "need-d1", kind: "tool_save", payload: null },
  ]
  assert.deepEqual(staleToolCards(open, "tool-1", 2), ["need-a1", "need-a3"])
  assert.deepEqual(staleToolCards(open, "tool-1", 2, ["tool_save"]), ["need-a1"])
  assert.deepEqual(staleToolCards(open, "tool-3", 1), [])
})
