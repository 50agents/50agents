// Audit contradictions 8 and 9 (care-harness.md section 7): the line says "Fixing" only for what Mend is on, and Fix and
// Grow never rewrite instructions they could not read whole. Stand-ins, throwaway database.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "care-drift-"))
const { migrate, db } = await import("@/server/db")
const S = await import("./store")
const { depsForTest, MAX_INSTRUCTIONS } = await import("./deps")
const { overview } = await import("./overview")
const { fixOnRequest } = await import("./fix")
const { grow } = await import("./grow")
migrate("care", S.MIGRATIONS)

const now = () => new Date().toISOString()
const agent = { id: "agent-drift0000000", kind: "agent", name: "Lead logger", face: "writer", job: "Log leads", status: "live" as const, apps: [], app: null }
function world(instructions: string) {
  const log = { changes: [] as unknown[], needs: 0 }
  const runs = [1, 2, 3, 4, 5, 6].map(id => ({ id, agent: agent.id, status: "failed" as const, why: "schedule", recap: "Add row failed.", startedAt: now(), endedAt: now() }))
  depsForTest({
    settings: { careRules: () => ({ grow: true }) },
    agents: {
      allAgents: () => [agent], getAgent: () => agent, runsOfAgent: () => runs, runsSince: () => [], versionsOfAgent: () => [],
      instructionsOf: async () => instructions,
      changeAgent: async (_id, p) => (log.changes.push(p), 2), changeAgentAs: async (_id, p) => (log.changes.push(p), 2),
      runAgain: async () => ({ ...runs[0], id: 99, status: "done" as const }), undoAgent: async () => 3,
    },
    needs: { openNeed: () => (log.needs++, `need-${log.needs}`), closeNeed: () => true, openNeedsOf: () => [] },
    connections: { connected: async () => [], accessFor: () => "works", grantAccess: () => false },
    activity: { receipt: () => {} },
  })
  return log
}
const plan = (instructions: string) => async () => ({ fixable: true, cause: "It used the wrong column.", what: "Uses the Email column", instructions, app_change: "" })

test("an issue only found says Found, not Fixing; one Mend is on says Fixing (contradiction 8)", async () => {
  db.exec("DELETE FROM kv WHERE k = 'care:fixtries'; DELETE FROM care_issue")
  world("Log each lead.")
  const i = S.raise({ key: `failing:${agent.id}`, kind: "failing", agent: agent.id, title: "Lead logger did not work" })
  assert.equal((await overview()).line, "Found: Lead logger did not work")
  S.setIssue(i.id, { state: "fixing" })
  assert.equal((await overview()).line, "Fixing: Lead logger did not work")
})

test("Fix never rewrites instructions longer than an agent keeps, and never cuts its own (contradiction 9)", async () => {
  db.exec("DELETE FROM kv WHERE k = 'care:fixtries'; DELETE FROM care_issue")
  let log = world("x".repeat(MAX_INSTRUCTIONS + 1))
  let out = await fixOnRequest(agent.id, "it fails", { by: "care", decide: plan("Log each lead by Email.") })
  assert.equal(out.changed, false)
  assert.match(out.say, /longer than I can read whole/)
  assert.equal(log.changes.length, 0)

  db.exec("DELETE FROM kv WHERE k = 'care:fixtries'; DELETE FROM care_issue")
  log = world("Log each lead.")
  out = await fixOnRequest(agent.id, "it fails", { by: "care", decide: plan("y".repeat(MAX_INSTRUCTIONS + 1)) })
  assert.equal(out.changed, false)
  assert.equal(log.changes.length, 0)

  db.exec("DELETE FROM kv WHERE k = 'care:fixtries'; DELETE FROM care_issue")
  log = world("Log each lead.")
  const whole = "z".repeat(MAX_INSTRUCTIONS)
  out = await fixOnRequest(agent.id, "it fails", { by: "care", decide: plan(whole) })
  assert.equal(out.changed, true)
  assert.deepEqual(log.changes, [{ instructions: whole }])
})

test("Grow skips an agent whose instructions it cannot read whole (contradiction 9)", async () => {
  db.exec("DELETE FROM kv WHERE k = 'care:fixtries'; DELETE FROM care_issue; DELETE FROM care_suggestion")
  const log = world("x".repeat(MAX_INSTRUCTIONS + 1))
  let asked = 0
  const id = await grow(async () => (asked++, { suggest: true, title: "Shorter?", why: "", what: "Shorter", instructions: "Short." }))
  assert.equal(id, null)
  assert.equal(asked, 0)
  assert.equal(log.needs, 0)
})
