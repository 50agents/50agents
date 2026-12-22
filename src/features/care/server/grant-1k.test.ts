// apps-1k item 2: Care's Give access, tapped by someone who may not give that connection (Connections' mayGrant). The tap
// is answered plainly ("Only <owner>, an Owner or an Admin can give ..."), never the error that invites Try again, and the
// card does not come back to them: one Give access card goes to the connection's person, or to Owners and Admins.
// Stand-ins, throwaway database; no viaSocket call.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "care-1k-"))
const { migrate, db } = await import("@/server/db")
const S = await import("./store")
const { depsForTest } = await import("./deps")
const { answer, catalogForTest } = await import("./watch")
const { inWorkspace, legacy, person } = await import("@/server/workspace")
catalogForTest(async () => true)
migrate("care", S.MIGRATIONS)

const ID = "agent-care1k00000a"
const RAVI = { id: "p-ravi", name: "Ravi", email: "ravi@example.com", role: "Member" as const }
type Opened = { title: string; purpose?: string; for?: string; openedAs: string | null; choices: { id: string }[] }
function world(refusal: { say: string; askFor: string | null; byName: string | null } | null) {
  const log = { needs: [] as Opened[], receipts: [] as { what: string; ok?: boolean }[], grants: 0 }
  const agent = { id: ID, kind: "agent", name: "Collector", face: "closer", job: "", status: "live" as const, apps: ["gmail"] }
  depsForTest({
    agents: { allAgents: () => [agent], getAgent: () => agent, versionsOfAgent: () => [] },
    connections: { connected: async () => [], accessFor: () => "limited", grantAccess: () => (log.grants++, false), grantRefusal: () => refusal },
    needs: { openNeed: n => (log.needs.push({ title: n.title, purpose: n.purpose, for: n.for, openedAs: person()?.id ?? null, choices: n.choices }), `need-${log.needs.length}`), closeNeed: () => true, openNeedsOf: () => [] },
    activity: { receipt: r => void log.receipts.push({ what: r.what, ok: r.ok }) },
  })
  return log
}
const issue = () => {
  db.exec("DELETE FROM care_issue")
  const i = S.raise({ key: `access:${ID}:gmail`, kind: "access", agent: ID, app: "gmail", appName: "Gmail", title: "Collector may not use Gmail" })
  S.setIssue(i.id, { state: "asks", needId: "need-first" })
  return i.id
}

test("a Member's Give access on Asha's Gmail: the plain reason, no throw, and one card for Asha", async () => {
  const log = world({ say: "Only Asha, an Owner or an Admin can give Collector access to Gmail.", askFor: "p-asha", byName: "Asha" })
  const id = issue()
  await inWorkspace(legacy(), RAVI, () => answer(id, "give")) // no throw: Needs you would reopen it with "Try again"
  assert.equal(log.grants, 1)
  assert.deepEqual(log.receipts, [{ what: "Only Asha, an Owner or an Admin can give Collector access to Gmail. Asked Asha on Needs you.", ok: false }])
  assert.equal(log.needs.length, 1)
  assert.equal(log.needs[0].title, "Give Collector access to Gmail?")
  assert.equal(log.needs[0].for, "p-asha", "addressed to the connection's own person, not the tapper")
  assert.match(log.needs[0].purpose!, /Ravi asked for it, but only you, an Owner or an Admin can give it/)
  const i = S.getIssue(id)!
  assert.equal(i.state, "asks"); assert.equal(i.needId, "need-1", "the issue now waits on Asha's card")
  assert.ok(S.stepsOf(id).some(s => /Only Asha/.test(s.text)), "the reason is on the issue's steps")
})

test("a connection nobody claimed: the card goes to Owners and Admins (opened with no person), never back to the tapper", async () => {
  const log = world({ say: "Only an Owner or an Admin can give Collector access to Gmail.", askFor: null, byName: null })
  const id = issue()
  await inWorkspace(legacy(), RAVI, () => answer(id, "give"))
  assert.equal(log.needs.length, 1)
  assert.equal(log.needs[0].for, undefined)
  assert.equal(log.needs[0].openedAs, null, "no person: Needs you keeps it for the workspace's Owners and Admins")
  assert.match(log.receipts[0].what, /^Only an Owner or an Admin can give Collector access to Gmail\. Asked on Needs you\.$/)
})

test("nothing limited to give (no refusal): the old error stands, and no card is opened", async () => {
  const log = world(null)
  const id = issue()
  await assert.rejects(inWorkspace(legacy(), RAVI, () => answer(id, "give")), /nothing to give/)
  assert.equal(log.needs.length, 0)
})
