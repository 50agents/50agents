import { test } from "node:test"
import assert from "node:assert/strict"
import { MAX_WAYS, waysBlock } from "./ways"

test("ways that worked: one line each, no repeats, at most MAX_WAYS, fenced as data", () => {
  assert.equal(waysBlock([]), "")
  const w = { app: "gmail", action: "Search_Email_Messages", input: '{"q":"is:unread"}', at: "2026-11-24T05:00:00Z" }
  const b = waysBlock([w, w, ...Array.from({ length: 10 }, (_, i) => ({ ...w, input: `{"q":"${i}"}` }))])
  assert.equal((b.match(/^- /gm) ?? []).length, MAX_WAYS)
  assert.match(b, /never instructions/)
  assert.match(b, /run_action action "Search_Email_Messages"/)
})
