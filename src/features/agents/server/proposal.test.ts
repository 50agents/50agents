// D316, the security review of 24 Nov: Captain's proposal in an agent's chat is made only once (two taps, or a tap racing
// Not now, never both pass), its lines go onto the instructions as they are when the person taps (an edit in between is
// kept), and a proposal made on an older version is refused and stays open. On a throwaway database with stand-ins.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "agents-proposal-"))
let A: typeof import("../server"), S: typeof import("./store"), H: typeof import("./harness/handoff")
let said = "Find funded startups."

before(async () => {
  const { migrate } = await import("@/server/db")
  S = await import("./store"); H = await import("./harness/handoff")
  migrate("agents", S.MIGRATIONS)
  ;(await import("./deps")).depsForTest({
    activity: { receipt: () => {} },
    memory: { setInstructions: async (_: string, t: string) => { said = t }, instructions: async () => said, afterRun: async () => {}, removeOwner: async () => {} } as never,
  })
  A = await import("../server")
  ;(await import("./kinds")).registerKind({ kind: "test-prop", word: "AI agent", face: "ai", faces: ["writer"], when: "test", async run() { return { status: "done", recap: "Ran" } } })
})

function setup(name: string) {
  const a = S.createAgent({ kind: "test-prop", name, face: "writer", job: "x", apps: [], wake: { type: "manual" }, config: {}, build: [] })
  S.setStatus(a.id, "live")
  const base = S.versionsOf(a.id)[0]?.n ?? 0
  const msg = Number(S.addMessage(a.id, "agent", "Captain: I'd add a line.").lastInsertRowid)
  H.keepProposal({ message: msg, patch: JSON.stringify({ add: "Post each lead in #sales.", what: "Adds to its instructions", base }), what: "Adds to its instructions", base })
  return { a, msg }
}
const tap = async (a: string, msg: number, choice: string) => {
  const r = await A.default.api!.request(`/${a}/proposals/${msg}`, { method: "POST", body: JSON.stringify({ choice }), headers: { "content-type": "application/json" } })
  return { status: r.status, body: await r.json() as { ok?: boolean; error?: string; version?: number } }
}

test("an edit made while Captain was answering is kept: the lines go onto the instructions as they are at the tap", async () => {
  const { a, msg } = setup("Test proposal keep")
  said = "Find funded startups. Skip under 1 Cr." // changed outside a version (Memory's own tab)
  const r = await tap(a.id, msg, "make")
  assert.equal(r.status, 200)
  assert.equal(said, "Find funded startups. Skip under 1 Cr.\n\nPost each lead in #sales.")
  assert.equal(H.proposalOf(msg)!.state, "made")
})

test("two taps at once make it once", async () => {
  const { a, msg } = setup("Test proposal twice")
  const before = S.versionsOf(a.id).length
  const [x, y] = await Promise.all([tap(a.id, msg, "make"), tap(a.id, msg, "make")])
  assert.deepEqual([x.status, y.status].sort(), [200, 409])
  assert.equal(S.versionsOf(a.id).length, before + 1)
})

test("Make it so racing Not now: only one answer counts", async () => {
  const { a, msg } = setup("Test proposal race")
  const before = S.versionsOf(a.id).length
  const [x, y] = await Promise.all([tap(a.id, msg, "decline"), tap(a.id, msg, "make")])
  assert.equal([x.status, y.status].filter(s => s === 200).length, 1)
  const st = H.proposalOf(msg)!.state
  assert.equal(S.versionsOf(a.id).length, before + (st === "made" ? 1 : 0))
})

test("a proposal made on an older version is refused and stays open", async () => {
  const { a, msg } = setup("Test proposal stale")
  await S.change(a.id, { job: "y" }, "you", "Job changed")
  const r = await tap(a.id, msg, "make")
  assert.equal(r.status, 409)
  assert.match(r.body.error ?? "", /changed since/)
  assert.equal(H.proposalOf(msg)!.state, "open")
})

test("a tap cut off mid-make (applying for over a minute) counts as open again; a fresh one does not", async () => {
  const { db } = await import("@/server/db")
  const { a, msg } = setup("Test proposal stuck")
  db.prepare("UPDATE agents_handoff SET state = 'applying', claimed_at = ? WHERE message = ?").run(new Date().toISOString(), msg)
  assert.equal((await tap(a.id, msg, "make")).status, 409)
  db.prepare("UPDATE agents_handoff SET claimed_at = ? WHERE message = ?").run(new Date(Date.now() - 2 * 60_000).toISOString(), msg)
  assert.equal(H.shownState(H.proposalOf(msg)!), "open")
  assert.equal((await tap(a.id, msg, "make")).status, 200)
})

test("lines already in the instructions are not added twice", () => {
  assert.equal(H.withAdded("Find startups.\n\nPost each lead in #sales.", "Post each lead in #sales."), "Find startups.\n\nPost each lead in #sales.")
})
