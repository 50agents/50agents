// Grow with stand-ins for Agents, Needs you, Settings and the AI, on a throwaway database: one a day, Try it is a version,
// No thanks and Dismiss are never offered again, the Settings switch, and agents only (no app crews).
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "care-grow-"))
const { migrate, db } = await import("@/server/db")
const S = await import("./store")
const { depsForTest } = await import("./deps")
const { grow, answerGrow } = await import("./grow")
migrate("care", S.MIGRATIONS)

const run = (i: number) => ({ id: i, agent: "agent-aaaaaaaaaaaa", status: "done" as const, why: "schedule", recap: "Wrote it.", startedAt: new Date().toISOString(), endedAt: null })
function world(o: { grow?: boolean; app?: string | null; kind?: string; status?: string; settled?: { ok: true; test: null } | { ok: false; why: string } } = {}) {
  const log = { needs: [] as { title: string; payload: unknown }[], open: new Set<string>(), changes: [] as string[], undos: 0, receipts: [] as string[] }
  const agent = { id: "agent-aaaaaaaaaaaa", kind: o.kind ?? "agent", name: "Morning mail", face: "writer", job: "mail", status: (o.status ?? "live") as "live", apps: [], app: o.app ?? null }
  depsForTest({
    settings: { careRules: () => ({ grow: o.grow ?? true }) },
    agents: {
      allAgents: () => [agent], getAgent: () => agent, runsOfAgent: () => [6, 5, 4, 3, 2, 1].map(run), versionsOfAgent: () => [],
      instructionsOf: async () => "Summarise mail.", changeAgent: async (_id, p) => (log.changes.push(p.instructions!), 2),
      undoAgent: async () => (log.undos++, 3),
    },
    activity: { receipt: (r: { what: string }) => log.receipts.push(r.what) },
    ...(o.settled ? { settledTest: async () => o.settled! } : {}),
    needs: {
      openNeed: n => { const id = `need-${log.needs.length + 1}`; log.needs.push({ title: n.title, payload: n.payload }); log.open.add(id); return id },
      openNeedsOf: () => [...log.open].map(id => ({ id, kind: "grow", payload: null })), closeNeed: id => log.open.delete(id),
    },
  })
  return log
}
const idea = (what: string) => async () => ({ suggest: true, title: `${what}?`, why: "You declined 4 of 5.", what, instructions: `Summarise mail. ${what}.` })
const fresh = () => db.exec("DELETE FROM care_suggestion; DELETE FROM care_change; DELETE FROM kv WHERE k = 'care:growlook';")

test("one suggestion opens; no second one the same day", async () => {
  fresh(); const log = world()
  const id = await grow(idea("Leaves newsletters out"))
  assert.ok(id)
  assert.equal(log.needs.length, 1)
  assert.deepEqual(log.needs[0].payload, { grow: id })
  assert.equal(await grow(idea("Something else")), null)
})

test("Try it saves the change as a version by Care, with a change row for Undo", async () => {
  fresh(); const log = world()
  const id = (await grow(idea("Leaves newsletters out")))!
  await answerGrow(id, "try")
  assert.deepEqual(log.changes, ["Summarise mail. Leaves newsletters out."])
  assert.equal(S.getSuggestion(id)!.state, "tried")
  const c = S.changes(1)[0]
  assert.equal(c.kind, "grow"); assert.equal(c.version, 2)
})

test("No thanks is never offered again", async () => {
  fresh(); world()
  const id = (await grow(idea("Leaves newsletters out")))!
  await answerGrow(id, "no")
  db.exec("UPDATE care_suggestion SET at = '2020-01-01T00:00:00.000Z'") // a week and a day later
  S.growLooks.set({ at: "2020-01-01T00:00:00.000Z", agents: {} }) // with new runs since
  let asked: string[] = []
  const again = await grow(async (_a, _f, turnedDown) => { asked = turnedDown; return { suggest: true, title: "Again?", why: "", what: "Leaves newsletters out", instructions: "x" } })
  assert.deepEqual(asked, ["Leaves newsletters out"])
  assert.equal(again, null)
})

test("a dismissed suggestion counts as turned down", async () => {
  fresh(); const log = world()
  const id = (await grow(idea("Shorter summary")))!
  log.open.clear() // Dismiss closed it in Needs you
  db.exec("UPDATE care_suggestion SET at = '2020-01-01T00:00:00.000Z'")
  await grow(async () => ({ suggest: false, title: "", why: "", what: "", instructions: "" }))
  assert.equal(S.getSuggestion(id)!.state, "dismissed")
})

test("Grow off in Settings, or an app's crew member: nothing is suggested", async () => {
  fresh(); world({ grow: false })
  assert.equal(await grow(idea("x")), null)
  fresh(); world({ app: "agent-bbbbbbbbbbbb" })
  assert.equal(await grow(idea("x")), null)
})

// One Care (proposal 6): an app itself gets its ideas from its own Review; an automation's Try it waits for its new steps.
test("an app itself is never Grow's: its own Review covers it", async () => {
  fresh(); const log = world({ kind: "app" })
  assert.equal(await grow(idea("Add a field")), null)
  assert.equal(log.needs.length, 0)
})

test("Try it on an automation whose new steps could not be made: taken back, said, and not marked turned down", async () => {
  fresh(); const log = world({ kind: "automation", settled: { ok: false, why: "a step's field is not real" } })
  const id = (await grow(idea("Leaves newsletters out")))!
  await answerGrow(id, "try")
  assert.equal(log.undos, 1)
  assert.equal(S.getSuggestion(id)!.state, "gone")
  assert.equal(S.changes(5).length, 0)
  assert.match(log.receipts[0], /could not make "Leaves newsletters out" \(a step's field is not real\), so nothing changed/)
})

test("Try it on an automation whose new steps landed: kept as before", async () => {
  fresh(); const log = world({ kind: "automation", settled: { ok: true, test: null } })
  const id = (await grow(idea("Leaves newsletters out")))!
  await answerGrow(id, "try")
  assert.equal(log.undos, 0); assert.equal(S.getSuggestion(id)!.state, "tried")
})

test("P102: no idea still spends the day's look; the same runs are never read twice", async () => {
  fresh(); world()
  let asked = 0
  const none = async () => (asked++, { suggest: false, title: "", why: "", what: "", instructions: "" })
  assert.equal(await grow(none), null)
  assert.equal(asked, 1)
  // the next ticks the same day ask nothing (before: one AI call every 5 minutes, 246 in a day on Testing 16)
  for (let i = 0; i < 5; i++) await grow(none)
  assert.equal(asked, 1)
  // a day later with no new runs: still nothing to read
  S.growLooks.set({ ...S.growLooks.get(), at: new Date(Date.now() - 2 * 864e5).toISOString() })
  assert.equal(await grow(none), null)
  assert.equal(asked, 1)
  // a new run since its last look: Grow reads it once
  S.growLooks.set({ at: new Date(Date.now() - 2 * 864e5).toISOString(), agents: { "agent-aaaaaaaaaaaa": 5 } })
  await grow(none)
  assert.equal(asked, 2)
})

test("P102: a paused agent is never read", async () => {
  fresh(); world({ status: "paused" })
  let asked = 0
  await grow(async () => (asked++, { suggest: false, title: "", why: "", what: "", instructions: "" }))
  assert.equal(asked, 0)
})
