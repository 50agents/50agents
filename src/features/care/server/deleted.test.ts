// A deleted agent (an app's crew goes with its app): Care's open items about it close themselves and its issue ends,
// on the next watch and on an answer. Stand-ins for Agents and Needs you, on a throwaway database.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "care-deleted-"))
const { migrate } = await import("@/server/db")
const S = await import("./store")
const { depsForTest } = await import("./deps")
const { watch, answer } = await import("./watch")
migrate("care", S.MIGRATIONS)

function world(agents: string[]) {
  const closed: { id: string; note?: string }[] = [], open = new Map<string, unknown>()
  depsForTest({
    agents: { allAgents: () => agents.map(id => ({ id, kind: "agent", name: id, face: "writer", job: "", status: "live" as const, apps: [] })) },
    needs: {
      openNeed: () => "need-x",
      closeNeed: (id, note) => { closed.push({ id, note }); return open.delete(id) },
      openNeedsOf: () => [...open].map(([id, payload]) => ({ id, kind: "failing", payload })),
    },
  })
  return { closed, open }
}
function asking(agent: string, need: string) {
  const i = S.raise({ key: `failing:${agent}`, kind: "failing", agent, title: `${agent} keeps failing` })
  S.setIssue(i.id, { state: "asks", needId: need })
  return i
}

test("a watch closes the items of a deleted agent and ends its issue; a live agent's stay", async () => {
  const { closed, open } = world(["agent-live00000000"])
  const gone = asking("agent-gone00000000", "need-gone"), kept = asking("agent-live00000000", "need-live")
  open.set("need-gone", { issue: gone.id }); open.set("need-live", { issue: kept.id })
  await watch()
  assert.deepEqual(closed.filter(c => c.id === "need-gone").map(c => c.note), ["Its agent was deleted"])
  assert.ok(!closed.some(c => c.id === "need-live"))
  assert.equal(S.getIssue(gone.id)!.state, "gone")
  assert.equal(S.getIssue(kept.id)!.state, "asks")
})

test("an item whose issue lost track of it still closes when its agent is gone", async () => {
  const { closed, open } = world([])
  const i = asking("agent-orphan000000", "need-a")
  S.setIssue(i.id, { needId: "need-b" }) // the issue now points elsewhere
  open.set("need-a", { issue: i.id })
  await watch()
  assert.ok(closed.some(c => c.id === "need-a"))
})

test("an answer about a deleted agent does nothing but close", async () => {
  const { closed } = world([])
  const i = asking("agent-late00000000", "need-late")
  await answer(i.id, "pause")
  assert.equal(S.getIssue(i.id)!.state, "gone")
  assert.ok(closed.some(c => c.id === "need-late"))
})
