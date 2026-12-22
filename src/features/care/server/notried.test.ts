// An event automation with no real event yet answers "done" with "No real one has come in yet ..." and runs nothing
// (Automations, 21 Nov, 59458c0). For Care that is "not tested yet": never a pass, never a failure. Stand-ins.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "care-notried-"))
process.env.CREDITS_OFF = "1"
const { migrate, db } = await import("@/server/db")
const S = await import("./store")
const { depsForTest } = await import("./deps")
const { watch, catalogForTest, decideForTest } = await import("./watch")
const C = await import("./classify")
catalogForTest(async () => true)
migrate("care", S.MIGRATIONS)

const ID = "agent-notried00000"
const NO_REAL = "No real one has come in yet (a new lead in hubspot), so there is nothing real to run it on. It runs on its own when the next one comes in."
const at = () => new Date().toISOString()
function world(reason: string) {
  const log = { reruns: 0, changes: 0, undos: 0, decided: 0, needs: [] as string[] }
  const agent = { id: ID, kind: "automation", name: "Test care Leads to sheet", face: "writer", job: "", status: "live" as const, apps: ["hubspot", "google-sheets"], app: null }
  const run = { id: 51, agent: ID, status: "failed" as const, why: "schedule", recap: "Not done.", reason, startedAt: at(), endedAt: at() }
  depsForTest({
    agents: {
      allAgents: () => [agent], getAgent: () => agent, runsOfAgent: () => [run], runsSince: () => [run], versionsOfAgent: () => [], instructionsOf: async () => "Add each new lead.",
      changeAgent: async () => (log.changes++, 2), changeAgentAs: async () => (log.changes++, 2), undoAgent: async () => (log.undos++, 3),
      runAgain: async () => (log.reruns++, { ...run, id: 60 + log.reruns, status: "done" as const, reason: null, recap: NO_REAL }),
    },
    connections: { connected: async () => [], accessFor: () => "works", grantAccess: () => false },
    needs: { openNeed: (n: { title: string }) => (log.needs.push(n.title), `need-${log.needs.length}`), closeNeed: () => true, openNeedsOf: () => [] },
  } as never)
  decideForTest(async () => (log.decided++, { cause: "The column is E-mail, not Email.", what: "Use the E-mail column", instructions: "Add each new lead; the column is E-mail.", fixable: true }) as never)
  return log
}
const reset = () => db.exec("DELETE FROM kv WHERE k = 'care:fixtries'; DELETE FROM care_issue; DELETE FROM care_step; DELETE FROM care_change; DELETE FROM kv WHERE k = 'care:seen'")
const settle = () => new Promise(r => setTimeout(r, 60))

test("worked: a run with nothing real to run on is not a pass", () => {
  assert.equal(C.worked({ status: "done", recap: NO_REAL }), false)
  assert.equal(C.notTried({ status: "done", recap: NO_REAL }), true)
  assert.equal(C.worked({ status: "done", recap: "Added 2 rows." }), true)
  assert.equal(C.worked("done"), true)
})

test("a fix whose test had nothing real to run on is kept untested, never taken back or called tested", async () => {
  reset()
  const log = world("Step \"Add row\" failed: column \"Email\" not found in sheet Leads.")
  await watch(); await settle()
  assert.equal(log.decided, 1); assert.equal(log.changes, 1); assert.equal(log.undos, 0); assert.deepEqual(log.needs, [])
  const steps = db.prepare("SELECT text FROM care_step ORDER BY id").all() as { text: string }[]
  assert.ok(steps.some(s => /could not test it/.test(s.text)), JSON.stringify(steps))
  assert.ok(!steps.some(s => /The test worked/.test(s.text)))
})

test("a passing failure with nothing real to rerun on: no rewrite, the issue ends and waits for the next real one", async () => {
  reset()
  const log = world("The app answered 503 Service Unavailable")
  await watch(); await settle()
  assert.equal(log.reruns, 1); assert.equal(log.decided, 0); assert.equal(log.changes, 0); assert.deepEqual(log.needs, [])
  assert.equal(S.openIssues().length, 0)
})

test("an event automation's passing failure: no rerun, no rewrite, and the issue waits for its next real run (never called fixed)", async () => {
  reset()
  const log = world("The app answered 503 Service Unavailable")
  const { deps } = await import("./deps"), d = await deps()
  const runs = [{ ...(d.agents!.runsOfAgent!(ID, 1)[0] as object), why: "event:a new lead in hubspot" }] as { id: number; agent: string; status: string; why: string; reason?: string | null; recap: string | null }[]
  d.agents!.runsOfAgent = (() => [...runs].reverse()) as never
  d.agents!.runsSince = (() => runs) as never
  await watch(); await settle()
  assert.equal(log.reruns, 0); assert.equal(log.decided, 0)
  const i = S.openIssues()[0]
  assert.equal(i.state, "open"); assert.equal(i.waitsAfter, 51)
  const steps = (db.prepare("SELECT text FROM care_step ORDER BY id").all() as { text: string }[]).map(x => x.text)
  assert.ok(steps.some(t => /I do not run .* again on my own/.test(t)) && !steps.some(t => /no real one has come in/.test(t)), JSON.stringify(steps))
  await watch(); await settle() // left alone while it waits
  assert.equal(log.decided, 0); assert.equal(S.openIssues().length, 1)
  // the next real run fails too: the failure repeated, so Mend fixes it now (no second rerun)
  runs.push({ id: 52, agent: ID, status: "failed", why: "event:a new lead in hubspot", reason: "The app answered 503 Service Unavailable", recap: "Not done." })
  await watch(); await settle()
  assert.equal(log.decided, 1); assert.equal(log.reruns, 0) // fixed, and not tested on a sample: it waits for the next real event
  assert.equal(S.openIssues()[0].waitsAfter, 52)
})

test("an event automation waiting for a real run closes when the next real run works", async () => {
  reset()
  const log = world("The app answered 503 Service Unavailable")
  const { deps } = await import("./deps"), d = await deps()
  const runs = [{ ...(d.agents!.runsOfAgent!(ID, 1)[0] as object), why: "event:a new lead in hubspot" }] as { id: number; agent: string; status: string; why: string; recap: string | null }[]
  d.agents!.runsOfAgent = (() => [...runs].reverse()) as never
  d.agents!.runsSince = (() => runs) as never
  await watch(); await settle()
  runs.push({ id: 53, agent: ID, status: "done", why: "event:a new lead in hubspot", recap: "Added the row." })
  await watch(); await settle()
  assert.equal(S.openIssues().length, 0); assert.equal(log.reruns, 0); assert.equal(log.decided, 0)
})

test("D296: Mend's own fix of an event automation is not tested on a sample; it waits for the next real event", async () => {
  reset()
  const log = world("Step \"Add row\" failed: column \"Email\" not found in sheet Leads.")
  const { deps } = await import("./deps"), d = await deps()
  const runs = [{ ...(d.agents!.runsOfAgent!(ID, 1)[0] as object), why: "event:a new lead in hubspot" }] as { id: number; agent: string; status: string; why: string; reason?: string | null; recap: string | null }[]
  d.agents!.runsOfAgent = (() => [...runs].reverse()) as never
  d.agents!.runsSince = (() => runs) as never
  await watch(); await settle()
  assert.equal(log.decided, 1); assert.equal(log.changes, 1); assert.equal(log.reruns, 0); assert.equal(log.undos, 0); assert.deepEqual(log.needs, [])
  const i = S.openIssues()[0]
  assert.equal(i.waitsAfter, 51)
  assert.match(S.changesOf(i.id)[0].why ?? "", /its next real event tests it/)
  // the next real event fails too: the untested change is taken back and the person is asked
  runs.push({ id: 52, agent: ID, status: "failed", why: "event:a new lead in hubspot", reason: "Step \"Add row\" failed: column \"Email\" not found in sheet Leads.", recap: "Not done." })
  await watch(); await settle()
  assert.equal(log.undos, 1); assert.equal(log.decided, 1); assert.deepEqual(log.needs, ["Test care Leads to sheet did not work. Try again?"])
})

test("D296: the untested fix is kept when the next real event works", async () => {
  reset()
  const log = world("Step \"Add row\" failed: column \"Email\" not found in sheet Leads.")
  const { deps } = await import("./deps"), d = await deps()
  const runs = [{ ...(d.agents!.runsOfAgent!(ID, 1)[0] as object), why: "event:a new lead in hubspot" }] as { id: number; agent: string; status: string; why: string; recap: string | null }[]
  d.agents!.runsOfAgent = (() => [...runs].reverse()) as never
  d.agents!.runsSince = (() => runs) as never
  await watch(); await settle()
  runs.push({ id: 54, agent: ID, status: "done", why: "event:a new lead in hubspot", recap: "Added the row." })
  await watch(); await settle()
  assert.equal(S.openIssues().length, 0); assert.equal(log.undos, 0); assert.equal(log.reruns, 0)
})

test("a test on viaSocket's sample counts as tested, and its note about test entries is passed on", async () => {
  reset()
  const log = world("Step \"Add row\" failed: column \"Email\" not found in sheet Leads.")
  const { deps } = await import("./deps"), d = await deps()
  const SAMPLE = "Tried with a sample from viaSocket, since no real one has come in yet: anything it added (Add a row to your sheet) is a test entry you can delete, or ask Captain to delete it (it asks you first). Done: added the row."
  d.agents!.runAgain = async () => (log.reruns++, { id: 70, agent: ID, status: "done", why: "now", recap: SAMPLE, startedAt: at(), endedAt: at() }) as never
  await watch(); await settle()
  assert.equal(log.changes, 1); assert.equal(log.undos, 0)
  const steps = (db.prepare("SELECT text FROM care_step ORDER BY id").all() as { text: string }[]).map(x => x.text)
  assert.ok(steps.some(t => /test on viaSocket's sample worked.*test entry you can delete/.test(t)), JSON.stringify(steps))
  assert.equal(C.worked({ status: "done", recap: SAMPLE }), true)
  assert.match(C.sampleNote({ status: "done", recap: SAMPLE })!, /^Tried with a sample.*\(it asks you first\)\.$/)
})

test("the sample note ends at Automations' fixed ending, even with dots inside step names", () => {
  const recap = "Tried with a sample from viaSocket, since no real one has come in yet: anything it added (Email raj@shop.in; Save report.pdf to Drive) is a test entry you can delete, or ask Captain to delete it (it asks you first). Done: sent."
  assert.equal(C.sampleNote({ status: "done", recap }), recap.slice(0, recap.indexOf(" Done:")))
  assert.equal(C.sampleNote({ status: "failed", recap: "Tried with a sample from viaSocket, since no real one has come in yet. Step 2 failed." }), "Tried with a sample from viaSocket, since no real one has come in yet.")
})

test("a fix asked for from a chat or Captain carries the sample's note to the person", async () => {
  reset()
  const log = world("Step \"Add row\" failed: column \"Email\" not found in sheet Leads.")
  const { deps } = await import("./deps"), d = await deps()
  const SAMPLE = "Tried with a sample from viaSocket, since no real one has come in yet: anything it added (Add a row to report.v2) is a test entry you can delete, or ask Captain to delete it (it asks you first). Done: added the row."
  d.agents!.runAgain = async () => (log.reruns++, { id: 71, agent: ID, status: "done", why: "now", recap: SAMPLE, startedAt: at(), endedAt: at() }) as never
  ;(d.agents!.runsOfAgent!(ID, 1)[0] as { why: string }).why = "event:a new lead in hubspot" // asked: it still runs on the sample
  const { fixOnRequest } = await import("./fix")
  const out = await fixOnRequest(ID, "It stopped adding leads.", { by: "chief" })
  assert.equal(out.changed, true); assert.equal(log.reruns, 1)
  assert.match(out.note ?? "", /report\.v2\) is a test entry .*\(it asks you first\)\.$/)
  assert.match(out.say, /it asks you first\)\.$/)
})
