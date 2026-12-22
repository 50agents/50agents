// The track (spec automations-ui): stations from a plan with each app's icon, the data handed on between them, settings
// in words, and the test's result per station (values, what was found, sends held).
import { it } from "node:test"
import assert from "node:assert/strict"
import { forPerson, passesOf, readable, sampleOf, testOf, trackOf, words } from "./track"
import type { Plan } from "./plan"
import type { TestResult } from "./testrun"

const plan: Plan = {
  starts: [{ type: "event", app: "gmail", event: "New_Email_Arrives", inputs: { query: "subject:order" }, say: "New email with order in the subject" }],
  title: { fixed: "Orders" },
  steps: [
    { name: "pull", type: "ai", say: "Pull out the customer and total", ask: "Find them", from: ["event.subject", "event.bodyPlain"], out: [{ key: "customer", say: "who" }, { key: "total", say: "amount" }] },
    { name: "row", type: "action", say: "Add a row to Orders", app: "google-sheets", action: "Add_Row", fields: { spreadsheet_id: { fixed: "sheet-1" }, row: { text: "{pull.customer}, {pull.total}" } } },
    { name: "big", type: "filter", say: "Over ₹5,000?", cond: { path: "pull.total", op: "greater_than", values: ["5000"] } },
    { name: "ping", type: "action", say: "Slack you", app: "slack", action: "Send_Direct_Message", fields: { text: { text: "Big order: {pull.customer}" } }, asks: false },
  ],
}
const apps = { gmail: { slug: "gmail", name: "Gmail", icon: "https://x/gmail.svg" }, "google-sheets": { slug: "google-sheets", name: "Google Sheets" }, slack: { slug: "slack", name: "Slack" } } as Record<string, { slug: string; name: string; icon?: string }>

it("hands on what later steps read: from what came in, and from each step", () => {
  const p = passesOf(plan)
  assert.deepEqual(p.start?.sort(), ["subject", "text"])
  assert.deepEqual(p.pull?.sort(), ["customer", "total"])
})

it("draws a station per start and step, with the app's icon, marks, settings and the test", () => {
  const test: TestResult = {
    made: false, reachedEnd: true, held: [{ step: "ping", say: "Slack you", app: "slack", action: "Send_Direct_Message", inputs: { text: "Big order: Priya" } }],
    trace: [
      { step: "pull", say: "Pull out the customer and total", did: "ran", output: { customer: "Priya", total: "7200", unsure: false } },
      { step: "row", say: "Add a row to Orders", did: "held" },
      { step: "big", say: "Over ₹5,000?", did: "ran" },
      { step: "ping", say: "Slack you", did: "held" },
    ],
  }
  const t = trackOf(plan, { appOf: s => apps[s], test, sample: { subject: "Order #4821 confirmed", From: { name: "Priya Shah" }, date: "2026-11-18T10:42" } })
  assert.deepEqual(t.stations.map(s => s.mark), ["app", "ai", "app", "if", "app"])
  assert.equal(t.stations[0].app?.icon, "https://x/gmail.svg")
  assert.deepEqual(t.stations[1].test?.values, [{ label: "customer", value: "Priya" }, { label: "total", value: "7200" }])
  assert.deepEqual(t.stations[4].test?.held?.inputs, [{ label: "text", value: "Big order: Priya" }])
  assert.equal(t.stations[3].settings[0].value, "total is over 5000")
  // a template filled from earlier steps is left to the test, which shows it filled in
  assert.ok(t.stations.every(st => st.settings.every(x => !/[{}]/.test(x.value))))
  assert.deepEqual(t.sample, { title: "Order #4821 confirmed", sub: "Priya Shah · 18 Nov 2026, 10:42" })
  assert.deepEqual(t.tested, { real: true, ok: true, ran: ["Pull out the customer and total", "Over ₹5,000?"], held: ["Slack you"] })
})

it("before a plan, the apps found are stations still to do", () => {
  const t = trackOf(null, { apps: [apps.gmail, apps.slack] })
  assert.deepEqual(t.stations.map(s => [s.say, s.state]), [["Gmail", "todo"], ["Slack", "todo"]])
  assert.equal(sampleOf(null), null)
})

it("a held row shows its values, never the sheet's ids (live check, 19 Nov)", () => {
  assert.deepEqual(readable({ spreadSheet_id: "1tngIMjs", sheet_id: "0", rows: [{ Email: "ravi@shop.in", Name: "Ravi" }] }), [{ label: "email", value: "ravi@shop.in" }, { label: "name", value: "Ravi" }])
  assert.deepEqual(readable({ to: "me@x.com", from: "me@x.com", subject: "New order", values: '["ORD-1","Priya"]' }), [{ label: "to", value: "me@x.com" }, { label: "subject", value: "New order" }, { label: "values", value: "ORD-1 · Priya" }])
})

it("no ids, raw times or glued words reach the person (round against viaSocket AI, 21 Nov)", () => {
  // a HubSpot sample: its id was the title and its time was ISO
  const hub = { id: "600137579207", properties: { firstname: "Brian", lastname: "Halligan (Sample Contact)", email: "bh@hubspot.com", createdate: "2025-04-03T10:20:00.000Z" } }
  assert.deepEqual(sampleOf(hub), { title: "Brian Halligan (Sample Contact)", sub: "bh@hubspot.com · 3 Apr 2025, 10:20 UTC" })
  assert.equal(forPerson("workspace", "workspace27897379"), false)
  assert.equal(forPerson("start", 1795179600), false)
  assert.equal(forPerson("count", 12), true)
  assert.equal(words("firstname"), "first name")
  assert.equal(words("raw_internal_date"), "received time") // Gmail (Asha's live test, 22 Nov: "Hands on: … raw internal date")
  assert.equal(words("raw.internalDate"), "received time")
  assert.equal(words("markdown_content"), "message") // a Needs you card read "markdown_content" (22 Nov)
  assert.deepEqual(readable({ start: "2026-05-05T09:00:00Z", summary: "Standup" }), [{ label: "start", value: "5 May 2026, 09:00 UTC" }, { label: "summary", value: "Standup" }])
})

it("says what a change was tested on, never calling made-up items real (Care builder, 23 Nov)", () => {
  assert.deepEqual(testOf({ tested: { real: false, ran: ["Pull out"], held: ["Slack you"], ok: true } }), { real: false, ran: ["Pull out"], held: ["Slack you"] })
  assert.equal(testOf({ stations: [] }), null)
  assert.equal(testOf(null), null)
})

it("marks the steps that add, change or send, never a read (Setup's What asks you first, frame 12)", () => {
  const withRead: Plan = { ...plan, steps: [{ name: "find", type: "action", say: "Find the order", app: "gmail", action: "Search_Email", fields: {} }, ...plan.steps] }
  const t = trackOf(withRead, { appOf: s => apps[s] })
  const writes = Object.fromEntries(t.stations.map(s => [s.key, !!s.writes]))
  assert.deepEqual(writes, { start0: false, find: false, pull: false, row: true, big: false, ping: true })
})
