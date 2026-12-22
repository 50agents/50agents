// The D414 round's fixes (10 Dec, date-cap-1210): C04 could not say "next Monday" and went 16 turns and 308 credits (P201),
// a build past 150 credits gets one last turn, the bench ticked the first three options of any checklist (P202), and C02's
// card asked for a word the person had already given.
import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { check, compile, pathsOf, type Ids, type Known, type Plan } from "./plan"
import { askNowWords, endsAfterLastTurn, lastCall, STUCK_CREDITS, writeLetThrough } from "./progress"
import { givenText, type SetupField } from "./setup"
import { CASES, namedIn, preferFor } from "../bench"

const ids: Ids = { action: (app, key) => ({ actionId: `row-${app}-${key}`, authId: "auth-1" }), aiActionId: "row-ai", builtin: () => ({ actionId: "row-pause", fields: [] }), tz: "Asia/Kolkata" }
async function run(p: Plan, body: unknown) {
  const res: Record<string, unknown> = {}
  const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor
  for (const s of compile(p, ids)) {
    const names = s.service_action_functions.map(f => f.name)
    const fn = new AsyncFunction("context", ...names, s.code)
    try { res[s.stepname] = await fn({ req: { body }, res }, ...names.map(() => () => ({ id: "x" }))) } catch (e) { res[s.stepname] = { error: String((e as Error).message) } }
  }
  return res as Record<string, Record<string, unknown>>
}
const event = { deal: "Acme", closed: "2026-12-10T05:00:00Z" }
const known: Known = {
  actions: { gmail: { Send_Email: { fields: ["to", "subject", "messageBody"], required: ["to", "subject", "messageBody"] } } },
  events: { "hubspot:Deal_Stage": pathsOf(event) },
}
const plan = (values: Record<string, unknown>): Plan => ({
  starts: [{ type: "event", app: "hubspot", event: "Deal_Stage", inputs: {}, say: "A deal moves to Closed Won" }], title: { text: "{event.deal}" },
  steps: [
    { name: "kickoff", type: "set", say: "Work out the kickoff day", values: values as never },
    { name: "mail", type: "action", say: "Email you the day", app: "gmail", action: "Send_Email", fields: { to: { fixed: "me@x.com" }, subject: { fixed: "Kickoff" }, messageBody: { from: "kickoff.day" } } },
  ],
})

describe("next weekday (P201)", () => {
  it("checks next, add_days and ymd, and names the fix for a day in words", () => {
    assert.deepEqual(check(plan({ day: { date: "now", next: "monday", format: "ymd" } }), known), [])
    assert.deepEqual(check(plan({ day: { date: "event.closed", next: "Friday", add_days: 2, format: "date" } }), known), [])
    const words = check(plan({ day: { date: "next monday", format: "ymd" } }), known).join("\n")
    assert.match(words, /is words\. For "next Monday" write \{"date":"now","next":"monday","format":"ymd"\}/)
    assert.doesNotMatch(words, /reads step/)
    assert.match(check(plan({ day: { date: "now", next: "someday", format: "ymd" } }), known).join("\n"), /next is a day of the week/)
    assert.match(check(plan({ day: { date: "now", add_days: 1.5, format: "ymd" } }), known).join("\n"), /add_days is a whole number/)
    assert.match(check(plan({ day: { date: "now", format: "week" } }), known).join("\n"), /date format must be date, time, datetime, day, iso, ymd/)
  })

  it("works out the next Monday in the workspace's zone, then add_days, as ymd or a date", async () => {
    const values = { day: { date: "event.closed", next: "monday", format: "ymd" }, tue: { date: "event.closed", next: "monday", add_days: 1, format: "ymd" }, said: { date: "event.closed", next: "monday", format: "date" }, plain: { date: "event.closed", format: "ymd" } }
    // Thursday 10 Dec, 10:30 in Kolkata
    let r = await run(plan(values), event)
    assert.equal(r.kickoff.day, "2026-12-14")
    assert.equal(r.kickoff.tue, "2026-12-15")
    assert.equal(r.kickoff.said, "14 Dec 2026")
    assert.equal(r.kickoff.plain, "2026-12-10")
    // on a Monday, the next Monday is a week on
    r = await run(plan(values), { ...event, closed: "2026-12-14T05:00:00Z" })
    assert.equal(r.kickoff.day, "2026-12-21")
    // Sunday 20:00 UTC is already Monday 01:30 in Kolkata: the workspace's day counts
    r = await run(plan(values), { ...event, closed: "2026-12-13T20:00:00Z" })
    assert.equal(r.kickoff.plain, "2026-12-14")
    assert.equal(r.kickoff.day, "2026-12-21")
  })
})

describe("the last call past 150 credits", () => {
  it("is past STUCK_CREDITS with no plan that passed, and tells the builder to write and test or ask", () => {
    assert.equal(STUCK_CREDITS, 150)
    assert.equal(lastCall({ spentSeen: 149 }), false)
    assert.equal(lastCall({ spentSeen: 150 }), true)
    assert.equal(lastCall({ spentSeen: 308, plan: {}, ok: false }), true)
    assert.equal(lastCall({ spentSeen: 308, plan: {}, ok: true }), false, "a plan that passed is never cut")
    assert.equal(lastCall({}), false, "no spend read yet")
    const w = askNowWords("spend")
    assert.match(w, /150 credits/)
    assert.match(w, /Call write_plan now/)
    assert.match(w, /ask_person/)
  })
  it("lets a write_plan through on the last call in v1 and v2, and ends the build asking if it does not pass", () => {
    assert.equal(writeLetThrough("spend", false, ["write_plan"]), true, "v1 past 150 may still test its plan")
    assert.equal(writeLetThrough("spend", false, ["read_action"]), false, "a lookup on the last call ends it asking")
    assert.equal(writeLetThrough("still", false, ["write_plan"]), false, "v1's own guard is as before")
    assert.equal(writeLetThrough("still", true, ["write_plan"]), true, "v2's guard is as before")
    assert.equal(endsAfterLastTurn("spend", false), true)
    assert.equal(endsAfterLastTurn("blocker", false), false)
  })
})

describe("the bench's checklists (P202)", () => {
  const stages = [{ label: "Appointment Scheduled", value: "appointmentscheduled" }, { label: "Qualified To Buy", value: "qualifiedtobuy" }, { label: "Closed Won", value: "closedwon" }, { label: "Closed Lost", value: "closedlost" }]
  it("namedIn finds the whole labels the words say", () => {
    assert.deepEqual(namedIn("When a HubSpot deal moves to Closed Won, add it", stages).map(o => o.value), ["closedwon"])
    assert.deepEqual(namedIn("support emails", [{ label: "port", value: 1 }, { label: "ab", value: 2 }]), [], "no part words, nothing under 3 letters")
  })
  it("picks the stage C04 names, the person's own calendar, else leaves the filler's one", () => {
    const c04 = preferFor(CASES.find(c => c.id === "C04")!)
    assert.deepEqual(c04({ app: "hubspot", account: "HubSpot" }, { key: "dealstage", kind: "multi" }, stages)?.map(o => o.value), ["closedwon"])
    const b05 = preferFor(CASES.find(c => c.id === "B05")!)
    const cals = [{ label: "Holidays in India", value: "h" }, { label: "me@x.com", value: "p" }, { label: "Birthdays", value: "b" }]
    assert.deepEqual(b05({ app: "google-calendar", account: "Google Calendar · me@x.com" }, { key: "calendarId", kind: "multi" }, cals)?.map(o => o.value), ["p"])
    assert.equal(b05({ app: "google-calendar", account: "Google Calendar" }, { key: "calendarId", kind: "multi" }, cals), null, "no name and no own: the filler's one")
  })
})

describe("a word the person already gave (C02)", () => {
  const f = (key: string, value: string, extra: Partial<SetupField> = {}): SetupField => ({ key, label: key, kind: "text", required: true, fromAccount: false, needs: [], suggest: { value, label: value }, ...extra })
  it("comes off the card as a fixed answer; picks and words not said stay", () => {
    const words = "When an email arrives at my Gmail with support in the subject, sort it"
    const g = givenText([f("subject", "support"), f("label", "Billing", { kind: "pick", fromAccount: true }), f("query", "urgent"), f("x", "port")], words)
    assert.deepEqual(Object.keys(g.fixes), ["subject"])
    assert.deepEqual(g.fixes.subject, { value: "support", label: "support" })
    assert.deepEqual(g.fields.map(x => x.key), ["label", "query", "x"])
  })
})
