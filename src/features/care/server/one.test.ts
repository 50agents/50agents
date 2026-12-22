// One Care (audit proposal 6): Apps' weekly Review asks Care first (Settings' grow rule, one idea a day across the
// workspace, not while Care is fixing the app) and its "Add it" shows on Care's Changes with a receipt. Throwaway database.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "care-one-"))
process.env.CREDITS_OFF = "1"
const { migrate, db } = await import("@/server/db")
const S = await import("./store")
const { depsForTest } = await import("./deps")
const { growFor, noteGrowChange } = await import("./one")
migrate("care", S.MIGRATIONS)

const receipts: string[] = []
function world(grow = true) {
  receipts.length = 0
  depsForTest({ agents: null, needs: null, connections: null, activity: { receipt: (r: { what: string }) => receipts.push(r.what) }, settings: { careRules: () => ({ grow }) } } as never)
}
const reset = () => db.exec("DELETE FROM care_suggestion; DELETE FROM care_change; DELETE FROM care_issue; DELETE FROM kv WHERE k = 'care:appreview'")

test("growFor: yes once a day across the workspace, and it counts as Grow's idea for the day", async () => {
  reset(); world()
  assert.deepEqual(await growFor("app-1"), { ok: true })
  const second = await growFor("app-2")
  assert.equal(second.ok, false)
  assert.ok(S.lastSuggestionAt(), "Care's own Grow sees the app review and waits a day")
})

test("growFor: no while Settings' grow rule is off, or while Care is fixing that app", async () => {
  reset(); world(false)
  assert.match(String((await growFor("app-1") as { why: string }).why), /turned off/)
  reset(); world(true)
  db.prepare("INSERT INTO care_issue (key, kind, agent, title, state, created_at, updated_at) VALUES ('failing:app-1', 'failing', 'app-1', 't', 'fixing', ?, ?)").run(new Date().toISOString(), new Date().toISOString())
  assert.equal((await growFor("app-1")).ok, false)
  assert.equal((await growFor("app-9")).ok, true)
})

test("a Grow idea of Care's own today keeps the apps' review waiting", async () => {
  reset(); world()
  S.addSuggestion({ agent: "agent-x", title: "t", what: "w", why: "y", instructions: "i" })
  assert.equal((await growFor("app-1")).ok, false)
})

test("noteGrowChange: on Care's Changes as grow with its version, and a receipt by Care", async () => {
  reset(); world()
  await noteGrowChange({ agent: "app-1", name: "Leads", version: 7, what: "Added a Follow-up date field", why: "12 leads have no next step." })
  const c = db.prepare("SELECT agent, kind, what, why, version FROM care_change").get() as Record<string, unknown>
  assert.deepEqual({ ...c }, { agent: "app-1", kind: "grow", what: "Added a Follow-up date field", why: "12 leads have no next step.", version: 7 })
  assert.match(receipts[0], /^Leads: Added a Follow-up date field\. You added it from its Review; undo it on Care\.$/)
})
