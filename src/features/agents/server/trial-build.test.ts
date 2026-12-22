// Agents UI, screen 3: after a good Try it first, Build it keeps the trial's result as the first run and does not
// run (and charge, and open cards for) the same job again. Without a trial, the first run happens as before.
// On a throwaway database with a stand-in AI agent.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "agents-trial-build-"))
process.env.CREDITS_OFF = "1"
await (await import("@/test-stubs")).offline() // viaSocket answers nothing in tests (test-guard: no real network)
let S: typeof import("./store"), E: typeof import("./engine")
let runs = 0

before(async () => {
  const { migrate } = await import("@/server/db")
  S = await import("./store")
  migrate("agents", S.MIGRATIONS)
  ;(await import("./deps")).depsForTest({ activity: { receipt: () => {} }, memory: { setInstructions: async () => {}, instructions: async () => "", removeOwner: async () => {}, afterRun: async () => {} } as never })
  const K = await import("./kinds")
  E = await import("./engine")
  K.registerKind({ kind: "agent", word: "AI agent", face: "ai", faces: ["writer"], when: "test", async run() { runs++; return { status: "done", recap: "Found 3", item: { title: "Found 3 startups", summary: "Bitscale, Everstage, Kris@Work", body: "" } } } })
})

const plan = (name: string) => S.saveDraft("agent", { name, job: "Find funded startups", steps: ["x"], apps: [], wake: { type: "schedule", days: ["mon"], time: "09:00" }, instructions: "x", asksFirst: [] }, null)
// waits until the build's last step is done, up to 15 s (it took over 2 s under a full, busy test run, 24 Nov), and says so
const settle = async (id: string) => {
  const until = Date.now() + 15_000
  while (Date.now() < until && S.getAgent(id)?.build.find(s => s.key === "first")?.state !== "done") await new Promise(r => setTimeout(r, 20))
  assert.equal(S.getAgent(id)?.build.find(s => s.key === "first")?.state, "done", "the build finished")
}

test("after a good trial, Build it keeps the trial's result as the first run and does not run again", async () => {
  const d = plan("Test lead finder")
  E.tryDraft(d)
  for (const until = Date.now() + 15_000; Date.now() < until && E.trialOf(d)?.state === "running";) await new Promise(r => setTimeout(r, 20))
  assert.equal(E.trialOf(d)?.state, "done")
  const before = runs
  const a = E.buildFromDraft(d)
  assert.equal(typeof a, "object")
  const id = (a as { id: string }).id
  await settle(id)
  assert.equal(runs, before, "the job was not run again at build")
  const first = S.runsOf(id, 5).find(r => r.why === "first")
  assert.ok(first, "a first run is recorded")
  assert.equal(first!.item?.title, "Found 3 startups", "it is the trial's result")
  assert.match(S.getAgent(id)!.build.find(s => s.key === "first")!.note ?? "", /Kept what Try it first found/)
})

test("without a trial, the first run happens as before", async () => {
  const d = plan("Test no trial")
  const before = runs
  const a = E.buildFromDraft(d) as { id: string }
  await settle(a.id)
  assert.equal(runs, before + 1)
})
