// Caps before spending: a run and a day per agent, defaults and an agent's own, plain reasons, Captain uncapped.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "settings-limits-"))
const { migrate } = await import("@/server/db")
const settings = (await import("../server")).default
const L = await import("./ledger")
const Lim = await import("./limits")
const P = await import("../pricing")
;(await import("./deps")).depsForTest({ agents: { getAgent: id => (id === "agent-run1" ? { id, name: "Price watch", kind: "browser" } : undefined) }, activity: { receipt: () => {} } })
migrate("settings", settings.migrations!)

const agent = { name: "Price watch", kind: "browser" as const, id: "agent-run1" }
const spend = (credits: number, at: Date) => L.charge({ by: agent, what: "Browse", usage: { cost: credits / P.CREDITS_PER_USD / P.MARKUP } }, at)

test("midnight in the workspace's zone", () => {
  assert.equal(Lim.dayStart(new Date("2026-11-14T20:00:00Z"), "Asia/Kolkata"), "2026-11-14T18:30:00.000Z")
  assert.equal(Lim.dayStart(new Date("2026-11-14T17:00:00Z"), "Asia/Kolkata"), "2026-11-13T18:30:00.000Z")
  assert.equal(Lim.dayStart(new Date("2026-11-14T03:00:00Z"), "America/New_York"), "2026-11-13T05:00:00.000Z")
})

test("a run stops at its limit, a day at its limit, Captain never, with plain reasons", () => {
  const now = new Date(), start = new Date(now.getTime() - 60_000).toISOString()
  assert.equal(Lim.capOf("agent-run1", start, "Price watch", now), null)
  spend(150, new Date(now.getTime() - 30_000))
  assert.equal(Lim.capOf("agent-run1", start, "Price watch", now), null, "150 of 200")
  spend(60, new Date(now.getTime() - 20_000))
  assert.match(Lim.capOf("agent-run1", start, "Price watch", now) ?? "", /this run reached its 200-credit limit/)
  assert.equal(Lim.capOf("agent-run1", new Date(now.getTime() - 10_000).toISOString(), "Price watch", now), null, "a new run starts fresh")
  spend(800, new Date(now.getTime() - 5_000))
  assert.match(Lim.capOf("agent-run1", undefined, "Price watch", now) ?? "", /Price watch reached its 1,000-credit limit for today/)
  assert.equal(Lim.capOf("chief", start, "Captain", now), null, "Captain's own chats: only the balance")
})

test("defaults and an agent's own limits: set, checked, reset", async () => {
  const post = (p: string, body: unknown) => settings.api!.request(p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
  assert.deepEqual(await (await settings.api!.request("/limits")).json(), Lim.LIMITS_DEFAULT)
  assert.equal((await post("/limits", { run: 500, day: 100 })).status, 400, "a run over a day")
  assert.equal((await post("/limits", { run: 0 })).status, 400)
  assert.deepEqual(await (await post("/limits", { run: 300, day: 2000 })).json(), { run: 300, day: 2000 })
  assert.deepEqual(Lim.limitsOf("agent-run1"), { run: 300, day: 2000, own: false })
  assert.equal((await post("/limits/agent-run1", { day: 5000 })).status, 200)
  assert.deepEqual(Lim.limitsOf("agent-run1"), { run: 300, day: 5000, own: true })
  assert.equal((await post("/limits/agent-nobody", { day: 5000 })).status, 404)
  assert.equal((await post("/limits/agent-run1", { reset: true })).status, 200)
  assert.deepEqual(Lim.limitsOf("agent-run1"), { run: 300, day: 2000, own: false })
  await post("/limits", Lim.LIMITS_DEFAULT)
})
