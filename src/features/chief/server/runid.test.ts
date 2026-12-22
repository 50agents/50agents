// Every send carries a run id (manager's breaker review, 24 Nov): the screen's when it is new or already this chat's,
// else one made here, so Captain's tool calls always carry the run header and one chat's run never passes as another's.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "chief-runid-"))
const { runFor, runOfOtherChat } = await import("../server")

test("a send with no run id gets one; a screen's id stays with its chat", () => {
  const made = runFor("chief-runid-chat-a1", undefined, false)
  assert.match(made, /^run-send[a-z0-9]{8,}$/)
  assert.equal(runFor("chief-runid-chat-a1", "run-screen12345", false), "run-screen12345")
  assert.equal(runFor("chief-runid-chat-a1", "run-screen12345", false), "run-screen12345", "the same chat may reuse it")
  const other = runFor("chief-runid-chat-b2", "run-screen12345", false)
  assert.notEqual(other, "run-screen12345", "another chat never gets that id")
  assert.ok(runOfOtherChat("run-screen12345", "chief-runid-chat-b2"))
  assert.ok(!runOfOtherChat("run-screen12345", "chief-runid-chat-a1"))
  assert.notEqual(runFor("chief-runid-chat-a1", "not a run id!", false), "not a run id!")
  assert.match(runFor("chief-runid-chat-a1", undefined, true), /^run-step/)
})

test("a [carry on] step always gets a server id, even when the screen sends its own (C3 review)", () => {
  const id = runFor("chief-runid-chat-c3", "run-screenstep01", true)
  assert.notEqual(id, "run-screenstep01"); assert.match(id, /^run-step/)
})
