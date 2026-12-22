import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "recap-test-"))
const { db, migrate } = await import("@/server/db")
const activity = await import("./server")
const needs = await import("@/features/needs/server")
const tasks = await import("@/features/tasks/server")
migrate("activity", activity.default.migrations!); migrate("needs", needs.default.migrations!); migrate("tasks", tasks.default.migrations!)
tasks.settingsForTest({ workspaceTz: () => "Asia/Kolkata" })

test("the recap counts this week's rows only: work by who, failures, Care, decisions, what waited and how fast", async () => {
  const now = new Date("2026-11-12T04:30:00Z") // Thu 12 Nov, 10:00 Kolkata; the week began Sun 8 Nov 18:30 UTC
  const put = (at: string, agent: string, what: string, ok = 1) => db.prepare("INSERT INTO activity_event (at, agent, what, ok, by_person) VALUES (?, ?, ?, ?, ?)").run(at, agent, what, ok, agent === "You" ? "you" : null)
  put("2026-11-10T09:00:00Z", "Chief", "Emailed Ravi"); put("2026-11-11T09:00:00Z", "Chief", "Read mail"); put("2026-11-11T10:00:00Z", "Chief", "Broken send", 0)
  put("2026-11-11T11:00:00Z", "Morning mail", "Sorted 12 emails"); put("2026-11-11T12:00:00Z", "Care", "Slack works again.")
  put("2026-11-11T13:00:00Z", "You", 'Answered "Send it?": Approve')
  put("2026-11-05T09:00:00Z", "Chief", "Last week's work") // before Monday: not this week
  const a = needs.openNeed({ feature: "demo", kind: "x", title: "Q1", choices: [{ id: "a", label: "A" }] })
  needs.openNeed({ feature: "demo", kind: "x", title: "Q2", choices: [{ id: "a", label: "A" }] })
  db.prepare("UPDATE needs_item SET created_at = ?, status = 'answered', choice = 'a', answered_at = ? WHERE id = ?").run("2026-11-11T10:00:00Z", "2026-11-11T10:30:00Z", a)
  db.prepare("UPDATE needs_item SET created_at = ? WHERE id != ?").run("2026-11-11T11:00:00Z", a)
  const r = await activity.recap("this", now)
  assert.equal(r.since, "2026-11-08T18:30:00.000Z")
  assert.deepEqual([r.done, r.failed, r.care, r.decisions], [3, 1, 1, 1])
  assert.deepEqual(r.byWho.map(w => [w.name, w.done, w.failed]), [["Chief", 2, 1], ["Morning mail", 1, 0]])
  assert.equal(r.byWho[0].kind, "main AI")
  assert.deepEqual(r.needs, { asked: 2, answered: 1, waiting: 1, avgMinutes: 30 })
  assert.equal(r.credits, null) // no Settings spentSince here
  const last = await activity.recap("last", now)
  assert.deepEqual([last.done, last.byWho.map(w => w.name)], [1, ["Chief"]])
})

test("a person's answer is a decision under their name: each viewer sees their own as You, the recap never counts it as work", async () => {
  const { inWorkspace, legacy } = await import("@/server/workspace")
  const asha = { id: "p-asha", name: "Asha", email: "asha@example.com", role: "Owner" as const }
  const ravi = { id: "p-ravi", name: "Ravi", email: "ravi@example.com", role: "Member" as const }
  inWorkspace(legacy(), asha, () => activity.receipt({ agent: "You", what: 'Answered "Send the deck?": Decline' }))
  activity.receipt({ agent: "Chief", what: "Read mail" })
  const feed = async (who: typeof asha | typeof ravi, q = "") => (await (await inWorkspace(legacy(), who, () => activity.default.api.request(`/${q}`))).json()) as { agents: string[]; events: { agent: string; person: boolean; what: string }[] }
  const mine = (await feed(asha)).events.find(e => e.what.includes("Send the deck"))!
  assert.deepEqual([mine.agent, mine.person], ["You", true])
  const theirs = (await feed(ravi)).events.find(e => e.what.includes("Send the deck"))!
  assert.deepEqual([theirs.agent, theirs.person], ["Asha", true])
  assert.ok((await feed(ravi)).agents.includes("Asha"))
  assert.ok((await feed(asha, "?agent=You")).events.some(e => e.what.includes("Send the deck")))
  assert.ok(!(await feed(ravi, "?agent=You")).events.some(e => e.what.includes("Send the deck")))
  const r = await activity.recap("this")
  assert.ok(!r.byWho.some(w => w.name === "Asha"), "a decision is not work")
  assert.ok(r.decisions >= 1)
})

test("live checks: their rows are seen only by the check; the Owner hides older ones once, after seeing the count", async () => {
  const { inWorkspace, legacy } = await import("@/server/workspace")
  const owner = { id: "p-own", name: "Asha", email: "asha@example.com", role: "Owner" as const }
  const member = { id: "p-mem", name: "Ravi", email: "ravi@example.com", role: "Member" as const }
  const smoke = { id: "smoke", name: "End-to-end check", email: "smoke@50agents.test", role: "Owner" as const }
  type P = { id: string; name: string; email: string; role: "Owner" | "Admin" | "Member" }
  const as = async <T,>(who: P, path: string, method = "GET") => {
    const res = await inWorkspace(legacy(), who, () => activity.default.api.request(path, { method }))
    return { status: res.status, body: (await res.json()) as T }
  }
  inWorkspace(legacy(), smoke, () => activity.receipt({ agent: "You", what: 'Answered "check-a": Decline' }))
  activity.receipt({ agent: "Smoke mail 4242", what: "check-b" })
  activity.receipt({ agent: "Chief", what: "check-c", chat: "chief-smoke1700000000abcd" })
  activity.receipt({ agent: "Chief", what: "real-work", chat: "chief-Xy12abcd34" })
  db.prepare("INSERT INTO activity_event (at, agent, what, by_person) VALUES (?, 'Smoke care 7', 'check-old', NULL)").run(new Date().toISOString())
  type Feed = { agents: string[]; events: { what: string }[] }
  const whats = (f: Feed) => f.events.map(e => e.what).join("|")
  const asha = (await as<Feed>(owner, "/")).body
  assert.match(whats(asha), /real-work/)
  assert.ok(!/check-a|check-b|check-c/.test(whats(asha)) && !asha.agents.some(a => a === "Smoke mail 4242" || a === "End-to-end check"), "new check rows are hidden")
  assert.match(whats(asha), /check-old/, "an old row shows until the cleanup")
  assert.match(whats((await as<Feed>(smoke, "/")).body), /check-b.*check-a|check-a.*check-b/, "the check still sees its own")
  assert.equal((await as<{ count: number }>(member, "/cleanup")).body.count, 0)
  assert.equal((await as<{ count: number }>(owner, "/cleanup")).body.count, 1)
  assert.equal((await as(member, "/cleanup", "POST")).status, 403)
  assert.equal((await as<{ hidden: number }>(owner, "/cleanup", "POST")).body.hidden, 1)
  assert.doesNotMatch(whats((await as<Feed>(owner, "/")).body), /check-old/)
  assert.equal((await as<{ count: number }>(owner, "/cleanup")).body.count, 0)
})
