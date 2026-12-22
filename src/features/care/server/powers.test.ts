// D225, D226: Care fixes what breaks (AI agents, automations, apps through one path, tested, with Undo), never acts on an
// empty result, and fixes on the person's ask from any chat (an AI agent through its "fix it?" card). Stand-ins for the
// other features and for the fix's AI call; a throwaway database.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "care-powers-"))
const { migrate, db } = await import("@/server/db")
const S = await import("./store")
const { depsForTest } = await import("./deps")
const { watch, mend, decideForTest } = await import("./watch")
const { fixOnRequest, offerFix, answerFix, lookAt } = await import("./fix")
migrate("care", S.MIGRATIONS)

type A = { id: string; kind: string; name: string; face: string; job: string; status: "live"; apps: string[]; app?: string | null }
const now = () => new Date().toISOString()
const settle = () => new Promise(r => setTimeout(r, 30))

function world(o: { agents: A[]; runs: Record<string, { id: number; agent: string; status: "done" | "failed" | "waits" | "running"; why: string; recap: string | null; reason?: string; startedAt: string; endedAt: string | null }[]>; testOk?: boolean; calls?: Record<string, unknown[]>; settled?: string | null }) {
  const log = { changes: [] as { id: string; patch: unknown; by: string; what: string }[], appChanges: [] as { id: string; request: string; by: string }[], reruns: [] as string[], duties: [] as string[],
    undone: [] as string[], needs: [] as { title: string; payload: unknown; by?: { name: string } }[], said: [] as { id: string; text: string }[], appSaid: [] as string[], receipts: [] as string[] }
  let n = 1
  const ran = (id: string) => ({ id: 100 + n++, agent: id, status: (o.testOk === false ? "failed" : "done") as "done" | "failed", why: "now", recap: o.testOk === false ? "Still failed" : "Worked", startedAt: now(), endedAt: now() })
  depsForTest({
    agents: {
      allAgents: () => o.agents, getAgent: id => o.agents.find(a => a.id === id), runsOfAgent: id => o.runs[id] ?? [], runsSince: () => Object.values(o.runs).flat(),
      versionsOfAgent: () => [], instructionsOf: async () => "Check my unread emails and reply to each.",
      changeAgent: async (id, patch, what) => (log.changes.push({ id, patch, by: "care", what }), 2),
      changeAgentAs: async (id, patch, by, what) => (log.changes.push({ id, patch, by, what }), 2),
      undoAgent: async (id) => (log.undone.push(id), 3),
      runAgain: async id => (log.reruns.push(id), ran(id)),
      sayInChat: (id, text) => (log.said.push({ id, text }), true),
      changeSettled: async () => o.settled ?? null,
    },
    apps: {
      appText: () => "App Leads: lists Leads (Name, Email); screens Board.\nCrew and duties:\n- Closer:\n  - duty \"Follow up\" (each new lead): Email them.",
      changeAppAs: async (id, request, by) => (log.appChanges.push({ id, request, by }), { version: 5, did: ["changed Follow up"], what: "Follow up fixed" }),
      retryDuty: async (member) => (log.duties.push(member), ran(member)),
      sayInAppChat: (_id, text) => (log.appSaid.push(text), true),
    },
    tasks: { toolCallsOf: (owner) => (o.calls?.[owner] ?? []) as never },
    needs: { openNeed: x => (log.needs.push({ title: x.title, payload: x.payload, by: x.by as { name: string } }), `need-${log.needs.length}`), closeNeed: () => true, openNeedsOf: () => [] },
    connections: { connected: async () => [], accessFor: () => "works", grantAccess: () => false },
    activity: { receipt: r => void log.receipts.push(r.what) },
  })
  return log
}
const fixable = (what = "Now searches is:unread in:inbox") => async (_s: unknown, app: boolean) => ({ fixable: true, cause: "It searched Gmail in plain words, which Gmail does not read.", what, instructions: app ? "" : "Search Gmail with is:unread in:inbox.", app_change: app ? "In Follow up, use the lead's Email field." : "" })

test("an empty or nothing-found result is never Care's: no issue, no mend, nothing asked", async () => {
  db.exec("DELETE FROM care_issue; DELETE FROM kv WHERE k = 'care:seen'")
  const agent: A = { id: "agent-empty000000a", kind: "agent", name: "Unread replies", face: "writer", job: "Reply to unread mail", status: "live", apps: ["gmail"] }
  const log = world({ agents: [agent], runs: { [agent.id]: [
    { id: 1, agent: agent.id, status: "done", why: "schedule", recap: "There were no unread emails in your inbox.", startedAt: now(), endedAt: now() },
    { id: 2, agent: agent.id, status: "failed", why: "schedule", recap: "Done: no, there were no unread emails to reply to.", startedAt: now(), endedAt: now() },
  ] } })
  await watch(); await settle()
  assert.equal(S.openIssues().length, 0)
  assert.equal(log.changes.length + log.needs.length + log.reruns.length, 0)
})

test("a broken automation: Mend changes it as a version by Care, tests it with a run and keeps it", async () => {
  db.exec("DELETE FROM care_issue; DELETE FROM care_change; DELETE FROM kv WHERE k = 'care:seen'")
  // a scheduled automation: an event-started one is never run again by Care while its kept event may be a sample (notried.test.ts)
  const flow: A = { id: "agent-flow00000000", kind: "automation", name: "New lead to sheet", face: "sorter", job: "Add each new lead to the sheet", status: "live", apps: ["gmail", "sheets"] }
  const log = world({ agents: [flow], runs: { [flow.id]: [{ id: 3, agent: flow.id, status: "failed", why: "schedule", recap: "The Add row step failed: column Email not found", startedAt: now(), endedAt: now() }] } })
  decideForTest(fixable("Now writes to the Email address column"))
  const i = S.raise({ key: `failing:${flow.id}`, kind: "failing", agent: flow.id, title: "It failed", runId: 3 }); S.claim(i.id)
  await mend(i.id)
  decideForTest(undefined)
  assert.equal(log.changes.length, 1)
  assert.equal(log.changes[0].id, flow.id)
  assert.match(log.changes[0].what, /^Care: /)
  assert.deepEqual(log.reruns, [flow.id])
  assert.equal(S.getIssue(i.id)!.state, "fixed")
  assert.equal(S.changesOf(i.id)[0].kind, "version") // Changes shows it with Undo
  assert.ok(log.receipts.some(r => /Tested, and it worked/.test(r)))
})

test("a broken app (a crew duty that errors): Care fixes the app's shape, reruns the duty, and Undo is the app's version", async () => {
  db.exec("DELETE FROM care_issue; DELETE FROM care_change")
  const app: A = { id: "agent-app000000000", kind: "app", name: "Leads", face: "closer", job: "Leads", status: "live", apps: [] }
  const member: A = { id: "agent-closer000000", kind: "agent", name: "Closer", face: "closer", job: "Follows up", status: "live", apps: ["gmail"], app: app.id }
  const log = world({ agents: [app, member], runs: { [member.id]: [{ id: 4, agent: member.id, status: "failed", why: "Follow up: a lead was added", recap: "Send_Email failed: missing field to", startedAt: now(), endedAt: now() }] } })
  decideForTest(fixable())
  const i = S.raise({ key: `failing:${member.id}`, kind: "failing", agent: member.id, title: "It failed", runId: 4 }); S.claim(i.id)
  await mend(i.id)
  decideForTest(undefined)
  assert.deepEqual(log.appChanges.map(c => [c.id, c.by]), [[app.id, "care"]])
  assert.equal(log.changes.length, 0) // the member's own instructions are not where a duty lives
  assert.deepEqual(log.duties, [member.id])
  const ch = S.changesOf(i.id)[0]
  assert.equal(ch.agent, app.id)
  assert.equal(ch.version, 5)
  assert.equal(S.getIssue(i.id)!.state, "fixed")
})

test("a fix whose test fails is taken back by Care", async () => {
  db.exec("DELETE FROM care_issue; DELETE FROM care_change")
  const agent: A = { id: "agent-bad00000000a", kind: "agent", name: "Sorter", face: "writer", job: "Sort", status: "live", apps: [] }
  const log = world({ agents: [agent], runs: { [agent.id]: [{ id: 5, agent: agent.id, status: "failed", why: "schedule", recap: "It could not tell which label to use", startedAt: now(), endedAt: now() }] }, testOk: false })
  const out = await fixOnRequest(agent.id, "it keeps failing", { by: "chief", decide: fixable() })
  assert.equal(out.changed, false)
  assert.deepEqual(log.undone, [agent.id])
  assert.equal(S.changesOf(out.issue!)[0].ok, false)
})

test("C7: an automation whose new steps could not be made is taken back, never tested on its old steps", async () => {
  db.exec("DELETE FROM care_issue; DELETE FROM care_change")
  const agent: A = { id: "agent-c7a000000000", kind: "automation", name: "Daily errors", face: "booker", job: "Report errors", status: "live", apps: ["gmail"] }
  const log = world({ agents: [agent], runs: { [agent.id]: [{ id: 7, agent: agent.id, status: "failed", why: "schedule", recap: "Gmail: Please select at least one search field", startedAt: now(), endedAt: now() }] }, settled: "Working out the new steps took too long" })
  const out = await fixOnRequest(agent.id, "it fails every morning", { by: "care", decide: fixable() })
  assert.equal(out.changed, false)
  assert.deepEqual(log.reruns, [], "no test run on the old steps")
  assert.deepEqual(log.undone, [agent.id])
  assert.doesNotMatch(out.say, /it worked/)
})

test("P36 asked in Captain's chat: the runs' app calls are read, the cause found, the fix made by Captain and tested", async () => {
  db.exec("DELETE FROM care_issue; DELETE FROM care_change")
  const agent: A = { id: "agent-p36000000000", kind: "agent", name: "Unread replies", face: "writer", job: "Reply to unread mail", status: "live", apps: ["gmail"] }
  const log = world({ agents: [agent], runs: { [agent.id]: [{ id: 6, agent: agent.id, status: "done", why: "schedule", recap: "There were no unread emails.", startedAt: "2026-11-17T09:00:00Z", endedAt: "2026-11-17T09:01:00Z" }] },
    calls: { [agent.id]: [{ at: "2026-11-17T09:00:10Z", app: "Gmail", action: "Search_Email_Messages", input: '{"search_mode":"ai","ai_query":"my unread emails"}', status: "done", result: "No emails found" }] } })
  const look = await lookAt(agent.id)
  assert.match(look!, /ai_query.*my unread emails.*No emails found/s)
  let seen = ""
  const out = await fixOnRequest(agent.id, "why didn't it find my unread emails?", { by: "chief", decide: async (s, app, l, p) => { seen = l; return fixable()(s, app) } })
  assert.match(seen, /Search_Email_Messages/)
  assert.equal(out.changed, true)
  assert.equal(log.changes[0].by, "chief")
  assert.match(log.changes[0].what, /^Captain: /)
  assert.match(out.say, /plain words/)
  assert.equal(out.link, `/agents/${agent.id}`)
})

test("an AI agent never fixes itself: its card, then Approve hands it to Care, which reports in its chat", async () => {
  db.exec("DELETE FROM care_issue; DELETE FROM care_change")
  const agent: A = { id: "agent-card00000000", kind: "agent", name: "Unread replies", face: "writer", job: "Reply to unread mail", status: "live", apps: ["gmail"] }
  const log = world({ agents: [agent], runs: { [agent.id]: [] } })
  const need = await offerFix(agent.id, "you're not finding my unread emails")
  assert.equal(need, "need-1")
  assert.equal(log.needs[0].title, "Something's wrong with me: fix it?")
  assert.equal(log.needs[0].by?.name, "Unread replies")
  assert.deepEqual(log.needs[0].payload, { fix: { agent: agent.id, problem: "you're not finding my unread emails" } })
  await answerFix({ agent: agent.id, problem: "x" }, "no")
  assert.equal(log.said.length, 0) // Not now: nothing
  decideForTest(fixable())
  await answerFix({ agent: agent.id, problem: "you're not finding my unread emails" }, "approve")
  await settle()
  decideForTest(undefined)
  assert.match(log.said[0].text, /looking into it/)
  assert.match(log.said[1].text, /^Care: .*I changed it: Now searches is:unread in:inbox/)
  assert.deepEqual(log.reruns, [agent.id]) // tested with one run
})

test("a run cut off by our own restart is run again once and never changed (manager, 20 Nov)", async () => {
  db.exec("DELETE FROM care_issue; DELETE FROM care_change; DELETE FROM kv WHERE k = 'care:seen'")
  const flow: A = { id: "agent-restart00000", kind: "automation", name: "Morning mail summary", face: "sorter", job: "Summarise yesterday's unread mail on Slack", status: "live", apps: ["gmail", "slack"] }
  const cut = { agent: flow.id, status: "failed" as const, why: "now", recap: "Stopped before it finished: the app restarted. It runs again at its next time.", startedAt: now(), endedAt: now() }
  // its rerun is cut off too (two deploys in a row): still nothing is changed
  const log = world({ agents: [flow], runs: { [flow.id]: [{ id: 21, ...cut }, { id: 20, ...cut }] }, testOk: false })
  decideForTest(fixable("Summarise in one pass"))
  const i = S.raise({ key: `failing:${flow.id}`, kind: "failing", agent: flow.id, title: "It failed", runId: 21 }); S.claim(i.id)
  await mend(i.id)
  decideForTest(undefined)
  assert.deepEqual(log.reruns, [flow.id], "run again once")
  assert.equal(log.changes.length, 0, "never a change for our own restart")
  assert.equal(S.getIssue(i.id)!.state, "fixed")
  assert.ok(log.receipts.some(r => /restarted, not by how it works/.test(r)))
})
