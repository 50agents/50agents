// Build it when viaSocket's flow create times out (standup 9, speed batch 21 Nov): the flow it made anyway is used,
// else it is made again at once, never a failed build for the person to Try again.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { describe, it } from "node:test"
import assert from "node:assert/strict"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "makeflow-"))
process.env.WORKSPACE_ID ??= "ws-test-makeflow"
const { makeFlow } = await import("./run")

const timeout = () => Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" })

describe("making a flow", () => {
  it("makes it once when viaSocket answers", async () => {
    let made = 0
    const id = await makeFlow("Mail log", "job", { create: async () => { made++; return "scri1" }, list: async () => { throw new Error("not called") } })
    assert.equal(id, "scri1"); assert.equal(made, 1)
  })
  it("after a time-out, uses the flow viaSocket made anyway (same title, not owned, not deleted)", async () => {
    let made = 0
    const id = await makeFlow("Mail log", "job", {
      create: async () => { made++; throw timeout() }, wait: 0, owned: x => x === "scriOld",
      list: async () => [{ id: "scriOld", title: "Mail log", status: "active" }, { id: "scriGone", title: "Mail log", status: "deleted" }, { id: "scriNew", title: "Mail log", status: "active" }],
    })
    assert.equal(id, "scriNew"); assert.equal(made, 1)
  })
  it("after a time-out with nothing made, makes it again at once", async () => {
    let made = 0
    const id = await makeFlow("Mail log", "job", {
      create: async () => { if (++made === 1) throw timeout(); return "scri2" }, wait: 0, owned: () => false,
      list: async () => [{ id: "scriX", title: "Other", status: "active" }],
    })
    assert.equal(id, "scri2"); assert.equal(made, 2)
  })
  it("a refusal that is not a time-out is said as it is, never retried", async () => {
    let made = 0
    await assert.rejects(makeFlow("Mail log", "job", { create: async () => { made++; throw new Error("projectId is invalid") }, wait: 0 }), /projectId/)
    assert.equal(made, 1)
  })
})

describe("a slow viaSocket answer is tried once more (23 Nov: set-ups timed out while viaSocket was slow)", () => {
  it("retries a timeout once, never a refusal", async () => {
    const { onceMore, slowAnswer } = await import("./run")
    let n = 0
    assert.equal(await onceMore(async () => { if (n++ === 0) throw new Error("The operation was aborted due to timeout"); return "ok" }, 1), "ok")
    let m = 0
    await assert.rejects(onceMore(async () => { m++; throw new Error("Trigger Subscribe Failed") }, 1))
    assert.equal(m, 1)
    assert.equal(slowAnswer(new Error("status 503")), true)
    assert.equal(slowAnswer(new Error("code 5023")), false)
  })
})
