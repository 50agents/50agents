// A build stuck for over 5 minutes asks once with a link to the agent and closes itself when the build moves on; Care's
// line never says "Every agent live and running" with none running. Stand-ins, throwaway database.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "care-stuck-"))
const { migrate } = await import("@/server/db")
const S = await import("./store")
const { depsForTest } = await import("./deps")
const { watch } = await import("./watch")
const { overview } = await import("./overview")
migrate("care", S.MIGRATIONS)

type A = { id: string; kind: string; name: string; face: string; job: string; status: "building" | "live" | "paused" | "broken"; apps: string[]; updatedAt?: string; build?: { state: string; app?: string }[] }
function world(agents: A[]) {
  const log = { needs: [] as { title: string; link?: unknown }[], closed: [] as string[] }
  depsForTest({
    agents: { allAgents: () => agents, getAgent: id => agents.find(a => a.id === id), runsOfAgent: () => [] },
    connections: { connected: async () => [], accessFor: () => "works", grantAccess: () => false },
    needs: { openNeed: n => (log.needs.push({ title: n.title, link: n.link }), `need-${log.needs.length}`), closeNeed: id => (log.closed.push(id), true), openNeedsOf: () => [] },
  })
  return log
}
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString()
const agent = (status: A["status"], updatedAt = ago(1)): A => ({ id: "agent-stuck0000000", kind: "agent", name: "Lead finder", face: "writer", job: "", status, apps: [], updatedAt })

test("a build stuck for over 5 minutes asks once, with a link to the agent", async () => {
  const a = { ...agent("building", ago(10)), build: [{ state: "done" }, { state: "doing" }] }, log = world([a])
  await watch(); await watch()
  assert.equal(log.needs.length, 1)
  assert.equal(log.needs[0].title, "Lead finder's build stopped. Try again?")
  assert.deepEqual(log.needs[0].link, { label: "Open Lead finder", path: "/agents/agent-stuck0000000" })
  a.status = "live"
  await watch()
  assert.deepEqual(log.closed, ["need-1"])
  assert.ok(!S.openIssue("stuck:agent-stuck0000000"))
})

test("a build waiting on the person to connect an app is the build card's, not a stopped build", async () => {
  const log = world([{ ...agent("building", ago(30)), id: "agent-needs0000000", build: [{ state: "done" }, { state: "needs", app: "gmail" }] }])
  await watch()
  assert.equal(log.needs.length, 0)
})

test("a build that moved in the last 5 minutes asks nothing", async () => {
  const log = world([{ ...agent("building", ago(2)), id: "agent-fresh0000000" }])
  await watch()
  assert.equal(log.needs.length, 0)
})

test("a failed build step asks at once, and Try again goes on with the build", async () => {
  const a = { ...agent("building", ago(1)), id: "agent-failed000000", build: [{ state: "done" }, { state: "failed" }] }
  const log = world([a])
  let again = 0
  const { depsForTest: set } = await import("./deps")
  const { deps } = await import("./deps"), d = await deps()
  set({ ...d, agents: { ...d.agents!, buildAgain: () => (again++, true) } })
  await watch()
  assert.equal(log.needs.length, 1)
  const { answer } = await import("./watch")
  await answer(S.openIssue("stuck:agent-failed000000")!.id, "retry")
  assert.equal(again, 1)
})

test("the line is quiet when nothing runs", async () => {
  world([])
  assert.equal((await overview()).line, "No agents yet")
  world([{ ...agent("paused"), id: "agent-pause0000000" }])
  assert.equal((await overview()).line, "Every agent paused by you")
  world([{ ...agent("building"), id: "agent-build0000000" }])
  assert.equal((await overview()).line, "No agents running yet")
  world([{ ...agent("live"), id: "agent-live00000000" }])
  assert.equal((await overview()).line, "Every agent live and running")
})
