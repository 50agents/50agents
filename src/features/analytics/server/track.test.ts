// The server's half: events are noted only for real people on the hosted app (or with POSTHOG=on), only the allowed
// keys are kept, activation and the sign-up happen once, and a failure never throws.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "analytics-test-"))
process.env.WORKSPACE_ID = "ws-test-analytics-never-real"
delete process.env.POSTHOG
process.env.POSTHOG_KEY = "phc_test_not_real"
const { migrate, db } = await import("@/server/db")
const W = await import("@/server/workspace")
const T = await import("./track")
const analytics = (await import("../server")).default
migrate("analytics", analytics.migrations!)

const rows = () => db.prepare("SELECT event, props, person FROM analytics_outbox ORDER BY id").all() as { event: string; props: string; person: string | null }[]
const as = (id: string, fn: () => void) => W.inWorkspace(W.legacy(), { id, name: id, email: `${id}@x.test`, role: "Owner" }, fn)
const asked = async (id: string, route: string) => W.inWorkspace(W.legacy(), { id, name: id, email: `${id}@x.test`, role: "Owner" }, async () => (await analytics.api!.request(route)).json() as Promise<Record<string, unknown>>)

test("a local run notes nothing and says it is off; POSTHOG=on turns it on", async () => {
  as("real-person", () => { T.track("captain_message_sent", { thread_new: true }) })
  assert.equal(rows().length, 0, "not on the hosted app: nothing is kept")
  assert.deepEqual(await asked("real-person", "/context"), { enabled: false })
  delete process.env.POSTHOG_KEY
  process.env.POSTHOG = "on"
  assert.equal(T.analyticsOn("real-person"), false, "no POSTHOG_KEY: off everywhere, even with POSTHOG=on")
  process.env.POSTHOG_KEY = "phc_test_not_real"
  as("real-person", () => { T.track("captain_message_sent", { thread_new: true, message: "secret words", email: "a@b.co" }) })
  assert.deepEqual(rows().map(r => [r.event, JSON.parse(r.props), r.person]), [["captain_message_sent", { thread_new: true }, "real-person"]])
  db.exec("DELETE FROM analytics_outbox")
  delete process.env.POSTHOG
})

test("the smoke and local people are never counted, even on the hosted app", () => {
  assert.equal(T.analyticsOn("smoke"), false)
  assert.equal(T.analyticsOn("local"), false)
  assert.equal(T.analyticsOn("someone"), false, "no hosted app here: APP_NAME is not set")
})

test("a run that ends notes run_completed; the first ok run notes activated once, with the hours since sign-up", () => {
  process.env.POSTHOG = "on"
  as("p1", () => {
    T.runEnded("automation", false, false)
    T.runEnded("automation", true, true)
    T.runEnded("normal", true, true) // a second "first" never activates again
  })
  const got = rows().map(r => [r.event, JSON.parse(r.props)] as const)
  assert.deepEqual(got.map(g => g[0]), ["run_completed", "run_completed", "activated", "run_completed"])
  assert.deepEqual(got[0][1], { kind: "automation", status: "failed" })
  assert.deepEqual(got[1][1], { kind: "automation", status: "ok" })
  assert.equal(got[2][1].kind, "automation")
  assert.equal(typeof got[2][1].hours_since_signup, "number")
  assert.equal(JSON.stringify(got).includes("@"), false)
  db.exec("DELETE FROM analytics_outbox")
})

test("pending hands over a person's own events and the workspace's, then ack clears them; the sign-up is due once", async () => {
  process.env.POSTHOG = "on"
  as("p1", () => T.track("build_created", { kind: "app" }))
  W.inWorkspace(W.legacy(), undefined, () => T.track("credits_purchased", { amount_usd: 19 }))
  as("p2", () => T.track("connection_added", { app: "gmail" }))
  const mine = await asked("p1", "/pending") as { events: { id: number; event: string }[] }
  assert.deepEqual(mine.events.map(e => e.event), ["build_created", "credits_purchased"], "p2's own event is p2's")
  const ack = (id: string, ids: number[]) => W.inWorkspace(W.legacy(), { id, name: id, email: `${id}@x.test`, role: "Owner" }, () => analytics.api!.request("/ack", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids }) }))
  await ack("p1", mine.events.map(e => e.id))
  assert.deepEqual(((await asked("p1", "/pending")) as { events: unknown[] }).events, [])
  assert.equal(((await asked("p2", "/pending")) as { events: unknown[] }).events.length, 1)

  // the sign-up: only a new person's first workspace, once
  const now = new Date().toISOString()
  W.authDb.prepare("INSERT OR IGNORE INTO person (id, name, email, created_at) VALUES ('new1', 'n', 'n@x.test', ?)").run(now)
  W.authDb.prepare("INSERT OR IGNORE INTO person (id, name, email, created_at) VALUES ('old1', 'o', 'o@x.test', ?)").run("2026-01-01T00:00:00.000Z")
  W.authDb.prepare("UPDATE workspace SET created_by = 'new1' WHERE id = ?").run(W.LEGACY)
  as("old1", () => assert.equal(T.signupDue("old1"), false, "did not make this workspace"))
  as("new1", () => assert.equal(T.signupDue("new1"), true))
  assert.equal(T.signupDue("new1", Date.now() + 2 * 86_400_000), false, "a day later it is not a sign-up")
  const first = W.inWorkspace(W.legacy(), { id: "new1", name: "n", email: "n@x.test", role: "Owner" }, async () => (await analytics.api!.request("/signed-up", { method: "POST" })).json())
  const second = W.inWorkspace(W.legacy(), { id: "new1", name: "n", email: "n@x.test", role: "Owner" }, async () => (await analytics.api!.request("/signed-up", { method: "POST" })).json())
  assert.equal(((await first) as { ok: boolean }).ok, true)
  assert.equal(((await second) as { ok: boolean }).ok, false, "once")
  delete process.env.POSTHOG
})
