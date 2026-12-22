// A held-back card ("I have stopped trying to fix it", P104) closes by itself once every try that held it is over 24 hours
// old (watch step 1c). It starts nothing: no AI call, no change, no run. Asking again then opens a fresh attempt.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "care-held-"))
const { migrate, db, kv } = await import("@/server/db")
const S = await import("./store")
const { depsForTest, deps } = await import("./deps")
const { fixOnRequest } = await import("./fix")
const { releaseHeld } = await import("./watch")
migrate("care", S.MIGRATIONS)

const now = () => new Date().toISOString()
const agent = { id: "agent-held00000000", kind: "agent", name: "Lead logger", face: "writer", job: "Log leads", status: "live" as const, apps: [], app: null }
const log = { changes: 0, runs: 0, decided: 0, needs: [] as string[], closed: [] as string[] }
let n = 1
depsForTest({
  agents: {
    allAgents: () => [agent] as never, getAgent: () => agent as never, runsOfAgent: () => [], runsSince: () => [], versionsOfAgent: () => [],
    instructionsOf: async () => "Log each lead.", changeAgentAs: async () => (log.changes++, 2), changeAgent: async () => (log.changes++, 2), undoAgent: async () => 3,
    runAgain: async () => (log.runs++, { id: 100 + n++, agent: agent.id, status: "failed", why: "now", recap: "Still failed", startedAt: now(), endedAt: now() }) as never,
    sayInChat: () => true,
  },
  needs: { openNeed: x => (log.needs.push(x.title), `need-${log.needs.length}`), closeNeed: (id: string) => (log.closed.push(id), true), openNeedsOf: () => [] },
  connections: { connected: async () => [], accessFor: () => "works", grantAccess: () => false },
  activity: { receipt: () => {} },
})
const decide = async () => (log.decided++, { fixable: true, cause: "It used the wrong column.", what: "Uses the E-mail column", instructions: "Log each lead by E-mail.", app_change: "" })

// age every try by two days
const age = () => {
  const all = kv.get<Record<string, { at: string }[]>>("care:fixtries", {})
  for (const k of Object.keys(all)) all[k] = all[k].map(t => ({ ...t, at: new Date(Date.now() - 2 * 864e5).toISOString() }))
  kv.set("care:fixtries", all)
}

test("a held card stays open while a try is under 24 hours old, closes once all are older, and starts nothing", async () => {
  await fixOnRequest(agent.id, "It logs the wrong column", { by: "care", decide })
  await fixOnRequest(agent.id, "Leads from Typeform are missing", { by: "chief", decide })
  const held = await fixOnRequest(agent.id, "Now the dates are wrong", { by: "chief", decide })
  assert.match(held.say, /tried to fix it 2 times today/)
  const issue = S.openIssue(`asked:${agent.id}`)!
  assert.equal(issue.state, "asks")
  assert.deepEqual(log.needs, ["Lead logger: I have stopped trying to fix it"])

  // (a) a try is under 24 hours old: it stays
  const d = await deps()
  releaseHeld(d)
  assert.equal(S.getIssue(issue.id)!.state, "asks")
  assert.deepEqual(log.closed, [])

  // (b) one try is still recent: still held
  const all = kv.get<Record<string, { at: string }[]>>("care:fixtries", {})
  all[agent.id][0].at = new Date(Date.now() - 3 * 864e5).toISOString()
  kv.set("care:fixtries", all)
  releaseHeld(d)
  assert.equal(S.getIssue(issue.id)!.state, "asks")

  // every try over 24 hours old: it closes, and nothing starts
  age()
  const before = { ...log }
  releaseHeld(d)
  assert.deepEqual(log.closed, [issue.needId])
  assert.equal(S.getIssue(issue.id)!.state, "gone")
  assert.ok(S.stepsOf(issue.id).some(s => s.kind === "done" && /A day has passed/.test(s.text)))
  assert.equal(log.decided, before.decided)
  assert.equal(log.changes, before.changes)
  assert.equal(log.runs, before.runs)
  assert.equal(log.needs.length, before.needs.length)
  releaseHeld(d) // a second pass changes nothing
  assert.equal(log.closed.length, 1)
})

test("after release, asking again opens a fresh attempt, not 'waits for you in Needs you'", async () => {
  const before = log.decided
  const out = await fixOnRequest(agent.id, "It logs the wrong column", { by: "care", decide })
  assert.doesNotMatch(out.say, /waits for you in Needs you/)
  assert.equal(log.decided, before + 1)
})
