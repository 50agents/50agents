// One memory per app, the Agents side: Memory is told whose crew a member is, and the first run after ship copies each
// existing crew's facts and lessons once per app: one line of counts per workspace, the first error stops that workspace
// (unmarked, tried later) and no other. On throwaway databases with a stand-in Memory.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "agents-crewmem-"))
let S: typeof import("./store"), C: typeof import("./crewmem"), D: typeof import("./deps"), W: typeof import("@/server/workspace"), K: typeof import("./kinds")
const lines: string[] = []
const mk = (name: string, app?: string, kind = "test-mem") => S.createAgent({ kind, name, face: "writer", job: "x", apps: [], wake: { type: "manual" }, config: {}, build: [], ...(app ? { app } : {}) })
const other = () => ({ ...W.ws(), id: "w-second", dir: "second", companyId: null } as ReturnType<typeof W.ws>)

before(async () => {
  const { migrate } = await import("@/server/db")
  S = await import("./store"); C = await import("./crewmem"); D = await import("./deps"); W = await import("@/server/workspace"); K = await import("./kinds")
  migrate("agents", S.MIGRATIONS)
  const log = console.log
  console.log = (...a: unknown[]) => { const t = a.join(" "); if (t.includes("crew memory copy")) lines.push(t); else log(...a) }
})

test("Memory is told whose crew a member is: its app for a member, nothing for anyone else or a trial's marker", async () => {
  const app = mk("Leads app", undefined, "app"), m = mk("Scout", app.id), solo = mk("Solo"), trial = mk("Trial", "trial-draft-1")
  const home = await D.crewHome()
  assert.equal(home(m.id), app.id)
  assert.equal(home(solo.id), undefined)
  assert.equal(home(trial.id), undefined, "a trial's marker is no app (P115)")
  assert.equal(home(app.id), undefined, "an app has its own space")
  assert.equal(home("agent-nope"), undefined)
})

test("the plan is read from the database alone: each app, its members, and whether it is done", () => {
  const plan = C.crewCopyPlan()
  assert.deepEqual(plan.filter(p => p.name === "Leads app").map(p => ({ members: p.members.map(m => m.name), done: p.done })), [{ members: ["Scout"], done: false }])
})

test("the copy runs once per app, logs one line of counts (no content), and a second pass only looks", async () => {
  const calls: { app: string; members: string[] }[] = []
  D.depsForTest({ memory: { copyIntoHome: async (app: string, members: string[]) => { calls.push({ app, members }); return { members: members.length, facts: 3, lessons: 1 } } } as never })
  lines.length = 0
  const r = await C.copyCrewMemories(1_000)
  assert.deepEqual(r, { apps: 1, members: 1, facts: 3, lessons: 1, skipped: 0, failed: false })
  assert.equal(calls.length, 1)
  assert.equal(lines.length, 1)
  assert.match(lines[0], /workspace legacy: apps 1, members 1, facts copied 3, lessons copied 1, apps skipped \(already done\) 0$/)
  assert.doesNotMatch(lines[0], /Scout|Leads app/, "counts only, never names or content")
  const again = await C.copyCrewMemories(2_000)
  assert.equal(again.apps, 0); assert.equal(again.skipped, 1)
  assert.equal(calls.length, 1, "marked done: Memory is not asked again")
})

test("the first error stops that workspace, leaves the failing app unmarked, retries later, and touches no other workspace", async () => {
  const mkApp = (name: string, n: number) => { const a = mk(name, undefined, "app"); for (let i = 0; i < n; i++) mk(`${name} m${i}`, a.id); return a }
  const a1 = mkApp("Orders", 1), a2 = mkApp("Invoices", 2)
  let down = true
  const seen: string[] = []
  D.depsForTest({ memory: { copyIntoHome: async (app: string, members: string[]) => { seen.push(app); if (down && app === a1.id) throw Object.assign(new Error("Memory did not answer: secret text"), { name: "Error" }); return { members: members.length, facts: 1, lessons: 0 } } } as never })
  lines.length = 0
  const r = await C.copyCrewMemories(10_000)
  assert.equal(r.failed, true); assert.equal(r.apps, 0)
  assert.deepEqual(seen, [a1.id], "stopped at the first error: the next app was not tried")
  assert.equal(lines.length, 1); assert.match(lines[0], /stopped on an error/); assert.doesNotMatch(lines[0], /secret text/)
  assert.deepEqual(C.crewCopyPlan().filter(p => [a1.id, a2.id].includes(p.app)).map(p => p.done), [false, false], "unmarked")
  // too soon: not tried again at once
  seen.length = 0
  await C.copyCrewMemories(10_000 + 60_000)
  assert.deepEqual(seen, [])
  // another workspace is its own database and its own marks: it copies on its own, whatever this one is doing
  const o = await W.inWorkspace(other(), undefined, async () => {
    const { migrate } = await import("@/server/db"); migrate("agents", S.MIGRATIONS)
    const app = mk("Their app", undefined, "app"); mk("Their member", app.id)
    return { app, r: await C.copyCrewMemories(20_000) }
  })
  assert.equal(o.r.apps, 1, "the other workspace copied"); assert.equal(o.r.failed, false)
  // memory back, after the wait: both are done, each once
  down = false; seen.length = 0
  const later = await C.copyCrewMemories(10_000 + 11 * 60_000)
  assert.equal(later.failed, false); assert.equal(later.apps, 2)
  assert.deepEqual(seen.sort(), [a1.id, a2.id].sort())
  assert.ok(C.crewCopyPlan().every(p => p.done))
  void K
})

test("no Memory in this copy: nothing is tried and nothing is marked", async () => {
  D.depsForTest({ memory: null })
  const app = mk("Quiet", undefined, "app"); mk("Quiet member", app.id)
  const r = await C.copyCrewMemories(99_000_000)
  assert.equal(r.apps, 0)
  assert.equal(C.crewCopyPlan().find(p => p.app === app.id)!.done, false)
})
