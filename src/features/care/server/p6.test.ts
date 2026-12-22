// P6: a failed run reaches the person once, with a reason and one tap. A run whose fix is "connect" asks to connect that
// app (no mending), replacing any failing question for the agent; once connected, an app the agent does not list is
// added before it runs again. Try again reruns. Stand-ins, throwaway database.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "care-p6-"))
const { migrate, db } = await import("@/server/db")
const S = await import("./store")
const { depsForTest } = await import("./deps")
const { watch, answer, catalogForTest } = await import("./watch")
catalogForTest(async () => true) // every slug here is a real app; no catalog call from a test
migrate("care", S.MIGRATIONS)

const ID = "agent-p6000000000a"
function world(o: { works?: () => boolean } = {}) {
  const log = { needs: [] as { title: string; choices: { id: string; connect?: string }[] }[], closed: [] as string[], changes: [] as unknown[], reruns: 0 }
  const agent = { id: ID, kind: "agent", name: "Notes", face: "writer", job: "", status: "live" as const, apps: [] as string[] }
  const run = { id: 7, agent: ID, status: "failed" as const, why: "schedule", recap: "Needs gmail: could not share it", reason: "could not share it", fix: { kind: "connect" as const, app: "gmail", add: true }, startedAt: new Date().toISOString(), endedAt: new Date().toISOString() }
  depsForTest({
    agents: {
      allAgents: () => [agent], getAgent: () => agent, runsOfAgent: () => [run], runsSince: () => [run], versionsOfAgent: () => [],
      changeAgent: async (_id, p) => { log.changes.push(p); if (p.apps) agent.apps = p.apps; return 2 },
      runAgain: async () => { log.reruns++; return { ...run, id: 8, status: "done" as const } },
    },
    connections: { connected: async () => [], accessFor: () => (o.works?.() ? "works" : "missing"), grantAccess: () => false },
    needs: { openNeed: n => (log.needs.push({ title: n.title, choices: n.choices }), `need-${log.needs.length}`), closeNeed: id => (log.closed.push(id), true), openNeedsOf: () => [] },
  })
  return log
}

test("a run whose fix is connect asks to connect it once, with no failing issue and no mend", async () => {
  db.exec("DELETE FROM care_issue; DELETE FROM kv WHERE k = 'care:seen'")
  let connected = false
  const log = world({ works: () => connected })
  await watch(); await watch()
  assert.deepEqual(log.needs.map(n => n.title), ["Connect gmail for Notes"])
  assert.equal(log.needs[0].choices[0].connect, "gmail")
  assert.ok(!S.openIssues().some(i => i.kind === "failing"))
  connected = true
  await watch()
  assert.deepEqual(log.changes, [{ apps: ["gmail"] }]) // added before it runs again
  assert.equal(log.reruns, 1)
  assert.ok(!S.openIssue(`access:${ID}:gmail`))
})

test("Try again: a run that works closes it as fixed; one that fails again asks again at once", async () => {
  db.exec("DELETE FROM care_issue")
  const log = world()
  const i = S.raise({ key: `failing:${ID}`, kind: "failing", agent: ID, title: "Notes did not work" })
  S.setIssue(i.id, { state: "asks", needId: "need-x" })
  await answer(i.id, "retry")
  await new Promise(r => setTimeout(r, 20))
  assert.equal(log.reruns, 1)
  assert.equal(S.getIssue(i.id)!.state, "fixed") // the stand-in run worked

  const { deps } = await import("./deps"), d = await deps()
  depsForTest({ ...d, agents: { ...d.agents!, runAgain: async () => (log.reruns++, { id: 9, agent: ID, status: "failed" as const, why: "now", recap: "Still missing", startedAt: "", endedAt: null }) } })
  db.exec("DELETE FROM care_issue")
  const j = S.raise({ key: `failing:${ID}`, kind: "failing", agent: ID, title: "Notes did not work" })
  S.setIssue(j.id, { state: "asks", needId: "need-y" })
  const before = log.needs.length
  await answer(j.id, "retry")
  await new Promise(r => setTimeout(r, 20))
  assert.equal(S.getIssue(j.id)!.state, "asks")
  assert.equal(log.needs.length, before + 1)
  assert.match(S.getIssue(j.id)!.detail!, /failed again/)
})
