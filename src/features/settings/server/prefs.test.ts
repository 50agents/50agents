// Care's rules and the workspace on a throwaway database: defaults are today's behaviour, bad values are refused,
// and the time zone moves the month Usage counts in.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "settings-prefs-"))
delete process.env.WORKSPACE_TZ
const settings = (await import("../server")).default
const S = await import("../server")
const { monthOf } = await import("./ledger")
const { depsForTest } = await import("./deps")
let moved = 0
depsForTest({ agents: { rescheduleAll: () => { moved++ } } })
const post = (p: string, body: unknown) => settings.api!.request(p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })

test("Care's rules start as Care works today, and change one at a time", async () => {
  assert.deepEqual(S.careRules(), { rerun: true, fix: true, pause: "ask", grow: true })
  assert.equal((await post("/care", { pause: "alone" })).status, 200)
  assert.deepEqual(S.careRules(), { rerun: true, fix: true, pause: "alone", grow: true })
  assert.equal((await post("/care", { pause: "sometimes" })).status, 400)
  assert.equal((await post("/care", { fix: "yes" })).status, 400)
  assert.equal((await post("/care", { grow: false })).status, 200)
  assert.equal(S.careRules().grow, false)
  assert.equal((await post("/care", { grow: "no" })).status, 400)
})

test("the workspace's zone is checked, and moves the month", async () => {
  assert.equal(S.workspaceTz(), "UTC", "with no WORKSPACE_TZ a workspace starts in UTC")
  assert.equal((await post("/workspace", { tz: "Mars/Olympus" })).status, 400)
  const edge = new Date("2026-11-30T20:00:00Z") // 1 Dec in Kolkata, still 30 Nov in UTC and New York
  assert.equal(monthOf(edge), "2026-11")
  assert.equal((await post("/workspace", { name: "Acme", tz: "Asia/Kolkata" })).status, 200)
  assert.equal(monthOf(edge), "2026-12")
  assert.equal(moved, 1, "agents' next runs move to the new zone")
  assert.equal((await post("/workspace", { name: "Acme", tz: "America/New_York" })).status, 200)
  assert.equal(S.workspaceTz(), "America/New_York")
  assert.equal(monthOf(edge), "2026-11")
  assert.equal(moved, 2)
  await post("/workspace", { name: "Acme Ltd" })
  assert.equal(moved, 2, "a name change moves nothing")
})
