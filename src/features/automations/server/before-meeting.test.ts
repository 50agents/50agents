// D399 (8 Dec: "Yes, every 15 min"): bench B05, "30 minutes before each meeting on my calendar, email me who is coming".
// Google Calendar has no "before an event" start, so a schedule every 15 minutes reads what starts a little later.
import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { check, minuteCron, schedOf, TEST_AHEAD_MS, windowAt, type Known, type Plan } from "./plan"
import { testRun } from "./testrun"
import { triedWords } from "./trial"

const known: Known = {
  actions: {
    "google-calendar": { List_all_Events: { fields: ["calendarId", "date_mode", "timeMin", "timeMax"], required: ["calendarId", "date_mode"] } },
    gmail: { Send_Email: { fields: ["to", "subject", "messageBody"], required: ["to"] } },
  },
  events: {},
}
const SOON = { path: "item.start.dateTime", op: "less_than", not: true, values: ["{window.after_iso}"] }
const plan = (o: { start?: object; window?: object; when?: object | null } = {}): Plan => ({
  starts: [o.start ?? { type: "schedule", every_minutes: 15, say: "Every 15 minutes" }],
  title: { fixed: "A meeting soon" },
  window: (o.window ?? { ahead_minutes: 30, say: "meetings starting 30 to 45 minutes from now" }) as Plan["window"],
  steps: [
    { name: "meetings", type: "action", say: "Find meetings starting soon", app: "google-calendar", action: "List_all_Events",
      fields: { calendarId: { fixed: "primary" }, date_mode: { fixed: "fixed" }, timeMin: { text: "{window.after_utc}" }, timeMax: { text: "{window.before_utc}" } } },
    { name: "mail", type: "action", say: "Email you who is coming", app: "gmail", action: "Send_Email", each: { over: "meetings.events" },
      ...(o.when === null ? {} : { when: o.when ?? SOON }),
      fields: { to: { fixed: "me@work.example" }, subject: { text: "Soon: {item.summary}" }, messageBody: { text: "{item.attendees}" } } },
  ],
} as unknown as Plan)

describe("before each meeting: every 15 minutes, looking ahead", () => {
  it("a schedule every 15 minutes is viaSocket's */15 cron, and nothing else is a minute schedule", () => {
    assert.equal(minuteCron(15), "*/15 * * * *")
    assert.equal(minuteCron(5), null)
    assert.equal(minuteCron(60), null)
    assert.deepEqual(schedOf(plan()), { every_minutes: 15 })
  })

  it("the plan passes the check as the builder is told to write it", () => {
    assert.deepEqual(check(plan(), known), [])
  })

  it("every 15 minutes only looks ahead: refused without the window, with every_hours, or at another pace", () => {
    assert.ok(check(plan({ window: { hours: 24, say: "the last 24 hours" } }), known).some(e => /every_minutes is only for something before an event/.test(e)))
    assert.ok(check(plan({ start: { type: "schedule", every_minutes: 15, every_hours: 1, say: "x" } }), known).some(e => /not both/.test(e)))
    assert.ok(check(plan({ start: { type: "schedule", every_minutes: 5, say: "x" } }), known).some(e => /every_minutes can only be 15/.test(e)))
  })

  it("a window that looks ahead needs the 15-minute schedule as its only start, and stands alone", () => {
    assert.ok(check(plan({ start: { type: "schedule", every_hours: 1, say: "Every hour" } }), known).some(e => /ahead_minutes needs one start/.test(e)))
    assert.ok(check(plan({ window: { ahead_minutes: 30, since: "00:00", say: "x" } }), known).some(e => /stands alone/.test(e)))
    assert.ok(check(plan({ window: { ahead_minutes: 2000, say: "x" } }), known).some(e => /0 to 1440/.test(e)))
  })

  it("a plan that would remind about a meeting already under way is refused, with the fix", () => {
    const errs = check(plan({ when: null }), known)
    assert.ok(errs.some(e => /meeting under way/.test(e) && /\{window\.after_iso\}/.test(e)), errs.join("\n"))
  })

  it("a start after the window's start is refused: a meeting on the quarter hour would get nothing", () => {
    assert.ok(check(plan({ when: { path: "item.start.dateTime", op: "greater_than", values: ["{window.after_iso}"] } }), known).some(e => /exactly at the window's start/.test(e)))
  })

  it("a window value in a condition must be one the window has, and only for greater_than or less_than", () => {
    assert.ok(check(plan({ when: { ...SOON, values: ["{window.hours}"] } }), known).some(e => /is not a window value/.test(e)))
    assert.ok(check(plan({ when: { path: "item.summary", op: "contains", values: ["{window.after_iso}"] } }), known).some(e => /greater_than or less_than/.test(e)))
  })

  it("each run reads from 30 to 45 minutes after its 15-minute mark, in UTC for the calendar too", () => {
    const at = (iso: string) => windowAt({ hours: 0, ahead_minutes: 30 }, Date.parse(iso), "Asia/Kolkata", { every_minutes: 15 })
    const on = at("2026-12-09T03:30:20Z")
    assert.equal(on.after_iso, "2026-12-09T04:00:00.000Z")
    assert.equal(on.before_iso, "2026-12-09T04:15:00.000Z")
    assert.equal(on.after_utc, "2026-12-09 04:00")
    assert.equal(on.before_utc, "2026-12-09 04:15")
    assert.equal(on.after_local, "2026-12-09 09:30", "the workspace's own time stays as it was")
    // viaSocket a little early or late: still that mark's stretch
    assert.equal(at("2026-12-09T03:28:30Z").after_iso, on.after_iso, "90 s early")
    assert.equal(at("2026-12-09T03:40:00Z").after_iso, on.after_iso, "10 minutes late")
  })

  it("one run's stretch ends where the next one's begins, so each meeting is read once", () => {
    const w = (iso: string) => windowAt({ hours: 0, ahead_minutes: 30 }, Date.parse(iso), "UTC", { every_minutes: 15 })
    const ticks = ["2026-12-09T08:00:05Z", "2026-12-09T08:15:03Z", "2026-12-09T08:30:40Z", "2026-12-09T08:45:00Z"].map(w)
    for (let i = 1; i < ticks.length; i++) assert.equal(ticks[i].after_iso, ticks[i - 1].before_iso)
  })

  it("the build's test reads 7 days on from the same start, so it has a meeting to try on", () => {
    const now = Date.parse("2026-12-09T03:30:20Z")
    const t = windowAt({ hours: 0, ahead_minutes: 30 }, now, "UTC", { every_minutes: 15 }, TEST_AHEAD_MS)
    assert.equal(t.after_iso, "2026-12-09T04:00:00.000Z")
    assert.equal(Date.parse(t.before_iso) - Date.parse(t.after_iso), TEST_AHEAD_MS)
  })

  it("the test sends about the meeting that starts in the window and never about one under way or all day", async () => {
    const reads: Record<string, unknown>[] = []
    const r = await testRun(plan(), {}, false, {
      read: async (_app, _action, inputs) => {
        reads.push(inputs)
        const after = Date.parse(String(inputs.timeMin).replace(" ", "T") + ":00Z")
        const iso = (ms: number) => new Date(ms).toISOString()
        return { events: [
          { summary: "Under way", start: { dateTime: iso(after - 20 * 60000) }, attendees: "a@x.example" },
          { summary: "All day", start: { date: iso(after).slice(0, 10) }, attendees: "b@x.example" },
          { summary: "Standup", start: { dateTime: iso(after + 60 * 60000) }, attendees: "c@x.example" },
        ] }
      },
      ai: async () => "{}",
      tz: "Asia/Kolkata", schedule: { every_minutes: 15 },
    })
    assert.equal(reads.length, 1)
    assert.match(String(reads[0].timeMin), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/, "UTC as the calendar reads it")
    assert.deepEqual(r.held.map(h => String((h.inputs as { subject?: unknown }).subject)), ["Soon: Standup"])
  })

  it("the try's words say it looked a week ahead", () => {
    assert.match(triedWords({ step: "meetings", say: "x", app: "google-calendar", action: "List_all_Events", inputs: {}, ok: true, empty: false, count: 2 } as never, plan().window), /looking up to 7 days ahead for this try/)
  })
})
