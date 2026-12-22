import test from "node:test"
import assert from "node:assert/strict"
import { rereadForPlan, sameSettings, type Seen } from "./reread"

const start = (inputs: Record<string, unknown>) => ({ type: "event", app: "gmail", event: "New_Email_Arrives", inputs })
const instagram = { subject: "See what momomehaa and 8 others shared" }, priya = { subject: "Invoice 42" }

test("settings that differ only by empty values or key order are the same", () => {
  assert.ok(sameSettings({ a: 1, b: "" }, { b: undefined, a: 1 }))
  assert.ok(sameSettings(undefined, { query: [], searchFields: { subject: "" } }))
  assert.ok(sameSettings({ "searchFields.senderEmail": "a@x.com" }, { searchFields: { senderEmail: "a@x.com" } })) // dotted or nested
  assert.ok(!sameSettings({ "searchFields": { senderEmail: "priya@x.com" } }, {}))
})
test("P160 flag 2: a real event read with no settings is read again with the plan's own start settings", async () => {
  const events: Record<string, Seen> = { "gmail:New_Email_Arrives": { real: true, sample: instagram, settings: {} } }
  let asked: unknown = null
  const done = await rereadForPlan(events, [start({ searchFields: { senderEmail: "priya@x.com" } })], async (_a, _e, s) => { asked = s; return priya })
  assert.deepEqual(done, ["gmail:New_Email_Arrives"])
  assert.deepEqual(events["gmail:New_Email_Arrives"].sample, priya)
  assert.deepEqual(asked, { searchFields: { senderEmail: "priya@x.com" } })
})
test("the same settings are not read again", async () => {
  const events: Record<string, Seen> = { "gmail:New_Email_Arrives": { real: true, sample: instagram, settings: { searchFields: { senderEmail: "priya@x.com" } } } }
  const done = await rereadForPlan(events, [start({ searchFields: { senderEmail: "priya@x.com" }, query: [] })], async () => { throw new Error("must not read") })
  assert.deepEqual(done, [])
})
test("nothing matching, an error or viaSocket's sample leaves the old item and is not asked twice", async () => {
  for (const got of [null, {}, { viasocketHelp: "x", subject: "Sample" }]) {
    const events: Record<string, Seen> = { "gmail:New_Email_Arrives": { real: true, sample: instagram, settings: {} } }
    assert.deepEqual(await rereadForPlan(events, [start({ query: ["INBOX"] })], async () => got), [])
    assert.deepEqual(events["gmail:New_Email_Arrives"].sample, instagram)
    assert.deepEqual(events["gmail:New_Email_Arrives"].settings, { query: ["INBOX"] })
  }
  const events: Record<string, Seen> = { "gmail:New_Email_Arrives": { real: true, sample: instagram, settings: {} } }
  assert.deepEqual(await rereadForPlan(events, [start({ query: ["INBOX"] })], async () => { throw new Error("down") }), [])
})
test("made-up events and starts that are not events are left alone", async () => {
  const events: Record<string, Seen> = { "gmail:New_Email_Arrives": { real: false, sample: { subject: "x" }, settings: {} } }
  assert.deepEqual(await rereadForPlan(events, [start({ query: ["INBOX"] }), { type: "schedule" }], async () => { throw new Error("must not read") }), [])
})
