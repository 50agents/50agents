// P5: a "fixing" issue never stays "fixing" with no mend behind it. A restart or a stall past the time limit is picked up
// once, then handed to the person; a throw or a missing agent ends where the person sees it; Stop asks. Stand-ins.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "care-recover-"))
const { migrate, db } = await import("@/server/db")
const S = await import("./store")
const { depsForTest } = await import("./deps")
const { mend, recover, stopFixing } = await import("./watch")
migrate("care", S.MIGRATIONS)

const AGENT = "agent-recover00000"
const failedRun = { id: 1, agent: AGENT, status: "failed" as const, why: "schedule", recap: "The app restarted.", startedAt: new Date().toISOString(), endedAt: new Date().toISOString() }
function world(o: { agent?: boolean; runAgain?: () => Promise<never> } = {}) {
  const log = { needs: [] as string[] }
  const agent = { id: AGENT, kind: "agent", name: "Invoice reminders", face: "writer", job: "", status: "live" as const, apps: [] }
  const d = {
    settings: { careRules: () => ({ fix: false }) },
    agents: {
      allAgents: () => (o.agent === false ? [] : [agent]), getAgent: () => (o.agent === false ? undefined : agent), runsOfAgent: () => [failedRun], versionsOfAgent: () => [],
      runAgain: o.runAgain ?? (async () => ({ ...failedRun, id: 2 })),
    },
    needs: { openNeed: (n: { title: string }) => (log.needs.push(n.title), `need-${log.needs.length}`) },
  }
  depsForTest(d as never)
  return log
}
function fixing(owner: string | null, leaseMinutes = 10) {
  const i = S.raise({ key: `failing:${AGENT}:${Math.random()}`, kind: "failing", agent: AGENT, title: "It failed", runId: 1 })
  db.prepare("UPDATE care_issue SET state = 'fixing', owner = ?, lease_until = ? WHERE id = ?").run(owner, new Date(Date.now() + leaseMinutes * 60_000).toISOString(), i.id)
  return i.id
}
const kinds = (id: number) => S.stepsOf(id).map(s => s.kind)

test("after a restart: picked up again once, then handed to the person with the reason", async () => {
  const log = world()
  const id = fixing("boot-before-restart")
  await recover(await (await import("./deps")).deps())
  assert.equal(S.getIssue(id)!.state, "open")
  assert.match(S.stepsOf(id).at(-1)!.text, /restarted while I was fixing it, so I picked it up again/)
  db.prepare("UPDATE care_issue SET state = 'fixing', owner = 'boot-another', lease_until = ? WHERE id = ?").run(new Date(Date.now() + 6e5).toISOString(), id)
  await recover(await (await import("./deps")).deps())
  assert.equal(S.getIssue(id)!.state, "asks")
  assert.equal(log.needs.length, 1)
  assert.match(S.getIssue(id)!.detail!, /cut off twice/)
})

test("past the time limit in this process with no mend running: picked up again", async () => {
  world()
  const id = fixing(S.BOOT, -1)
  await recover(await (await import("./deps")).deps())
  assert.equal(S.getIssue(id)!.state, "open")
  assert.match(S.stepsOf(id).at(-1)!.text, /longer than 15 minutes/)
})

test("a throw inside mend ends in a question with the error, never in fixing", async () => {
  const log = world({ runAgain: async () => { throw new Error("viaSocket answered 504") } })
  const id = fixing(S.BOOT)
  db.prepare("UPDATE care_issue SET tries = 0 WHERE id = ?").run(id)
  db.prepare("UPDATE care_issue SET detail = 'x' WHERE id = ?").run(id)
  // rerun on (default) and a passing cause: the rerun throws
  depsForTest({ ...(await (await import("./deps")).deps()), settings: { careRules: () => ({}) } })
  await mend(id)
  assert.equal(S.getIssue(id)!.state, "asks")
  assert.ok(kinds(id).includes("error"))
  assert.match(S.getIssue(id)!.detail!, /504/)
  assert.equal(log.needs.length, 1)
})

test("an agent that is gone ends the issue with a step, not fixing", async () => {
  world({ agent: false })
  const id = fixing(S.BOOT)
  await mend(id)
  assert.equal(S.getIssue(id)!.state, "gone")
  assert.equal(kinds(id).at(-1), "done")
})

test("Ask me instead on an issue with no mend running asks at once", async () => {
  const log = world()
  const id = fixing("boot-gone")
  assert.equal(await stopFixing(id), true)
  assert.equal(S.getIssue(id)!.state, "asks")
  assert.ok(kinds(id).includes("stop"))
  assert.equal(log.needs.length, 1)
})

test("the panel's next line says when a change was undone; plain when done", async () => {
  const { nextOf } = await import("./overview")
  const i = { ...S.raise({ key: `failing:${AGENT}:next`, kind: "failing", agent: AGENT, title: "x" }), state: "fixed" as const }
  assert.equal(nextOf(i, [], true), "Nothing. You undid my change, so it works as before.")
  assert.equal(nextOf(i, []), "Nothing. It is done.")
})
