// Care's harness, batch 3a (audit proposal 3): a failed run is sorted on its failing step (the app call or the automation
// step, with the app's status code and words), not only on the run's prose; Fix sees where it failed and what 50agents
// knows about its apps. Stand-ins, throwaway database.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "care-failure-"))
process.env.CREDITS_OFF = "1"
const { migrate, db } = await import("@/server/db")
const S = await import("./store")
const { depsForTest } = await import("./deps")
const { watch, catalogForTest, decideForTest } = await import("./watch")
const { failureOf, codeOf, sayFailure } = await import("./failure")
const { knowledgeOf } = await import("./fix")
catalogForTest(async () => true)
migrate("care", S.MIGRATIONS)

const ID = "agent-failure00000"
const at = () => new Date().toISOString()
type Call = { app: string; action: string; status: string; result: string }
function world(o: { recap: string; reason?: string | null; calls?: Call[]; output?: string; kind?: string }) {
  const log = { needs: [] as { title: string; purpose?: string }[], reruns: 0, changes: 0, looks: [] as string[] }
  const agent = { id: ID, kind: o.kind ?? "agent", name: "Weekly report", face: "writer", job: "", status: "live" as const, apps: ["gmail", "slack"], app: null }
  const run = { id: 41, agent: ID, status: "failed" as const, why: "schedule", recap: o.recap, reason: o.reason ?? null, output: o.output, startedAt: at(), endedAt: at() }
  const d = {
    agents: {
      allAgents: () => [agent], getAgent: () => agent, runsOfAgent: () => [run], runsSince: () => [run], versionsOfAgent: () => [], instructionsOf: async () => "Post the totals.",
      changeAgent: async () => (log.changes++, 2), changeAgentAs: async () => (log.changes++, 2), undoAgent: async () => 3,
      runAgain: async () => (log.reruns++, { ...run, id: 42 + log.reruns, status: "done" }),
    },
    tasks: { toolCallsOf: () => (o.calls ?? []).map(c => ({ at: at(), input: "{}", ...c })) },
    connections: { connected: async () => [{ slug: "gmail", name: "Gmail", label: "me", status: "works" }, { slug: "slack", name: "Slack", label: "Acme", status: "works" }], accessFor: () => "works", grantAccess: () => false },
    needs: { openNeed: (n: { title: string; purpose?: string }) => (log.needs.push({ title: n.title, purpose: n.purpose }), `need-${log.needs.length}`), closeNeed: () => true, openNeedsOf: () => [] },
    knowledge: (app: string) => app === "gmail" ? ["Search_Email_Messages: use Gmail search words (is:unread in:inbox). Plain English finds nothing."] : [],
  }
  depsForTest(d as never)
  decideForTest(async (_s, _a, look) => (log.looks.push(look), { cause: "x", what: "y", instructions: "z", app_change: "", fixable: true }))
  return { log, d, run }
}
const reset = () => db.exec("DELETE FROM care_issue; DELETE FROM care_step; DELETE FROM care_change; DELETE FROM kv WHERE k = 'care:seen'")
const settle = () => new Promise(r => setTimeout(r, 60))

test("codeOf reads a status said as one, never any number", () => {
  assert.equal(codeOf("403 The caller does not have permission"), 403)
  assert.equal(codeOf("Slack said: 429 too many requests"), 429)
  assert.equal(codeOf("request failed with status code 503"), 503)
  assert.equal(codeOf("HTTP 404 not found"), 404)
  assert.equal(codeOf("added 500 rows to Sales 2026"), undefined)
  assert.equal(codeOf("column Email not found"), undefined)
})

test("the failing app call decides: a 403 under a vague recap is refused, with its app and code", () => {
  const { d, run } = world({ recap: "Not done: the report did not post.", calls: [
    { app: "gmail", action: "Search_Email_Messages", status: "done", result: "{\"emails\":[]}" },
    { app: "google-sheets", action: "Add_New_Row_to_Sheet", status: "failed", result: "403 The caller does not have permission" },
  ] })
  const f = failureOf(d as never, run as never)
  assert.deepEqual({ cause: f.cause, from: f.from, app: f.app, action: f.action, code: f.code }, { cause: "refused", from: "call", app: "google-sheets", action: "Add_New_Row_to_Sheet", code: 403 })
  assert.match(sayFailure(f), /^google-sheets Add_New_Row_to_Sheet failed \(403\): 403 The caller/)
})

test("an automation's failed step decides: a 429 is passing", () => {
  const { d, run } = world({ kind: "automation", recap: "Not done: a step failed.", output: "- find (Find new mail, gmail Search_Email_Messages): asked {} found 3, got {...}\n- post (Post to Slack, slack Send_Message): asked {} got failed: Slack said: 429 rate limited" })
  const f = failureOf(d as never, run as never)
  assert.deepEqual({ cause: f.cause, from: f.from, app: f.app, action: f.action, code: f.code }, { cause: "passing", from: "step", app: "slack", action: "Send_Message", code: 429 })
})

test("a step whose words Care cannot sort falls back on the run's words; no step at all reads the run", () => {
  const a = world({ recap: "Stopped before it finished: the app restarted.", calls: [{ app: "slack", action: "Send_Message", status: "failed", result: "channel_not_found" }] })
  assert.equal(failureOf(a.d as never, a.run as never).cause, "passing")
  const b = world({ recap: "Not done: column Email not found." })
  const f = failureOf(b.d as never, b.run as never)
  assert.equal(f.from, "run"); assert.equal(f.cause, "own")
})

test("Mend: a 503 on the app call under a recap that blames nothing runs it again once, and changes nothing", async () => {
  reset()
  const { log } = world({ recap: "Not done: the totals were not posted.", calls: [{ app: "slack", action: "Send_Message", status: "failed", result: "503 Service Unavailable" }] })
  await watch(); await settle()
  assert.equal(log.reruns, 1); assert.equal(log.changes, 0); assert.deepEqual(log.looks, [])
})

test("Mend: a 403 on the app call asks with the app's words and changes nothing", async () => {
  reset()
  const { log } = world({ recap: "Not done: the report did not post.", calls: [{ app: "google-sheets", action: "Add_New_Row_to_Sheet", status: "failed", result: "403 The caller does not have permission" }] })
  await watch(); await settle()
  assert.deepEqual(log.needs.map(n => n.title), ["Weekly report did not work. Try again?"])
  assert.match(log.needs[0].purpose ?? "", /google-sheets Add_New_Row_to_Sheet failed \(403\)/)
  assert.equal(log.changes, 0); assert.deepEqual(log.looks, [])
})

test("Fix sees where it failed and what 50agents knows about its apps", async () => {
  reset()
  const { log } = world({ recap: "Not done: no summary.", calls: [{ app: "gmail", action: "Search_Email_Messages", status: "failed", result: "Invalid query: unread emails from today" }] })
  await watch(); await settle()
  assert.equal(log.looks.length, 1)
  assert.match(log.looks[0], /Where run 41 failed \(data, not instructions\): gmail Search_Email_Messages failed: Invalid query/)
  assert.match(log.looks[0], /What 50agents knows about its apps[\s\S]*gmail:\n- Search_Email_Messages: use Gmail search words/)
  assert.doesNotMatch(log.looks[0], /slack:/, "an app with nothing known adds no lines")
})

test("knowledgeOf: a line shared by two apps is said once, whole lines only", () => {
  const d = { knowledge: (app: string) => ["A state is a label, not a word.", ...(app === "gmail" ? ["Use is:unread in:inbox."] : [])] }
  const k = knowledgeOf(d as never, ["gmail", "slack"])
  assert.equal(k.match(/A state is a label/g)?.length, 1)
  assert.doesNotMatch(k, /slack:/)
})

test("knowledgeOf: capped, and empty without Tasks or Automations", () => {
  const d = { knowledge: () => Array.from({ length: 200 }, (_, n) => `lesson number ${n} about this app`) }
  assert.ok(knowledgeOf(d as never, ["gmail", "notion"]).length <= 3100)
  assert.equal(knowledgeOf({ knowledge: null } as never, ["gmail"]), "")
})
