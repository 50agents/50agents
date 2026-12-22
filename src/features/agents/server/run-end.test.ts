// A10: a run's end and a change never overwrite what landed meanwhile. 6B4: a schedule changed (or a pause made)
// while a run went was overwritten by the run's end, which computed the next time from the agent as it was at the start.
// 6B13: `change` read the agent, awaited the kind and Memory, then wrote the whole row, so two changes at once lost one.
// On a throwaway database with a stand-in kind.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "agents-run-end-"))
process.env.CREDITS_OFF = "1"
await (await import("@/test-stubs")).offline()
let S: typeof import("./store"), E: typeof import("./engine")
let midRun: (() => Promise<void>) | null = null

before(async () => {
  const { migrate } = await import("@/server/db")
  S = await import("./store")
  migrate("agents", S.MIGRATIONS)
  ;(await import("./deps")).depsForTest({ activity: { receipt: () => {} }, memory: { setInstructions: async () => {}, instructions: async () => "", removeOwner: async () => {}, afterRun: async () => {} } as never })
  const K = await import("./kinds")
  E = await import("./engine")
  K.registerKind({ kind: "slow", word: "test", face: "ai", faces: ["writer"], when: "test",
    async run() { if (midRun) await midRun(); return { status: "done", recap: "ok" } },
    // the kind takes a moment to agree, as an automation re-planning its steps does
    async onChange() { await new Promise(r => setTimeout(r, 30)); return undefined },
  })
})

const make = (name: string, wake: Record<string, unknown>) => S.createAgent({ kind: "slow", name, face: "writer", job: "test", apps: [], wake: wake as never, config: {}, build: [], app: null })

test("a schedule changed during a run keeps its next time after the run ends", async () => {
  const a = make("Test run end", { type: "schedule", days: ["mon"], time: "09:00" })
  await E.setStatus(a, "live")
  midRun = async () => { await S.change(a.id, { wake: { type: "schedule", days: ["fri"], time: "17:30" } as never }, "you", "Fridays at 17:30") }
  await E.runAgent(S.getAgent(a.id)!, "now")
  midRun = null
  const after = S.getAgent(a.id)!
  assert.deepEqual((after.wake as { days: string[] }).days, ["fri"])
  assert.equal(new Date(after.nextRunAt!).getDay(), 5, "the next run is a Friday, from the new schedule")
})

test("a pause made during a run leaves no next run", async () => {
  const a = make("Test run pause", { type: "schedule", days: ["mon"], time: "09:00" })
  await E.setStatus(a, "live")
  midRun = async () => { await E.setStatus(S.getAgent(a.id)!, "paused") }
  await E.runAgent(S.getAgent(a.id)!, "now")
  midRun = null
  assert.equal(S.getAgent(a.id)!.nextRunAt, null)
})

test("two changes at once both land", async () => {
  const a = make("Test two changes", { type: "manual" })
  await Promise.all([
    S.change(a.id, { name: "Test renamed" }, "you", "Renamed"),
    S.change(a.id, { job: "A new job" }, "you", "New job"),
  ])
  const after = S.getAgent(a.id)!
  assert.equal(after.name, "Test renamed")
  assert.equal(after.job, "A new job")
})
