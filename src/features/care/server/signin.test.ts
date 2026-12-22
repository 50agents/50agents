// A sign-in card closes once its app works again, whatever else stops a pass (21 Nov, live: ClickUp signed in again,
// the card stayed open). Stand-ins, throwaway database.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "care-signin-"))
delete process.env.CREDITS_OFF
const { migrate, db } = await import("@/server/db")
const { onGate } = await import("@/server/ai")
const S = await import("./store")
const { depsForTest } = await import("./deps")
const { watch } = await import("./watch")
migrate("care", S.MIGRATIONS)

const ID = "agent-signin000000"
type St = "works" | "needs reconnecting"
function world(clickup: St[]) {
  const log = { opened: [] as string[], closed: [] as string[] }
  const agent = { id: ID, kind: "automation", name: "Standup", face: "writer", job: "", status: "live" as const, apps: ["clickup"] }
  depsForTest({
    agents: { allAgents: () => [agent], getAgent: () => agent, runsOfAgent: () => [], runsSince: () => [], versionsOfAgent: () => [], runAgain: async () => null },
    connections: { connected: async () => clickup.map(status => ({ slug: "clickup", name: "ClickUp", label: "me", status })), accessFor: () => "works", grantAccess: () => false },
    needs: { openNeed: (n: { title: string }) => (log.opened.push(n.title), `need-${log.opened.length}`), closeNeed: (id: string) => (log.closed.push(id), true), openNeedsOf: () => [] },
  } as never)
  return log
}
const reset = () => db.exec("DELETE FROM care_issue; DELETE FROM care_change; DELETE FROM kv WHERE k = 'care:seen'")

test("no working ClickUp: one card; signed in again: the card closes on the next watch", async () => {
  reset()
  const a = world(["needs reconnecting"])
  await watch(); await watch()
  assert.deepEqual(a.opened, ["Sign in to ClickUp again"])
  const b = world(["works"])
  await watch()
  assert.deepEqual(b.closed, ["need-1"])
  assert.equal(S.openIssues().length, 0)
})

test("signed in again as a second connection: the old one still expired, the card still closes", async () => {
  reset()
  world(["needs reconnecting"]); await watch()
  const b = world(["needs reconnecting", "works"])
  await watch()
  assert.deepEqual(b.closed, ["need-1"])
})

test("out of credits: the card still closes once ClickUp works, and no new card opens", async () => {
  reset()
  world(["needs reconnecting"]); await watch()
  const off = onGate(() => "Out of credits: add the plan or top up in Settings, Usage.")
  try {
    const b = world(["works"])
    await watch()
    assert.deepEqual(b.closed, ["need-1"])
    assert.equal(S.openIssues().length, 0)
    const c = world(["needs reconnecting"])
    await watch()
    assert.deepEqual(c.opened, []) // D214: Care opens nothing while out of credits
  } finally { off() }
})

