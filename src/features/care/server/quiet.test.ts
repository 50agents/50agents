// No silent failures and retry before rewrite (21 Nov audit, proposals 1 and 2). A sign-in-worded failure whose apps all
// work was skipped by everyone; it now asks with the app's words and changes nothing. A viaSocket 529 got an AI rewrite
// and a Try again card; it now runs again once first. Stand-ins, throwaway database.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "care-quiet-"))
process.env.CREDITS_OFF = "1"
const { migrate, db } = await import("@/server/db")
const S = await import("./store")
const { depsForTest } = await import("./deps")
const { watch, catalogForTest, decideForTest } = await import("./watch")
catalogForTest(async () => true)
migrate("care", S.MIGRATIONS)

const ID = "agent-quiet0000000"
const at = () => new Date().toISOString()
type Conn = { slug: string; name: string; label: string; status: "works" | "needs reconnecting" }
function world(reason: string, o: { conns?: Conn[]; rerun?: "done" | "failed" } = {}) {
  const log = { needs: [] as { title: string; purpose?: string }[], reruns: 0, changes: 0, decided: 0 }
  const agent = { id: ID, kind: "agent", name: "Weekly report", face: "writer", job: "", status: "live" as const, apps: ["google-sheets", "slack"], app: null }
  const run = { id: 41, agent: ID, status: "failed" as const, why: "schedule", recap: "Not done: the report did not post.", reason, startedAt: at(), endedAt: at() }
  const conns = o.conns ?? [{ slug: "google-sheets", name: "Google Sheets", label: "me", status: "works" as const }, { slug: "slack", name: "Slack", label: "Acme", status: "works" as const }]
  depsForTest({
    agents: {
      allAgents: () => [agent], getAgent: () => agent, runsOfAgent: () => [run], runsSince: () => [run], versionsOfAgent: () => [], instructionsOf: async () => "Post the totals.",
      changeAgent: async () => (log.changes++, 2), changeAgentAs: async () => (log.changes++, 2), undoAgent: async () => 3,
      runAgain: async () => (log.reruns++, { ...run, id: 42 + log.reruns, status: o.rerun ?? "done" }),
    },
    connections: { connected: async () => conns, accessFor: () => "works", grantAccess: () => false },
    needs: { openNeed: (n: { title: string; purpose?: string }) => (log.needs.push({ title: n.title, purpose: n.purpose }), `need-${log.needs.length}`), closeNeed: () => true, openNeedsOf: () => [] },
  } as never)
  decideForTest(async () => (log.decided++, { cause: "x", change: "y", what: "y", instructions: "z", fixable: true }) as never)
  return log
}
const reset = () => db.exec("DELETE FROM care_issue; DELETE FROM care_step; DELETE FROM care_change; DELETE FROM kv WHERE k = 'care:seen'")
const settle = () => new Promise(r => setTimeout(r, 50))

test("a 403 on one sheet while Google Sheets works: one question with the app's words, nothing changed", async () => {
  reset()
  const log = world("Google Sheets said: 403 The caller does not have permission (spreadsheet Sales 2026).")
  await watch(); await settle()
  assert.deepEqual(log.needs.map(n => n.title), ["Weekly report did not work. Try again?"])
  assert.match(log.needs[0].purpose ?? "", /The app said no: Google Sheets said: 403/)
  assert.equal(log.decided, 0); assert.equal(log.changes, 0); assert.equal(log.reruns, 0)
})

test("a trial that ended: the same question, never a rewrite", async () => {
  reset()
  const log = world("Your free trial of Typeform has expired.")
  await watch(); await settle()
  assert.equal(log.needs.length, 1); assert.equal(log.decided, 0)
})

test("a sign-in failure while its app's sign-in really expired: the sign-in card holds it, no failing issue", async () => {
  reset()
  const log = world("Gmail's token has expired: sign in again.", { conns: [{ slug: "google-sheets", name: "Google Sheets", label: "me", status: "needs reconnecting" }, { slug: "slack", name: "Slack", label: "Acme", status: "works" }] })
  await watch(); await settle()
  assert.deepEqual(log.needs.map(n => n.title), ["Sign in to Google Sheets again"])
  assert.ok(!S.openIssues().some(i => i.kind === "failing"))
})

test("viaSocket's 529: runs again once first, and a rerun that works changes nothing", async () => {
  reset()
  const log = world("The AI service returned an error: upstream model overloaded (code 529).")
  await watch(); await settle()
  assert.equal(log.reruns, 1); assert.equal(log.decided, 0); assert.deepEqual(log.needs, [])
})
