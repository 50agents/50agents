// D379 (30 Nov): a kind's optional `groupOf`. With no kind setting it, `GET /api/agents` is byte-for-byte what it was (no
// `group` key anywhere); a kind that answers null is the same; a kind that answers a group adds only `group`, cleaned.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "agents-group-"))
let A: typeof import("../server"), S: typeof import("./store"), K: typeof import("./kinds"), D: typeof import("./deps")
const memory = { setInstructions: async () => {}, instructions: async () => "", afterRun: async () => {}, removeOwner: async () => {}, ownerTools: () => [], context: async () => "" }
let grouping: "none" | "null" | "group" | "throw" | "bad" = "none"

before(async () => {
  const { migrate } = await import("@/server/db")
  S = await import("./store"); K = await import("./kinds"); D = await import("./deps")
  migrate("agents", S.MIGRATIONS)
  D.depsForTest({ activity: { receipt: () => {} }, needs: { openNeed: () => "n", openNeedsOf: () => [], closeNeed: () => true } as never, care: false, memory: memory as never })
  A = await import("../server")
  K.registerKind({ kind: "test-plain", word: "automation", face: "flow", faces: ["writer"], when: "test", async run() { return { status: "done", recap: "Done" } } })
  K.registerKind({
    kind: "test-grouped", word: "automation", face: "flow", faces: ["writer"], when: "test", async run() { return { status: "done", recap: "Done" } },
    groupOf: () => {
      if (grouping === "throw") throw new Error("boom")
      if (grouping === "bad") return { id: "", name: "x", path: "nope", size: 2 }
      return grouping === "group" ? { id: "sys-1", name: "Leave requests", path: "/automations/systems/sys-1", size: 2 } : null
    },
  })
})

const list = async () => (await (await A.default.api!.request("/")).text())
const make = (kind: string, name: string) => { const a = S.createAgent({ kind, name, face: "writer", job: "x", apps: [], wake: { type: "manual" }, config: {}, build: [] }); S.setStatus(a.id, "live"); return a }

test("no kind sets groupOf: the list has no group key, and a kind answering null gives the very same bytes", async () => {
  make("test-plain", "Plain one")
  const g1 = make("test-grouped", "Part one"), g2 = make("test-grouped", "Part two")
  grouping = "none"
  const before = await list()
  assert.doesNotMatch(before, /"group"/)
  grouping = "null"
  assert.equal(await list(), before, "groupOf answering null changes nothing, byte for byte")
  grouping = "throw"
  assert.equal(await list(), before, "a kind that throws groups nothing")
  grouping = "bad"
  assert.equal(await list(), before, "a group with no id or a path that is not ours is ignored")
  grouping = "group"
  const after = JSON.parse(await list()) as { agents: { id: string; group?: unknown }[] }
  for (const a of after.agents) {
    if (a.id === g1.id || a.id === g2.id) assert.deepEqual(a.group, { id: "sys-1", name: "Leave requests", path: "/automations/systems/sys-1", size: 2 })
    else assert.equal("group" in a, false)
  }
  // only the group key was added: the rest of each card is as it was
  const was = JSON.parse(before) as { agents: Record<string, unknown>[] }
  assert.deepEqual(after.agents.map(a => { const { group: _g, ...rest } = a as Record<string, unknown>; return rest }), was.agents)
  grouping = "none"
})
