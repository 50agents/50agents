// D323 ("Yes, 300 an hour"): the breaker on automatic spend. It trips once a workspace's automatic spend in
// the last hour passes 300 credits: automatic AI work is refused before the call, a person's own work still passes, one
// Needs you item says what spent it, and Carry on resets the hour. Spend a person started never counts.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "settings-breaker-"))
const W = await import("@/server/workspace")
const { db, migrate, kv } = await import("@/server/db")
const settings = (await import("../server")).default
const S = await import("../server")
const AI = await import("@/server/ai")
const B = await import("./breaker")
const P = await import("../pricing")
const { depsForTest } = await import("./deps")

const items: { id: string; kind: string; title: string; facts: { label: string; value: string }[]; open: boolean }[] = []
depsForTest({
  needs: {
    openNeed: i => { const id = `n${items.length + 1}`; items.push({ id, kind: i.kind, title: i.title, facts: (i.facts ?? []) as never, open: true }); return id },
    openNeedsOf: () => items.filter(i => i.open),
    closeNeed: id => { const i = items.find(x => x.id === id); if (!i?.open) return false; i.open = false; return true },
  },
  activity: { receipt: () => {} },
})
const owner = { id: "asha", name: "Asha", email: "asha@example.com", role: "Owner" as const }
const w = W.createWorkspace("777", "Burner", false)
W.inWorkspace(w, undefined, () => migrate("settings", settings.migrations!))
const lead = { name: "Lead logger", kind: "automation", id: "agent-lead" } as const
const care = { name: "Care", kind: "care" } as const
/** Spends about `credits` as one charge, automatic or not (an app action's flat price is too small to count on). */
const spend = (by: { name: string; kind: string; id?: string }, what: string, credits: number, auto: boolean) =>
  W.inWorkspace(w, undefined, () => S.charge({ by: by as never, what, flowCredits: credits / P.creditsForFlow(1), auto }))
const settle = () => new Promise(r => setTimeout(r, 20))
const reset = () => W.inWorkspace(w, undefined, () => { db.exec("DELETE FROM settings_ledger WHERE credits < 0"); kv.set("settings:breaker", { resetAt: null, trippedAt: null }) })
const spentNow = () => W.inWorkspace(w, undefined, () => B.hourSpend().credits)

test("automatic spend over 300 in the hour trips it: automatic work refused, a person's own work passes, one Needs you item", async () => {
  reset()
  spend(lead, "Plan", 200, true)
  assert.ok(spentNow() > 0 && spentNow() <= 300, `spent ${spentNow()}`)
  assert.equal(W.inWorkspace(w, undefined, () => AI.blocked({ ai: true })), null) // under the limit: the timer's work goes on
  spend(care, "Fix", 150, true)
  assert.ok(spentNow() > 300, `spent ${spentNow()}`)
  assert.equal(W.inWorkspace(w, undefined, () => AI.blocked({ by: care as never, what: "Fix", ai: true })), B.BREAKER_WHY) // the timer, a tool call
  assert.equal(W.inWorkspace(w, owner, () => AI.blocked({ by: { name: "Captain", kind: "chief" } as never, what: "Chat", ai: true })), null) // the person's own message
  assert.equal(W.inWorkspace(w, owner, () => AI.asSystem(() => AI.blocked({ ai: true }))), B.BREAKER_WHY) // a hand-off inside a person's request
  await settle()
  const open = items.filter(i => i.open && i.kind === "breaker")
  assert.equal(open.length, 1)
  assert.match(open[0].title, /Automatic work is paused/)
  assert.deepEqual(open[0].facts.map(f => f.label), ["Lead logger · Plan", "Care · Fix"]) // what spent it, most first
  W.inWorkspace(w, undefined, () => AI.blocked({ ai: true })) // asked again: no second item
  await settle()
  assert.equal(items.filter(i => i.open && i.kind === "breaker").length, 1)
})

test("Carry on resets the hour: automatic work goes on until it spends another 300", async () => {
  await W.inWorkspace(w, owner, () => settings.onNeed!({ kind: "breaker", choice: "carry", payload: null } as never))
  assert.equal(W.inWorkspace(w, undefined, () => AI.blocked({ ai: true })), null)
  await settle()
  assert.equal(items.filter(i => i.open && i.kind === "breaker").length, 0) // closed once it is no longer tripped
  spend(lead, "Plan", 350, true)
  assert.equal(W.inWorkspace(w, undefined, () => AI.blocked({ ai: true })), B.BREAKER_WHY)
})

test("spend a person started never counts", async () => {
  reset()
  spend({ name: "Captain", kind: "chief" }, "Chat", 1000, false)
  assert.equal(spentNow(), 0)
  assert.equal(W.inWorkspace(w, undefined, () => AI.blocked({ ai: true })), null)
})

test("a charge is marked by the request it runs in: a person's request is not automatic, the timer and asSystem are", async () => {
  reset()
  const ev = (auto?: boolean) => ({ by: lead as never, what: "Run", usage: { cost: 1 }, threadId: "t", ...(auto === undefined ? {} : { auto }) })
  W.inWorkspace(w, owner, () => AI.reportUsage(ev())) // a person's Run now: not counted
  assert.equal(spentNow(), 0)
  W.inWorkspace(w, owner, () => AI.asSystem(() => AI.reportUsage(ev()))) // a hand-off inside it: counted
  const one = spentNow()
  assert.ok(one > 0)
  W.inWorkspace(w, undefined, () => AI.reportUsage(ev())) // the timer: counted
  assert.ok(spentNow() > one)
  // an app action charged in a person's request is not automatic either
  const before = spentNow()
  W.inWorkspace(w, owner, () => S.charge({ by: lead as never, what: "Add row", action: "change" }))
  assert.equal(spentNow(), before)
})

test("a tool Captain calls while answering the person (asPerson) is the person's own; asSystem inside it is not", () => {
  reset()
  spend(lead, "Plan", 400, true)
  assert.equal(W.inWorkspace(w, undefined, () => AI.asPerson(() => AI.blocked({ by: lead as never, what: "Plan", ai: true }))), null) // the build they asked Captain for
  assert.equal(W.inWorkspace(w, undefined, () => AI.asPerson(() => AI.asSystem(() => AI.blocked({ ai: true })))), B.BREAKER_WHY) // a hand-off from it
})


test("review 1: only AI calls are gated; every other blocked() caller still means out of credits", () => {
  reset()
  spend(lead, "Plan", 400, true)
  assert.equal(W.inWorkspace(w, undefined, () => AI.blocked({ ai: true })), B.BREAKER_WHY)
  assert.equal(W.inWorkspace(w, undefined, () => AI.blocked()), null) // a flow's hold, a scheduled run's start, run.ts: untouched
})

test("review 2: once tripped it stays tripped until Carry on or under 150, so the item never flaps", async () => {
  reset(); items.length = 0
  spend(lead, "Plan", 400, true)
  W.inWorkspace(w, undefined, () => AI.blocked({ ai: true }))
  // part of the spend leaves the hour: 200 left, under 300 but over 150: still tripped, one item
  W.inWorkspace(w, undefined, () => db.prepare("UPDATE settings_ledger SET credits = credits / 2 WHERE credits < 0").run())
  assert.ok(spentNow() < 300 && spentNow() > 150, `spent ${spentNow()}`)
  assert.equal(W.inWorkspace(w, undefined, () => AI.blocked({ ai: true })), B.BREAKER_WHY)
  await settle()
  assert.equal(items.filter(i => i.kind === "breaker").length, 1)
  // the hour passes (Settings' tick looks even with no automatic work): under 150, it clears and the item closes
  W.inWorkspace(w, undefined, () => db.prepare("UPDATE settings_ledger SET at = ? WHERE credits < 0").run(new Date(Date.now() - 2 * 3600_000).toISOString()))
  await W.inWorkspace(w, undefined, () => settings.tick!())
  await settle()
  assert.equal(W.inWorkspace(w, undefined, () => B.breakerState().trippedAt), null)
  assert.equal(items.filter(i => i.open && i.kind === "breaker").length, 0)
})

test("review 3: an app action Captain runs for the person (asPerson) is not automatic", () => {
  reset()
  W.inWorkspace(w, undefined, () => AI.asPerson(() => S.charge({ by: { name: "Captain", kind: "chief" } as never, what: "Add row", action: "change" })))
  assert.equal(spentNow(), 0)
})
