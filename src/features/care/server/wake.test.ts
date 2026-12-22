// Faster fixes (audit proposal 8): a failed run reported by Agents starts one Watch pass within seconds, failures close
// together share it, and a pass already running is followed by a fresh one. Stand-ins, throwaway database.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "care-wake-"))
const { migrate } = await import("@/server/db")
const S = await import("./store")
const { depsForTest } = await import("./deps")
const { runFailed, wakeAfterForTest } = await import("./wake")
const { watch } = await import("./watch")
migrate("care", S.MIGRATIONS)
wakeAfterForTest(20)

const now = () => new Date().toISOString()
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))
const agent = { id: "agent-wake00000000", kind: "agent", name: "Weekly report", face: "writer", job: "Post the totals", status: "live" as const, apps: ["google-sheets"], app: null }
function world() {
  const log = { passes: 0, needs: [] as string[], runs: [] as unknown[] }
  depsForTest({
    agents: { allAgents: () => [agent], getAgent: () => agent, runsOfAgent: () => log.runs as never, runsSince: () => log.runs as never },
    connections: { connected: async () => (log.passes++, [{ slug: "google-sheets", name: "Google Sheets", label: "me", status: "works" }]) as never, accessFor: () => "works", grantAccess: () => false },
    needs: { openNeed: n => (log.needs.push(n.title), `need-${log.needs.length}`), closeNeed: () => true, openNeedsOf: () => [] },
    activity: { receipt: () => {} },
  })
  return log
}

test("a failed run is looked at within seconds; failures close together share one pass", async () => {
  const log = world()
  log.runs.push({ id: 7, agent: agent.id, status: "failed", why: "schedule", reason: "Google Sheets said: 403 The caller does not have permission.", recap: "Could not read the sheet.", startedAt: now(), endedAt: now() })
  assert.equal(runFailed(agent.id, 7), true)
  assert.equal(runFailed(agent.id, 8), false) // already coming
  await wait(80)
  assert.equal(log.passes, 1)
  assert.deepEqual(log.needs, ["Weekly report did not work. Try again?"])
})

test("a pass already running is followed by a fresh one, so the new failure is not left to the next tick", async () => {
  const log = world()
  const running = watch()
  runFailed(agent.id, 9)
  await running
  await wait(80)
  assert.equal(log.passes, 2)
})
