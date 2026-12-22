// A9: a Try it first's record outlives its hidden agent. Its steps are read by the trace route after the agent and its
// run are gone, a restart keeps a good trial (so Build it still keeps its result and does not run again), and the record
// is cleared once used, when its plan is dropped, or after 14 days. On a throwaway database with a stand-in AI agent.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "agents-trial-kept-"))
process.env.CREDITS_OFF = "1"
await (await import("@/test-stubs")).offline()
let S: typeof import("./store"), E: typeof import("./engine"), T: typeof import("./trials"), db: typeof import("@/server/db").db
let runs = 0

before(async () => {
  const D = await import("@/server/db")
  db = D.db
  S = await import("./store")
  D.migrate("agents", S.MIGRATIONS)
  ;(await import("./deps")).depsForTest({ activity: { receipt: () => {} }, memory: { setInstructions: async () => {}, instructions: async () => "", removeOwner: async () => {}, afterRun: async () => {} } as never })
  const K = await import("./kinds")
  E = await import("./engine")
  T = await import("./trials")
  K.registerKind({ kind: "agent", word: "AI agent", face: "ai", faces: ["writer"], when: "test", async run(_a, r) {
    runs++
    // one read step, as the step proxy writes it
    db.prepare("INSERT INTO agents_step (run, n, tool, input, size, ms, ok, at) VALUES (?, 1, 'run_action', ?, 10, 120, 1, ?)").run(r.id, JSON.stringify({ app: "google_sheets", action: "List_Rows" }), new Date().toISOString())
    return { status: "done", recap: "Found 3", item: { title: "Found 3 rows", summary: "Bench rows", body: "" } }
  } })
})

const plan = (name: string) => S.saveDraft("agent", { name, job: "Read the bench sheet", steps: ["x"], apps: [], wake: { type: "schedule", days: ["mon"], time: "09:00" }, instructions: "x", asksFirst: [] }, null)
async function tried(d: string) {
  E.tryDraft(d)
  for (const until = Date.now() + 15_000; Date.now() < until && E.trialOf(d)?.state === "running";) await new Promise(r => setTimeout(r, 20))
  const t = E.trialOf(d)
  assert.equal(t?.state, "done")
  return t!
}

test("a trial's steps are read by run after its hidden agent and run are gone", async () => {
  const t = await tried(plan("Test kept trace"))
  assert.ok(t.run, "the trial names its run")
  assert.equal(S.getRun(t.run!), undefined, "its run went with the hidden agent")
  const kept = T.keptTrace<{ tool: string; ok: boolean }, unknown>(t.run!)
  assert.equal(kept?.steps.length, 1)
  assert.equal(kept?.steps[0].tool, "run_action")
  assert.equal(T.keptTrace(999_999), null, "an unknown run has no kept trace")
})

test("a restart keeps a good trial: the card shows it, the gap holds, and Build it keeps its result without a run", async () => {
  const d = plan("Test kept restart")
  const t = await tried(d)
  E.forgetTrialsForTest() // a restart
  const back = E.trialOf(d)
  assert.equal(back?.state, "done")
  assert.equal(back?.item?.title, "Found 3 rows")
  assert.equal(back?.run, t.run)
  assert.match(String(E.tryDraft(d)), /tried a moment ago/, "the gap between trials survives too")
  const before = runs
  const a = E.buildFromDraft(d)
  assert.equal(typeof a, "object")
  const id = (a as { id: string }).id
  for (const until = Date.now() + 15_000; Date.now() < until && S.getAgent(id)?.build.find(s => s.key === "first")?.state !== "done";) await new Promise(r => setTimeout(r, 20))
  assert.equal(runs, before, "no second run after a kept good trial")
  assert.match(S.getAgent(id)?.build.find(s => s.key === "first")?.note ?? "", /Kept what Try it first found/)
  assert.equal(T.keptTrial(d), null, "used as the first run, so cleared")
})

test("purge clears a dropped plan's trial and any over 14 days, and keeps an open plan's", async () => {
  const open = plan("Test kept open"), dropped = plan("Test kept dropped")
  await tried(open); await tried(dropped)
  S.dropDraft(dropped)
  T.purgeTrials()
  assert.ok(T.keptTrial(open), "an open plan's trial stays")
  assert.equal(T.keptTrial(dropped), null, "a dropped plan's goes")
  T.purgeTrials(Date.now() + 15 * 86400_000)
  assert.equal(T.keptTrial(open), null, "after 14 days it goes")
})

test("a day-old trial lasts through its plan's build; a built plan's goes a day after its agent was made", async () => {
  const d = plan("Test kept built")
  await tried(d)
  db.prepare("UPDATE agents_trial SET at = ? WHERE key = ?").run(new Date(Date.now() - 30 * 3600_000).toISOString(), d) // tried 30 h ago
  const a = S.createAgent({ kind: "agent", name: "Test kept built", face: "writer", job: "x", apps: [], wake: { type: "manual" }, config: {}, build: [], app: null, draft: d })
  assert.ok(S.claimDraft(d, a.id))
  T.purgeTrials()
  assert.ok(T.keptTrial(d), "the build just started: kept")
  T.purgeTrials(Date.now() + 25 * 3600_000)
  assert.equal(T.keptTrial(d), null, "a day after the agent was made: gone")
})

test("a crew member's trial goes with its dropped plan", () => {
  const d = plan("Test kept crew")
  T.keepTrial(`${d}:member-1`, null, { state: "done" }, [], null)
  S.dropDraft(d)
  T.purgeTrials()
  assert.equal(T.keptTrial(`${d}:member-1`), null)
})
