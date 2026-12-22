// The credits ledger on a throwaway database: the price of an answer and an action, the balance, who spent what, and
// the Usage route the screen reads. Grants (plans, free credits, top-ups) belong to a billing feature, not this repo.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "settings-test-"))
const { migrate } = await import("@/server/db")
const settings = (await import("../server")).default
const L = await import("./ledger")
const P = await import("../pricing")
/** A cost that is `n` credits-per-dollar-worth at the old 2x markup, so the expected credits below stay as written. */
const x2 = (usd: number) => (usd * 2) / P.MARKUP
migrate("settings", settings.migrations!)
;(await import("./deps")).depsForTest({}) // no Needs you here: the out-of-credits item is tested in credits.test.ts

const chief = { name: "Chief", kind: "chief" as const }
const mail = { name: "Morning mail", kind: "agent" as const, id: "agent-abc" }
const nov = new Date("2026-11-12T06:00:00Z"), dec = new Date("2026-12-03T06:00:00Z")

test("an answer costs viaSocket's cost times the markup, in credits; an action its flat price", () => {
  assert.equal(P.creditsForAi(0.0001281), Math.round(0.0001281 * P.MARKUP * 1000 * 100) / 100)
  assert.equal(P.creditsForAi(0.01), 0.01 * P.MARKUP * 1000)
  assert.equal(P.creditsForAi(NaN), 0)
  assert.equal(P.creditsForAi(-1), 0)
  assert.equal(P.creditsForAction("change"), P.ACTION_CREDITS.change)
})

test("charges come off the balance and add up by who did the work", () => {
  const start = L.balance()
  assert.equal(L.charge({ by: chief, what: "Chat", usage: { cost: x2(0.01), total_tokens: 900 }, model: "gpt-6.1-terra" }, nov), 20)
  L.charge({ by: chief, what: "Chat", usage: { cost: x2(0.005) } }, nov)
  L.charge({ by: mail, what: "Run", usage: { cost: x2(0.02) } }, nov)
  L.charge({ by: mail, what: "Send email", action: "change" }, nov)
  assert.equal(L.charge({ by: mail, what: "Run", usage: {} }, nov), 0, "an answer with no cost is not kept")
  const spent = 20 + 10 + 40 + P.ACTION_CREDITS.change
  assert.equal(L.spentIn("2026-11"), spent)
  assert.equal(L.balance(), start - spent)
  const rows = L.byOwner("2026-11")
  assert.deepEqual(rows.map(r => [r.owner, r.credits, r.answers, r.actions]), [["agent-abc", 40 + P.ACTION_CREDITS.change, 1, 1], ["chief", 30, 2, 0]])
  const m = L.ownerMonth("chief", "2026-11")
  assert.deepEqual(m.whats, [{ what: "Chat", credits: 30, count: 2 }])
  assert.deepEqual(m.models, ["gpt-6.1-terra"])
})

test("an AI step in an automation's flow is charged from viaSocket's creditsUsed", () => {
  const before = L.spentIn("2026-11")
  const flow = { name: "Client ping", kind: "automation" as const, id: "agent-flow1" }
  assert.equal(L.charge({ by: flow, what: "AI step", flowCredits: 2 }, nov), 2 * P.FLOW_CREDIT)
  assert.equal(L.charge({ by: flow, what: "AI step", flowCredits: 0 }, nov), 0)
  assert.equal(L.spentIn("2026-11") - before, 2 * P.FLOW_CREDIT)
  assert.equal(L.byOwner("2026-11").find(o => o.owner === "agent-flow1")?.answers, 1, "counted as an AI answer")
})

test("a new month starts at zero spent", () => {
  L.charge({ by: chief, what: "Chat", usage: { cost: x2(0.001) } }, dec)
  assert.equal(L.spentIn("2026-12"), 2)
  const ms = L.months(2, dec)
  assert.deepEqual(ms.map(m => m.month), ["2026-11", "2026-12"])
})

test("spentSince counts charges from an instant on, in any zone's notation, and no grants", () => {
  const from = new Date("2026-12-07T00:00:00+05:30"), after = new Date("2026-12-08T10:00:00Z")
  const before = L.spentSince(from.toISOString())
  L.charge({ by: chief, what: "Chat", usage: { cost: x2(0.001) } }, new Date("2026-12-06T18:00:00Z")) // 23:30 Sunday in Kolkata: before
  L.charge({ by: chief, what: "Chat", usage: { cost: x2(0.001) } }, after)
  assert.equal(L.spentSince("2026-12-07T00:00:00+05:30") - before, 2)
  assert.throws(() => L.spentSince("Monday"), RangeError)
})

test("spentBy: one owner's credits between two times (an agent's run)", () => {
  const t0 = "2026-12-10T08:00:00Z", t1 = "2026-12-10T08:05:00Z"
  L.charge({ by: mail, what: "Run", usage: { cost: x2(0.001) } }, new Date("2026-12-10T07:59:59Z")) // before the run
  L.charge({ by: mail, what: "Run", usage: { cost: x2(0.001) } }, new Date("2026-12-10T08:01:00Z"))
  L.charge({ by: mail, what: "Send email", action: "change" }, new Date("2026-12-10T08:04:00Z"))
  L.charge({ by: chief, what: "Chat", usage: { cost: x2(0.001) } }, new Date("2026-12-10T08:02:00Z")) // someone else
  assert.equal(L.spentBy("agent-abc", t0, t1), 2 + P.ACTION_CREDITS.change)
  const start = new Date(Date.now() - 60_000).toISOString()
  L.charge({ by: mail, what: "Run", usage: { cost: x2(0.001) } })
  assert.equal(L.spentBy("agent-abc", start), 2, "a run still going: up to now")
  assert.equal(L.spentBy("agent-none", t0, t1), 0)
  assert.throws(() => L.spentBy("agent-abc", "soon"), RangeError)
})

test("an answer through the shared AI call is charged to who it was for", async () => {
  const { askAI } = await import("@/server/ai")
  const before = L.spentIn()
  const deps = {
    sleep: async () => {}, history: async () => ({ messages: [] }),
    async listen(_t: string, cb: (e: object) => void) { (deps as { cb?: typeof cb }).cb = cb; return () => {} },
    async send(p: { threadId?: string }) {
      queueMicrotask(() => (deps as { cb?: (e: object) => void }).cb?.({ success: true, response: { data: { content: "ok", message_id: "m1", model: "gpt-6-luna" }, usage: { cost: 0.01 } } }))
      return { threadId: p.threadId!, messageId: "m1" }
    },
  }
  assert.equal(await askAI({ threadId: "t", message: "hi" }, { by: mail, what: "Run", every: 1 }, deps as never), "ok")
  assert.equal(L.spentIn() - before, 0.01 * P.MARKUP * 1000)
})

test("the Usage route answers the screen's shape and refuses a bad owner", async () => {
  const r = await settings.api!.request("/usage?month=2026-11")
  const j = await r.json() as { month: string; owners: unknown[]; plan?: unknown; balance?: unknown }
  assert.equal(j.month, "2026-11"); assert.equal(j.owners.length, 3)
  assert.equal(j.plan, undefined, "no plan without a billing feature"); assert.equal(j.balance, undefined)
  assert.equal((await settings.api!.request("/usage/bad%01id")).status, 404, "a control character is never an owner")
  assert.equal((await settings.api!.request(`/usage/${"x".repeat(121)}`)).status, 404, "nor 121 characters")
  const o = await (await settings.api!.request("/usage/agent-abc?month=2026-11")).json() as { whats: unknown[] }
  assert.equal(o.whats.length, 2)
})

test("the balance is the ledger's hundredths: float leftovers are 0, so out of credits is out", () => {
  const before = L.balance()
  for (const c of [0.1, 0.2]) L.charge({ by: chief, what: "Chat", usage: { cost: c / P.CREDITS_PER_USD / P.MARKUP } })
  const after = L.balance()
  assert.equal(Math.round((before - after) * 100) / 100, 0.3)
  assert.equal(after, Math.round(after * 100) / 100, "never more decimals than the ledger keeps")
})

test("P49: an owner is always an id; an old row whose owner has a space still opens in Usage", async () => {
  const draft = { name: "R1 G4", kind: "automation" as const } // an automation being built has no id yet
  L.charge({ by: draft, what: "Build", usage: { cost: x2(0.001) } }, nov)
  const row = L.logRows({ limit: 1 })[0]
  assert.deepEqual([row.owner, row.name], ["automation-r1-g4", "R1 G4"], "the owner is made from the kind and name; the name still shows")
  assert.equal(L.ownerOf({ name: "  ", kind: "agent" }), "agent-unnamed")
  assert.equal(L.ownerOf({ name: "Mail", kind: "agent", id: "agent-abc" }), "agent-abc")
  // a row from before the fix, owner "R1 G4" as live had it
  const { db } = await import("@/server/db")
  db.prepare(`INSERT INTO settings_ledger (at, month, owner, name, kind, source, what, credits) VALUES (?, '2026-11', 'R1 G4', 'R1 G4', 'automation', 'ai', 'Build', -3)`).run(nov.toISOString())
  const r = await settings.api!.request(`/usage/${encodeURIComponent("R1 G4")}?month=2026-11`)
  assert.equal(r.status, 200)
  assert.deepEqual(((await r.json()) as { whats: { what: string; credits: number }[] }).whats, [{ what: "Build", credits: 3, count: 1 }])
  const log = await (await settings.api!.request(`/log?owner=${encodeURIComponent("R1 G4")}`)).json() as { rows: { who: string }[] }
  assert.deepEqual(log.rows.map(x => x.who), ["R1 G4"], "the log filters by it too")
})

test("spentByWhat: one owner's credits for the named charges only, each a bound value (credits burn, 24 Nov)", () => {
  const t0 = "2026-12-11T08:00:00Z", t1 = "2026-12-11T08:05:00Z"
  L.charge({ by: mail, what: "Plan", usage: { cost: x2(0.001) } }, new Date("2026-12-11T08:01:00Z"))
  L.charge({ by: mail, what: "Plan check", usage: { cost: x2(0.001) } }, new Date("2026-12-11T08:02:00Z"))
  L.charge({ by: mail, what: "Run", usage: { cost: x2(0.001) } }, new Date("2026-12-11T08:03:00Z")) // its own run: not a build
  L.charge({ by: mail, what: "Lookup rows", action: "read" }, new Date("2026-12-11T08:03:30Z"))
  L.charge({ by: chief, what: "Plan", usage: { cost: x2(0.001) } }, new Date("2026-12-11T08:02:00Z")) // someone else
  assert.equal(L.spentByWhat("agent-abc", t0, ["Plan", "Plan check", "Plan test"], t1), 4)
  assert.equal(L.spentByWhat("agent-abc", t0, ["Plan"], t1), 2)
  assert.equal(L.spentByWhat("agent-abc", t0, [], t1), 0)
  assert.equal(L.spentByWhat("agent-abc", t0, ["') OR 1=1 --"], t1), 0, "a what is a value, never SQL")
  assert.throws(() => L.spentByWhat("agent-abc", "soon", ["Plan"]), RangeError)
})
