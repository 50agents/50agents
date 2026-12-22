// An app an agent lists that viaSocket does not have gets no connect card, and an old card for one goes (21 Nov, live:
// an app's crew member listed "spreadsheet"; Care asked to connect an app that does not exist). Stand-ins, no network.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "care-catalog-"))
process.env.CREDITS_OFF = "1"
const { migrate, db } = await import("@/server/db")
const S = await import("./store")
const { depsForTest } = await import("./deps")
const { watch, catalogForTest } = await import("./watch")
migrate("care", S.MIGRATIONS)

const ID = "agent-closer000000"
let catalog: Record<string, boolean | null> = {}
catalogForTest(async slug => slug in catalog ? catalog[slug] : true)
function world(apps: string[]) {
  const log = { opened: [] as string[], closed: [] as string[] }
  const agent = { id: ID, kind: "agent", name: "Closer", face: "writer", job: "", status: "live" as const, apps, app: "agent-leads" }
  depsForTest({
    agents: { allAgents: () => [agent], getAgent: () => agent, runsOfAgent: () => [], runsSince: () => [], versionsOfAgent: () => [], runAgain: async () => null },
    connections: { connected: async () => [], accessFor: () => "missing", grantAccess: () => false },
    needs: { openNeed: (n: { title: string }) => (log.opened.push(n.title), `need-${log.opened.length}`), closeNeed: (id: string) => (log.closed.push(id), true), openNeedsOf: () => [] },
  } as never)
  return log
}
const reset = () => db.exec("DELETE FROM care_issue; DELETE FROM care_step; DELETE FROM kv WHERE k = 'care:seen'")

test("a slug viaSocket does not have: no connect card; a real one still asks", async () => {
  reset(); catalog = { spreadsheet: false }
  const log = world(["spreadsheet", "google-sheets"])
  await watch()
  assert.deepEqual(log.opened, ["Connect google-sheets for Closer"])
})

test("viaSocket did not answer: no card this pass, the next pass asks", async () => {
  reset(); catalog = { "google-sheets": null }
  assert.deepEqual(world(["google-sheets"]).opened, [])
  await watch()
  catalog = {}
  const log = world(["google-sheets"]); await watch()
  assert.deepEqual(log.opened, ["Connect google-sheets for Closer"])
})

test("an open card for an app viaSocket does not have closes, with no change", async () => {
  reset(); catalog = {}
  world(["spreadsheet"]); await watch() // made before the guard: the catalog said nothing then
  assert.equal(S.openIssues().length, 1)
  catalog = { spreadsheet: false }
  const log = world(["spreadsheet"]); await watch()
  assert.deepEqual(log.closed, ["need-1"])
  assert.deepEqual(log.opened, [])
  assert.equal(S.openIssues().length, 0)
  assert.equal((db.prepare("SELECT COUNT(*) n FROM care_change").get() as { n: number }).n, 0)
})
