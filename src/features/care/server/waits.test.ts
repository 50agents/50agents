// Care's harness 3b (audit proposal 3): a test run that ends waiting on the person (a send in Needs you) is not a pass.
// It proves only the part before that send, so the change is kept with Undo and said to be not proven (audit
// contradiction: "a test that waits counts as a pass"). Stand-ins, throwaway database.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "care-waits-"))
process.env.CREDITS_OFF = "1"
const { migrate, db } = await import("@/server/db")
const S = await import("./store")
const { depsForTest } = await import("./deps")
const { watch, catalogForTest, decideForTest } = await import("./watch")
const { fixOnRequest, WAITS_YOU } = await import("./fix")
catalogForTest(async () => true)
migrate("care", S.MIGRATIONS)

const ID = "agent-waits0000000"
const at = () => new Date().toISOString()
function world(testStatus: "waits" | "done") {
  const log = { changes: 0, undos: 0, needs: [] as string[] }
  const agent = { id: ID, kind: "agent", name: "Lead replies", face: "writer", job: "Reply to new leads", status: "live" as const, apps: ["gmail"], app: null }
  const run = { id: 51, agent: ID, status: "failed" as const, why: "schedule", recap: "Not done: column Email not found.", reason: "Google Sheets said: column Email not found", startedAt: at(), endedAt: at() }
  depsForTest({
    agents: {
      allAgents: () => [agent], getAgent: () => agent, runsOfAgent: () => [run], runsSince: () => [run], versionsOfAgent: () => [], instructionsOf: async () => "Reply to each lead.",
      changeAgent: async () => (log.changes++, 2), changeAgentAs: async () => (log.changes++, 2), undoAgent: async () => (log.undos++, 3),
      runAgain: async () => ({ ...run, id: 60, status: testStatus, recap: testStatus === "waits" ? "Waiting for you: a reply to raj@shop.in" : "Done: replied to 2 leads." }),
    },
    connections: { connected: async () => [{ slug: "gmail", name: "Gmail", label: "me", status: "works" }], accessFor: () => "works", grantAccess: () => false },
    needs: { openNeed: (n: { title: string }) => (log.needs.push(n.title), `need-${log.needs.length}`), closeNeed: () => true, openNeedsOf: () => [] },
  } as never)
  decideForTest(async () => ({ cause: "It asked for Email; the sheet has E-mail.", what: "Uses the E-mail column", instructions: "Reply to each lead from the E-mail column.", app_change: "", fixable: true }))
  return log
}
const reset = () => db.exec("DELETE FROM kv WHERE k = 'care:fixtries'; DELETE FROM care_issue; DELETE FROM care_step; DELETE FROM care_change; DELETE FROM kv WHERE k = 'care:seen'")
const settle = () => new Promise(r => setTimeout(r, 80))
const steps = () => (db.prepare("SELECT kind, text FROM care_step ORDER BY id").all() as { kind: string; text: string }[])

test("Mend: a test that waits on a send is kept with Undo and said to be not proven, never 'it worked'", async () => {
  reset()
  const log = world("waits")
  await watch(); await settle()
  assert.equal(log.changes, 1); assert.equal(log.undos, 0)
  const kept = steps().find(s => s.kind === "kept")
  assert.ok(kept && kept.text.startsWith(WAITS_YOU), String(kept?.text))
  assert.ok(!steps().some(s => /worked/i.test(s.text) && s.kind === "kept"))
  const c = db.prepare("SELECT why, undone FROM care_change").get() as { why: string; undone: number }
  assert.match(c.why, /Not proven yet/); assert.equal(c.undone, 0)
})

test("Asked: fix_it's outcome says tested false and why, in the person's words", async () => {
  reset()
  world("waits")
  const out = await fixOnRequest(ID, "It fails on every lead", { by: "chief" })
  assert.equal(out.changed, true); assert.equal(out.tested, false)
  assert.match(out.say, /got as far as a send that waits for you/)
  assert.doesNotMatch(out.say, /no real one has come in|it worked/)
})

test("a test that ran to the end is still a pass", async () => {
  reset()
  world("done")
  const out = await fixOnRequest(ID, "It fails on every lead", { by: "chief" })
  assert.equal(out.tested, true); assert.match(out.say, /tested it with one run and it worked/)
})

// D296 (Asha, "No, wait for real"): Care's own fix of an event automation is never run on viaSocket's sample. Automations'
// builder already tested the new steps in its sandbox (reads real, every send held, nothing written); Care says that test
// as it was (`settledTest`, Automations 7147128) and still waits for the next real event.
const { attempt } = await import("./fix")
function autoWorld(test: { real: boolean; ran: string[]; held: string[] } | null | "failed") {
  const log = { reruns: 0, settledCalls: 0, changeSettledCalls: 0 }
  const auto = { id: "agent-auto00000000", kind: "automation", name: "New leads to sheet", face: "flow", job: "Log leads", status: "live" as const, apps: ["gmail", "google-sheets"], app: null }
  const d = {
    agents: {
      allAgents: () => [auto], getAgent: () => auto, runsOfAgent: () => [], versionsOfAgent: () => [], instructionsOf: async () => "Add each lead as a row.",
      changeAgentAs: async () => 4, undoAgent: async () => 5, runAgain: async () => (log.reruns++, null),
      changeSettled: async () => (log.changeSettledCalls++, null),
    },
    settledTest: async () => (log.settledCalls++, test === "failed" ? { ok: false, why: "a step's field is not real" } : { ok: true, test }),
  }
  decideForTest(async () => ({ cause: "It asked for Email; the sheet has E-mail.", what: "Uses the E-mail column", instructions: "Add each lead with E-mail.", app_change: "", fixable: true }))
  return { log, d, auto }
}

test("Care's own fix of an event automation: the sandbox test is said as it was, and no run on a sample", async () => {
  reset()
  const { log, d, auto } = autoWorld({ real: false, ran: ["Find new lead mail"], held: ["Would add a row to Leads: \"Raj\""] })
  const i = S.raise({ key: `failing:${auto.id}`, kind: "failing", agent: auto.id, title: "x" })
  const r = await attempt(d as never, i.id, auto as never, "Its runs fail", { by: "care", failedWhy: "event:new email", waitForReal: true })
  assert.equal(typeof r === "object" && r.result, "untested")
  assert.equal(log.reruns, 0, "never run on viaSocket's sample")
  assert.equal(log.settledCalls, 1); assert.equal(log.changeSettledCalls, 0)
  const kept = steps().find(s => s.kind === "kept")!.text
  assert.match(kept, /passed a test in a sandbox on made-up items in its real format \(no real one yet\), with nothing sent or written/)
  assert.doesNotMatch(kept, /your real data/)
  assert.match(kept, /its next real event tests it/)
})

test("the sandbox test on real data says real data; no test said, nothing claimed; a change that did not land is taken back", async () => {
  reset()
  let w = autoWorld({ real: true, ran: ["Find new lead mail"], held: [] })
  let i = S.raise({ key: `failing:${w.auto.id}`, kind: "failing", agent: w.auto.id, title: "x" })
  await attempt(w.d as never, i.id, w.auto as never, "p", { by: "care", waitForReal: true })
  assert.match(steps().find(s => s.kind === "kept")!.text, /sandbox on your real data/)
  reset()
  w = autoWorld(null)
  i = S.raise({ key: `failing:${w.auto.id}`, kind: "failing", agent: w.auto.id, title: "x" })
  await attempt(w.d as never, i.id, w.auto as never, "p", { by: "care", waitForReal: true })
  assert.doesNotMatch(steps().find(s => s.kind === "kept")!.text, /sandbox/)
  reset()
  w = autoWorld("failed")
  i = S.raise({ key: `failing:${w.auto.id}`, kind: "failing", agent: w.auto.id, title: "x" })
  const r = await attempt(w.d as never, i.id, w.auto as never, "p", { by: "care", waitForReal: true })
  assert.equal(typeof r === "object" && r.result, "undone")
  assert.match(steps().find(s => s.kind === "undone")!.text, /a step's field is not real/)
})
