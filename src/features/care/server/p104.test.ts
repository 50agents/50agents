// P104 (Testing 16, 23 Nov): Care fixed one automation four times in 28 minutes, each "ask" being the automation's own
// failure line, until credits ran out. Guards: a system failure line is never an ask; at most 2 fix attempts per agent a
// day, whatever asks; never the same problem a fix just failed on; held back, it asks once in Needs you. Stand-ins.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "care-p103-"))
const { migrate, db } = await import("@/server/db")
const S = await import("./store")
const { depsForTest } = await import("./deps")
const { fixOnRequest, fixInBackground } = await import("./fix")
migrate("care", S.MIGRATIONS)

const now = () => new Date().toISOString()
const agent = { id: "agent-p10300000000", kind: "agent", name: "Lead logger", face: "writer", job: "Log leads", status: "live" as const, apps: [], app: null }
function world(testOk: boolean) {
  const log = { changes: 0, undone: 0, needs: [] as string[], decided: 0 }
  let n = 1
  depsForTest({
    agents: {
      allAgents: () => [agent] as never, getAgent: () => agent as never, runsOfAgent: () => [], runsSince: () => [], versionsOfAgent: () => [],
      instructionsOf: async () => "Log each lead.", changeAgentAs: async () => (log.changes++, 2), changeAgent: async () => (log.changes++, 2),
      undoAgent: async () => (log.undone++, 3),
      runAgain: async () => ({ id: 100 + n++, agent: agent.id, status: testOk ? "done" : "failed", why: "now", recap: testOk ? "Worked" : "Still failed", startedAt: now(), endedAt: now() }) as never,
      sayInChat: () => true,
    },
    needs: { openNeed: x => (log.needs.push(x.title), `need-${log.needs.length}`), closeNeed: () => true, openNeedsOf: () => [] },
    connections: { connected: async () => [], accessFor: () => "works", grantAccess: () => false },
    activity: { receipt: () => {} },
  })
  return log
}
const reset = () => db.exec("DELETE FROM care_issue; DELETE FROM care_step; DELETE FROM care_change; DELETE FROM kv WHERE k = 'care:fixtries'")
const decide = (log: { decided: number }) => async () => (log.decided++, { fixable: true, cause: "It used the wrong column.", what: "Uses the E-mail column", instructions: "Log each lead by E-mail.", app_change: "" })

test("a system failure line is never an ask: no AI call, no change, and the hand-off is refused", async () => {
  reset(); const log = world(true)
  const line = "A change to its steps could not be made: It could not get the plan right in time. Its steps are as before. Find why and make the change work."
  assert.equal(fixInBackground(agent.id, line, { by: "care", reportTo: agent.id }), false)
  const out = await fixOnRequest(agent.id, line, { by: "care", decide: decide(log) })
  assert.equal(out.changed, false)
  assert.equal(log.decided, 0)
  assert.equal(log.changes, 0)
})

test("at most two fix attempts a day per agent, whatever asks; the third asks once in Needs you", async () => {
  reset(); const log = world(false) // every test run fails, so each fix is taken back
  await fixOnRequest(agent.id, "It logs the wrong column", { by: "care", decide: decide(log) })
  await fixOnRequest(agent.id, "Leads from Typeform are missing", { by: "chief", decide: decide(log) })
  assert.equal(log.decided, 2)
  const third = await fixOnRequest(agent.id, "Now the dates are wrong", { by: "chief", decide: decide(log) })
  assert.equal(log.decided, 2) // no third AI call
  assert.equal(third.changed, false)
  assert.match(third.say, /tried to fix it 2 times today/)
  assert.deepEqual(log.needs, ["Lead logger: I have stopped trying to fix it"])
  // asked again while it waits: the same answer, no second card, no AI
  const fourth = await fixOnRequest(agent.id, "please fix it", { by: "chief", decide: decide(log) })
  assert.match(fourth.say, /waits for you in Needs you/)
  assert.equal(log.needs.length, 1)
  assert.equal(log.decided, 2)
})

test("never the same problem a fix just failed on", async () => {
  reset(); const log = world(false)
  await fixOnRequest(agent.id, "It logs the wrong column (row 12)", { by: "care", decide: decide(log) })
  assert.equal(log.decided, 1)
  const again = await fixOnRequest(agent.id, "It logs the wrong column (row 31)", { by: "care", decide: decide(log) })
  assert.equal(log.decided, 1)
  assert.match(again.say, /same problem did not work/)
})

test("a fix that worked does not block the next, different ask", async () => {
  reset(); const log = world(true)
  await fixOnRequest(agent.id, "It logs the wrong column", { by: "care", decide: decide(log) })
  await fixOnRequest(agent.id, "It logs the wrong column", { by: "care", decide: decide(log) })
  assert.equal(log.decided, 2) // the first one worked, so the same words are not a failed problem
})

// every path the loop audit named passes through the same cap (manager, 24 Nov)
const { decideForTest } = await import("./fix")
const care = await import("../server")
const { watch } = await import("./watch")
const settle = (ms = 40) => new Promise(r => setTimeout(r, ms))
const fixIt = (body: Record<string, unknown>) =>
  Promise.resolve(care.default.hooks!.request("/fix_it", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).then((r: Response) => r.json() as Promise<Record<string, unknown>>)

test("the cap holds across Captain's fix_it and a chat's hand-off (fixInBackground, also an AI agent card's Approve)", async () => {
  reset(); const log = world(false)
  decideForTest(decide(log))
  await fixIt({ name: agent.name, problem: "It logs the wrong column" }) // Captain, without asking (its prompt says so)
  assert.equal(fixInBackground(agent.id, "Leads from Typeform are missing", { by: "care", reportTo: agent.id }), true) // an app's or automation's chat
  await settle()
  assert.equal(log.decided, 2)
  // a third from Captain: no AI call, said plainly, one Needs you item
  const third = await fixIt({ name: agent.name, problem: "Now the dates are wrong" })
  assert.equal(log.decided, 2)
  assert.match(String(third.say ?? third.next ?? ""), /tried to fix it 2 times today|Needs you/)
  assert.deepEqual(log.needs, ["Lead logger: I have stopped trying to fix it"])
  decideForTest(undefined)
})

test("Mend is capped like any ask: after two tries today it asks, with no AI call", async () => {
  reset()
  const log = { decided: 0 }
  const runs = [{ id: 7, agent: agent.id, status: "failed", why: "schedule", reason: "Step \"Add row\" failed: column \"Email\" not found", recap: "Not done: Add row failed.", startedAt: now(), endedAt: now() }]
  const needs: string[] = []
  depsForTest({
    agents: { allAgents: () => [agent] as never, getAgent: () => agent as never, runsOfAgent: () => runs as never, runsSince: () => runs as never, versionsOfAgent: () => [],
      instructionsOf: async () => "Log each lead.", changeAgentAs: async () => 2, changeAgent: async () => 2, undoAgent: async () => 3, runAgain: async () => null, sayInChat: () => true },
    needs: { openNeed: x => (needs.push(x.title), `need-${needs.length}`), closeNeed: () => true, openNeedsOf: () => [] },
    connections: { connected: async () => [], accessFor: () => "works", grantAccess: () => false },
    activity: { receipt: () => {} },
  })
  S.noteTry(agent.id, { at: now(), key: "one", failed: true }); S.noteTry(agent.id, { at: now(), key: "two", failed: true })
  decideForTest(decide(log))
  await watch(); await settle(80)
  assert.equal(log.decided, 0)
  assert.deepEqual(needs, ["Lead logger did not work. Try again?"])
  decideForTest(undefined)
})

test("Care's own reruns: at most 3 per agent a day, then it asks", async () => {
  reset(); db.exec("DELETE FROM kv WHERE k = 'care:reruns' OR k = 'care:seen'")
  let reruns = 0
  const needs: string[] = []
  let id = 20
  const runs: Record<string, unknown>[] = []
  depsForTest({
    agents: { allAgents: () => [agent] as never, getAgent: () => agent as never, runsOfAgent: () => runs as never, runsSince: () => runs as never, versionsOfAgent: () => [],
      instructionsOf: async () => "Log each lead.", changeAgentAs: async () => 2, changeAgent: async () => 2, undoAgent: async () => 3, sayInChat: () => true,
      runAgain: async () => (reruns++, { id: ++id, agent: agent.id, status: "done", why: "now", recap: "Worked", startedAt: now(), endedAt: now() }) as never },
    needs: { openNeed: x => (needs.push(x.title), `need-${needs.length}`), closeNeed: () => true, openNeedsOf: () => [] },
    connections: { connected: async () => [], accessFor: () => "works", grantAccess: () => false },
    activity: { receipt: () => {} },
  })
  for (let k = 0; k < 4; k++) {
    // a new passing failure each time: viaSocket busy (529); each opens a new issue once the last one is fixed
    runs.unshift({ id: ++id, agent: agent.id, status: "failed", why: "schedule", reason: "The AI service returned an error: upstream model overloaded (code 529).", recap: "overloaded (529)", startedAt: now(), endedAt: now() })
    await watch(); await settle(60)
  }
  assert.equal(reruns, 3)
  assert.deepEqual(needs, ["Lead logger did not work. Try again?"])
})
