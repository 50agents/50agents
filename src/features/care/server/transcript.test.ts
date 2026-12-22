// D292: Care's chat sends the chat so far from our own record on a fresh thread each message, never leaving it to
// viaSocket's thread history (which keeps only about the last 7 exchanges word for word). Stand-ins; no AI call is made.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "care-transcript-"))
process.env.WORKSPACE_ID = "ws-test-care-transcript-never-real"
const { migrate } = await import("@/server/db")
const S = await import("./store")
const { depsForTest } = await import("./deps")
const C = await import("./chat")
migrate("care", S.MIGRATIONS)
depsForTest({ agents: { allAgents: () => [], runsOfAgent: () => [] } as never })

test("the transcript keeps a detail from many messages back, oldest first, and caps the lines", () => {
  const msgs = Array.from({ length: 24 }, (_, i) => ({ id: i, role: i % 2 ? "care" : "you", text: i === 0 ? "My Monday report goes to #sales-eu, not #sales" : `message ${i}`, at: "" })) as never
  const t = C.transcriptOf(msgs)
  assert.match(t.split("\n")[0], /^Person: My Monday report goes to #sales-eu/)
  const many = Array.from({ length: 80 }, (_, i) => ({ id: i, role: "you", text: `m${i}`, at: "" })) as never
  assert.equal(C.transcriptOf(many).split("\n").length, C.CHAT_LINES)
})

test("each message goes on a fresh thread with the chat so far, Care's own reports in it, and not the new message twice", async () => {
  S.addMessage("you", "My Monday report goes to #sales-eu, not #sales")
  S.addMessage("care", "I fixed Weekly report: it posts to #sales-eu now.")
  const one = S.addMessage("you", "is it ok now?")
  const a = await C.sendFor(one)
  S.addMessage("care", "Yes.")
  const two = S.addMessage("you", "and the digest?")
  const b = await C.sendFor(two)
  assert.notEqual(a.threadId, b.threadId)
  assert.match(a.threadId, /^care-chat-\d+-\d+$/)
  assert.match(a.prompt, /Person: My Monday report goes to #sales-eu/)
  assert.match(a.prompt, /Care: I fixed Weekly report/)
  assert.doesNotMatch(a.prompt, /is it ok now\?/) // the new message goes as the message, not as history
  assert.match(b.prompt, /Person: is it ok now\?\nCare: Yes\./)
})
