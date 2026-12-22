// agents A1: an AI agent run never starts blind or broken. A Memory read that fails twice ends the run failed before any
// AI call; one that fails once is tried again; a missing connection ends the run blocked (one Needs you card, no AI call, no
// Care wake); a run with everything connected calls the AI as before. AI calls are counted at askAI's gate (no network).
import { test, before, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "agents-preflight-"))
await (await import("@/test-stubs")).offline()
let S: typeof import("./store"), E: typeof import("./engine"), P: typeof import("./harness/preflight")
type Card = { id: string; kind: string; title: string; choices: { id: string; label: string }[]; payload: unknown; open: boolean }
const cards: Card[] = []
const wakes: number[] = []
let aiCalls = 0, reads = 0, failReads = 0, offGate = () => {}

before(async () => {
  const { migrate, db } = await import("@/server/db")
  S = await import("./store"); P = await import("./harness/preflight")
  const R = await import("@/server/runs")
  migrate("agents", S.MIGRATIONS); migrate("runs", R.RUNS_MIGRATIONS); migrate("connections", (await import("@/features/connections/server")).default.migrations!)
  db.prepare("INSERT INTO connections_link (auth_id, slug, service_id, app, script_id, status, connected_at) VALUES ('auth-gm', 'gmail', 'svc-gm', 'Gmail', 'script-gm', 'ok', ?)").run(new Date().toISOString())
  const D = await import("./deps")
  D.depsForTest({
    activity: { receipt: () => {} },
    tasks: { actionTools: () => [] } as never,
    memory: { setInstructions: async () => {}, instructions: async () => "", afterRun: async () => {}, removeOwner: async () => {}, ownerTools: () => [],
      context: async () => { reads++; if (reads <= failReads) throw new Error("memory is down"); return "Do the job." } } as never,
    needs: {
      openNeed: (n: Omit<Card, "id" | "open">) => { const id = `need-${cards.length + 1}`; cards.push({ ...n, id, open: true }); return id },
      openNeedsOf: () => cards.filter(c => c.open).map(c => ({ id: c.id, kind: c.kind, payload: c.payload })),
      closeNeed: (id: string) => { const c = cards.find(x => x.id === id && x.open); if (!c) return false; c.open = false; return true },
    } as never,
  })
  D.careWakeForTest({ runFailed: (_a: string, run: number) => { wakes.push(run); return true } })
  E = await import("./engine")
  await import("../server") // registers the AI agent kind
  // every AI call passes this gate first; it refuses, so nothing leaves the machine and the run ends as a failed AI call
  const ai = await import("@/server/ai")
  offGate = ai.onGate(c => { if (c.ai) aiCalls++; return c.ai ? "test: no AI" : null })
})
after(() => offGate())

const make = (name: string, apps: string[] = []) => { const a = S.createAgent({ kind: "agent", name, face: "writer", job: "Do the job", apps, wake: { type: "manual" }, config: {}, build: [] }); S.setStatus(a.id, "live"); return S.getAgent(a.id)! }
const reset = () => { aiCalls = 0; reads = 0; failReads = 0; wakes.length = 0 }
const tick = () => new Promise<void>(r => setTimeout(r, 30))

test("checkApps: names every app at fault, the same words each time", () => {
  const name = (s: string) => s[0].toUpperCase() + s.slice(1)
  assert.deepEqual(P.checkApps(["gmail"], () => "works", name), { ok: true })
  const a = P.checkApps(["gmail", "slack"], s => s === "gmail" ? "missing" : "limited", name)
  assert.ok(!a.ok && a.text.includes("Gmail is not connected") && a.text.includes("Slack is connected for other agents only"))
  assert.equal(JSON.stringify(a), JSON.stringify(P.checkApps(["gmail", "slack"], s => s === "gmail" ? "missing" : "limited", name)))
  assert.deepEqual(P.checkApps(["gmail"], () => { throw new Error("x") }, name), { ok: true }, "a throw in our check never stops work")
})

test("a Memory read that throws twice ends the run failed, with no AI call", async () => {
  reset(); failReads = 99
  const a = make("Read twice")
  const r = await E.runAgent(a, "now")
  assert.equal(r?.status, "failed"); assert.equal(r?.recap, P.UNREAD_RECAP)
  assert.equal(aiCalls, 0); assert.equal(reads, 2, "one retry")
})

test("a Memory read that throws once is tried again and the run goes on to the AI", async () => {
  reset(); failReads = 1
  const a = make("Read once")
  await E.runAgent(a, "now")
  assert.equal(reads, 2); assert.ok(aiCalls >= 1, "the AI was reached")
})

test("a missing connection ends the run blocked: one card, no AI call, 0 credits, Care not woken; again keeps the one card", async () => {
  reset(); cards.length = 0
  const a = make("Needs Slack", ["slack"])
  const r = await E.runAgent(a, "now")
  assert.equal(r?.status, "waits"); assert.equal(aiCalls, 0); assert.equal(reads, 0, "Memory is not even read")
  assert.equal(cards.filter(c => c.kind === "agent_blocked" && c.open).length, 1)
  assert.equal(cards[0].choices[0].label, "Connect Slack")
  await tick(); assert.deepEqual(wakes, [], "a blocked run does not wake Care")
  // the person's Run now again, same missing app: the same card
  const r2 = await E.runAgent(S.getAgent(a.id)!, "now")
  assert.equal(r2?.status, "waits"); assert.equal(aiCalls, 0)
  assert.equal(cards.filter(c => c.kind === "agent_blocked").length, 1, "still one card")
  // a scheduled run waits while the card is open: it records nothing
  const before = S.runsOf(a.id, 20).length
  assert.equal(await E.runAgent(S.getAgent(a.id)!, "schedule"), null)
  assert.equal(S.runsOf(a.id, 20).length, before)
})

test("an app connected for other agents only asks for Give access", async () => {
  reset(); cards.length = 0
  const { db } = await import("@/server/db")
  db.prepare("INSERT INTO connections_link (auth_id, slug, service_id, app, script_id, status, connected_at, access) VALUES ('auth-sl', 'slack', 'svc-sl', 'Slack', 'scr', 'ok', ?, ?)").run(new Date().toISOString(), JSON.stringify(["agent-someone-else"]))
  const a = make("Needs access", ["slack"])
  const r = await E.runAgent(a, "now")
  assert.equal(r?.status, "waits"); assert.equal(aiCalls, 0)
  assert.match(cards[0].choices[0].label, /Give .* access to Slack/)
  db.prepare("DELETE FROM connections_link WHERE slug = 'slack'").run()
})

test("everything connected: the AI is called as before", async () => {
  reset(); cards.length = 0
  const a = make("All good", ["gmail"])
  const rr = await E.runAgent(a, "now")
  assert.ok(aiCalls >= 1); assert.equal(cards.filter(c => c.kind === "agent_blocked").length, 0); assert.equal(reads, 1)
})
