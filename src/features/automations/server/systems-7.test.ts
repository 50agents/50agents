// Systems step 7 (D379, 30 Nov): the system on screen. Captain names the whole job ("Together: …"); the system can be renamed;
// it is one group for Agents' board only with systems on and two parts or more; its page's routes answer only when on.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { it } from "node:test"
import assert from "node:assert/strict"
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "systems-7-"))
process.env.WORKSPACE_ID ??= "ws-test-systems-7"
const { migrate } = await import("@/server/db")
const S = await import("./store")
migrate("automations", S.MIGRATIONS)
const Y = await import("./system")

it("Captain's \"Together: <name>\" names the whole job, and is stripped with the id", () => {
  const got = Y.afterOf("Email the employee. Builds after draft-abc123def456. Together: Leave requests.")
  assert.equal(got.follows, "draft-abc123def456")
  assert.equal(got.together, "Leave requests")
  assert.doesNotMatch(got.words, /draft-|Together/)
  const plain = Y.afterOf("Email them. Builds after draft-abc123def456.")
  assert.equal(plain.together, null, "without it, nothing is made up")
  assert.equal(Y.afterOf("No link here.").together, null)
  assert.equal(Y.afterOf("Builds after draft-abc123def456. Together: <b>Leave</b> {x}.").together, "bLeaveb x", "only plain characters are kept")
})

it("the system takes the whole job's name; without one, the first part's as before", () => {
  const a = Y.linkSecond("draft-first0000001", "draft-second000001", "Leave decision notification", "Leave request logging", "Leave requests")
  assert.equal(Y.systemOf(a.id)!.name, "Leave requests")
  const b = Y.linkSecond("draft-first0000002", "draft-second000002", "Second", "First part")
  assert.equal(Y.systemOf(b.id)!.name, "First part")
})

it("rename: plain words, 1 to 60 characters; an empty name or an unknown system is refused", () => {
  const id = Y.makeSystem("Old")
  assert.equal(Y.setSystemName(id, "  Leave   requests  "), true)
  assert.equal(Y.systemOf(id)!.name, "Leave requests")
  assert.equal(Y.setSystemName(id, "   "), false)
  assert.equal(Y.setSystemName("sys-000000000000", "x"), false)
  Y.setSystemName(id, "x".repeat(90))
  assert.equal(Y.systemOf(id)!.name.length, 60)
  assert.match(id, Y.SYS_ID)
})

it("one group for the board only with systems on and two parts or more", () => {
  const id = Y.makeSystem("Leave requests")
  Y.addPart(id, { kind: "automation", agent: "agent-aaaaaaaaaaaa", say: "log" })
  assert.equal(Y.groupFor("agent-aaaaaaaaaaaa", true), null, "a system of one part is not a group yet")
  Y.addPart(id, { kind: "automation", agent: "agent-bbbbbbbbbbbb", after: 1, say: "notify" })
  assert.deepEqual(Y.groupFor("agent-bbbbbbbbbbbb", true), { id, name: "Leave requests", path: `/automations/systems/${id}`, size: 2 })
  assert.equal(Y.groupFor("agent-bbbbbbbbbbbb", false), null, "off: no group, the board is as before")
  assert.equal(Y.groupFor("agent-not-in-any", true), null)
})

it("the split line asks Captain for the whole job's name and keeps the prompt under its limit", () => {
  assert.match(Y.SPLIT_LINE, /Together: <the job, 2 to 4 words>/)
  assert.equal(Y.splitLine(false), "", "off: the prompt is exactly as before")
})
