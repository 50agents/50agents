// Systems step 5: one Make it live (all parts on or none), one build cap.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { it } from "node:test"
import assert from "node:assert/strict"
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "systems-live-"))
process.env.WORKSPACE_ID ??= "ws-test-systems-live"
const { migrate } = await import("@/server/db")
const S = await import("./store")
migrate("automations", S.MIGRATIONS)
const Y = await import("./system")
const B = await import("./builder")

const parts = (a1: string | null, a2: string | null) => [{ n: 1, agent: a1, say: "log the request" }, { n: 2, agent: a2, say: "tell the requester" }]

const ON = { changed: true, refused: [] as string[] }
it("refuses while another part has no automation yet, naming it", async () => {
  let ran = false
  const ops = { self: async () => { ran = true; return [] }, on: async () => { ran = true; return ON }, off: async () => null }
  await assert.rejects(Y.liveTogether(parts("agent-a", null), 1, ops), { message: 'This works together with "tell the requester": build that one first, then make them live together.' })
  await assert.rejects(Y.liveTogether(parts(null, "agent-b"), 2, ops), /"log the request"/)
  assert.equal(ran, false)
})
it("switches every part on, siblings first then itself", async () => {
  const order: string[] = []
  const r = await Y.liveTogether(parts("agent-a", "agent-b"), 1, { self: async () => { order.push("self"); return [] }, on: async a => { order.push(`on ${a}`); return ON }, off: async a => { order.push(`off ${a}`); return null } })
  assert.deepEqual(r, [])
  assert.deepEqual(order, ["on agent-b", "self"])
})
it("all or nothing: a sibling that refuses puts back the ones this call switched", async () => {
  const on = new Set<string>(), p3 = [...parts("agent-a", "agent-b"), { n: 3, agent: "agent-c", say: "third" }]
  const r = await Y.liveTogether(p3, 1, { self: async () => { on.add("agent-a"); return [] }, on: async a => { if (a === "agent-c") return { changed: false, refused: ["viaSocket refused"] }; on.add(a); return ON }, off: async a => { on.delete(a); return null } })
  assert.deepEqual(r, ['"third": viaSocket refused'])
  assert.equal(on.size, 0)
})
it("BLOCKER (Opus review): a part that was already live is never paused by a failed Make it live", async () => {
  const live = new Set(["agent-b"]), offs: string[] = []
  const r = await Y.liveTogether(parts("agent-a", "agent-b"), 1, { self: async () => ["no"], on: async a => (live.has(a) ? { changed: false, refused: [] } : (live.add(a), ON)), off: async a => { offs.push(a); live.delete(a); return null } })
  assert.deepEqual(r, ["no"])
  assert.deepEqual(offs, [])
  assert.ok(live.has("agent-b"))
})
it("this part's own flows refused puts back the siblings it switched", async () => {
  const on = new Set<string>()
  const r = await Y.liveTogether(parts("agent-a", "agent-b"), 1, { self: async () => ["no"], on: async a => { on.add(a); return ON }, off: async a => { on.delete(a); return null } })
  assert.deepEqual(r, ["no"])
  assert.equal(on.size, 0)
})
it("item 1: a put-back that is refused is said (the part is still running), never swallowed", async () => {
  const r = await Y.liveTogether(parts("agent-a", "agent-b"), 1, { self: async () => ["no"], on: async () => ON, off: async () => "viaSocket did not pause it" })
  assert.deepEqual(r, ["no", '"tell the requester" could not be switched back and is still running (viaSocket did not pause it)'])
  const r2 = await Y.liveTogether(parts("agent-a", "agent-b"), 1, { self: async () => ["no"], on: async () => ON, off: async () => { throw new Error("off threw") } })
  assert.match(r2[1], /still running \(off threw\)/)
})
it("item 2: a throw from this part's own switch-on puts the others back and is rethrown", async () => {
  const on = new Set<string>()
  await assert.rejects(Y.liveTogether(parts("agent-a", "agent-b"), 1, { self: async () => { throw new Error("self threw") }, on: async a => { on.add(a); return ON }, off: async a => { on.delete(a); return null } }), /self threw/)
  assert.equal(on.size, 0)
  await assert.rejects(Y.liveTogether(parts("agent-a", "agent-b"), 1, { self: async () => { throw new Error("self threw") }, on: async () => ON, off: async () => "stuck" }), /self threw; "tell the requester" could not be switched back and is still running \(stuck\)/)
})
it("a nested status change for a sibling flips only its own flows once, and the guard clears after", async () => {
  const log: string[] = []
  const ps = parts("agent-a", "agent-b")
  const r = await Y.liveTogether(ps, 1, {
    self: async () => { log.push("self a"); return [] },
    on: async a => {
      assert.equal(Y.inSystemSwitch("agent-a") && Y.inSystemSwitch("agent-b"), true)
      await Y.liveTogether(ps, 2, { self: async () => { log.push("nested self b"); return [] }, on: async () => { log.push("BAD on"); return ON }, off: async () => { log.push("BAD off"); return null } })
      log.push(`on ${a}`); return ON
    },
    off: async () => null,
  })
  assert.deepEqual(r, [])
  assert.deepEqual(log, ["nested self b", "on agent-b", "self a"])
  assert.equal(Y.inSystemSwitch("agent-a") || Y.inSystemSwitch("agent-b"), false)
})
it("the guard clears even when it throws", async () => {
  await assert.rejects(Y.liveTogether(parts("agent-a", "agent-b"), 1, { self: async () => [], on: async () => { throw new Error("boom") }, off: async () => null }), /boom/)
  assert.equal(Y.inSystemSwitch("agent-b"), false)
})

it("systemSpent sums every part's build spend, parts with no draft add 0", () => {
  const by: Record<string, number> = { "draft-1": 120, "draft-2": 80.5 }
  assert.equal(Y.systemSpent([{ draft: "draft-1" }, { draft: "draft-2" }, { draft: null }], d => by[d] ?? 0), 200.5)
  assert.equal(Y.systemSpent([], () => 9), 0)
})
it("one build cap across the parts: the siblings' spend counts toward caps().build", async () => {
  const { caps } = await import("./caps")
  const { build, day } = caps()
  assert.equal(B.overBudget({ spentAt0: 0 }, build - 100, 0, false, 99), null)
  assert.match(B.overBudget({ spentAt0: 0 }, build - 100, 0, false, 100) ?? "", /used its limit of/)
  assert.equal(B.overBudget({ spentAt0: 0 }, build - 100, 0, false), null) // no siblings: unchanged
  // the day cap is still the owner's own spend, siblings do not enter it
  assert.equal(B.overBudget({ spentAt0: 0 }, 10, day - 100, false, 50), null)
})
it("buildSpendOf adds every build of one owner draft, any age", async () => {
  const { db } = await import("@/server/db")
  for (const [id, owner, spent] of [["b1", "draft-x1", 10], ["b2", "draft-x1", 5.5], ["b3", "draft-x2", 7]] as const) { S.newBuild(id, { name: "n", job: "j", steps: [], instructions: "i", apps: [], schedule: null, wake: null } as never); S.setBuildSpend(id, owner, spent) }
  void db
  assert.equal(S.buildSpendOf("draft-x1"), 15.5)
  assert.equal(S.buildSpendOf("draft-none"), 0)
  assert.equal(Y.systemSpent([{ draft: "draft-x1" }, { draft: "draft-x2" }], S.buildSpendOf), 22.5)
})
