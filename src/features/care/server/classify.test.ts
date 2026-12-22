import { test } from "node:test"
import assert from "node:assert/strict"
import { causeOf, emptyResult } from "./classify"

test("a restart, a timeout or a page that did not load is passing", () => {
  for (const r of ["Stopped before it finished: the app restarted. It runs again at its next time.", "viaSocket took longer than a minute; its run will show here when it ends.",
    "Make's pricing did not load.", "Stopped: fetch failed", "The AI answered 502 twice.", "", null]) assert.equal(causeOf(r), "passing", String(r))
})
test("a sign-in problem asks the person to sign in", () => {
  for (const r of ["Gmail's sign-in expired.", "The app answered 401 Unauthorized", "Please reconnect Slack"]) assert.equal(causeOf(r), "signin", r)
})
test("an app it may not use asks for access", () => {
  for (const r of ["Morning mail may not use slack. It can use: gmail.", "Slack is not connected.", "acting in apps is not in this copy of the app yet"]) assert.equal(causeOf(r), "access", r)
})
test("anything else is the agent's own (Mend may change how it works)", () => {
  for (const r of ["No result reported.", "It found no invoices to summarise because the label is wrong.", "Gmail step answered invalid recipient"]) assert.equal(causeOf(r), "own", r)
})
test("an empty or nothing-found result is never Care's: empty can be true", () => {
  for (const r of ["Done: no, there were no unread emails in your inbox.", "No unread messages found.", "Nothing new to reply to today.", "Found nothing matching the search.",
    "0 results for is:unread in:inbox", "Your inbox is clear.", "No new leads came in."]) assert.equal(emptyResult(r), true, r)
  for (const r of ["Gmail said: invalid query, no results", "Could not read the inbox: 500", "Sent 3 replies.", "", null, "The Send step failed: missing field to"]) assert.equal(emptyResult(r), false, String(r))
})

test("our own restart is told apart from other passing causes", async () => {
  const { ourRestart } = await import("./classify")
  assert.equal(ourRestart("Stopped before it finished: the app restarted. It runs again at its next time."), true)
  assert.equal(ourRestart("viaSocket took longer than 3 minutes"), false)
  assert.equal(ourRestart("The Add row step failed"), false)
})

// The 13 real-shaped lines from the 21 Nov audit (product/specs/care-harness.md section 9), now sorted right.
test("the audit's lines: refused, passing and own, each where it belongs", () => {
  const want: [string, string][] = [
    ["The AI service returned an error: upstream model overloaded (code 529).", "passing"],
    ["Google Sheets said: 403 The caller does not have permission (spreadsheet Sales 2026).", "refused"],
    ["Step \"Add row\" failed: column \"Email\" not found in sheet Leads.", "own"],
    ["Your free trial of Typeform has expired.", "refused"],
    ["Slack: channel_not_found", "own"],
    ["Gmail: Invalid label name: Clients/2026", "own"],
    ["Found no matching rows because the column Status is missing.", "own"],
    ["Stopped before it finished: the app restarted.", "passing"],
    ["Attempt to decode JSON with unexpected mimetype: text/html", "passing"],
    ["HubSpot: 400 Property 'lifecyclestage' does not exist", "own"],
    ["The page did not load: the site is unavailable for maintenance.", "passing"],
    // a field the app says is unavailable is the agent's words, not an outage (the bench, S13, 24 Nov)
    ["Done: no, the field Amount is unavailable on this form.", "own"],
    ["Gmail's token has expired: sign in again.", "signin"],
    ["The app answered 500 Internal Server Error", "passing"],
  ]
  for (const [r, c] of want) assert.equal(causeOf(r), c, r)
})
test("failText reads the reason (the app's words) before the recap", async () => {
  const { failText } = await import("./classify")
  assert.equal(causeOf(failText({ reason: "Google Sheets said: 403 The caller does not have permission", recap: "Not done: Get rows failed." })), "refused")
  assert.equal(failText(undefined), "")
})

test("a form start's made-up entry is a sample run: tested, its note passed on (D334, 26 Nov)", async () => {
  const { sampleNote } = await import("./classify")
  const recap = "Tried with a made-up entry in the shape you listed, since no real test entry came in: anything it added (Add a row) is a test entry you can delete, or ask Captain to delete it (it asks you first). Done: added a row."
  assert.equal(sampleNote({ status: "done", recap }), recap.slice(0, recap.indexOf("(it asks you first).") + "(it asks you first).".length))
  assert.equal(sampleNote({ status: "done", recap: "Tried with a made-up entry in the shape you listed, since no real test entry came in. Done." }), "Tried with a made-up entry in the shape you listed, since no real test entry came in.")
  assert.equal(sampleNote({ status: "done", recap: "Done: added a row." }), null)
})
