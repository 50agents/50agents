import { test } from "node:test"
import assert from "node:assert/strict"
import { clearerDescription, STATE_TIP, tipsFor } from "./tips"
import { emptyNote, isEmpty, withDefaults } from "./large"

// P36: "unread" is a Gmail label, not a word in the mail.
test("every app gets the state rule; Gmail's search and label actions get the label words", () => {
  assert.deepEqual(tipsFor("slack"), [STATE_TIP])
  const t = tipsFor("gmail", "Search_Email_Messages").join(" ")
  assert.match(t, /UNREAD/)
  assert.match(t, /is:unread in:inbox/)
  assert.match(t, /Modify_Email_Labels/)
  assert.match(tipsFor("gmail", "Modify_Email_Labels").join(" "), /config\.label \["UNREAD"\]/)
})

test("a field that needs an id but also takes names loses the 'id, not a display name' line; others keep it", () => {
  const gmail = "Label — Select one or more labels, or enter system or custom label names and IDs. All entries are resolved to Gmail label IDs automatically. — An id from the user's account, not a display name."
  assert.doesNotMatch(clearerDescription(gmail), /An id from/)
  const modify = "Label — Select one or more Gmail labels. Sent, Draft and Chat are managed by Gmail and not listed. — An id from the user's account, not a display name."
  assert.doesNotMatch(clearerDescription(modify, "gmail"), /An id from/)
  assert.match(clearerDescription(modify, "slack"), /An id from/)
  const other = "Channel — An id from the user's account, not a display name."
  assert.equal(clearerDescription(other), other)
})

test("a state search is not narrowed to the last 30 days; another plain query still is", () => {
  const schema = { properties: { ai_query: { type: "string" }, pagination: { type: "object", properties: { maxResults: { type: "number" } } } } }
  assert.equal(withDefaults("Search_Email_Messages", schema, { ai_query: "is:unread in:inbox" }).input.ai_query, "is:unread in:inbox")
  assert.match(String(withDefaults("Search_Email_Messages", schema, { ai_query: "invoices from Stripe" }).input.ai_query), /last 30 days/)
  // job 1: Gmail search words are never given English ("newer_than:2d, from the last 30 days" found nothing)
  for (const q of ["newer_than:2d", "from:alerts@acme.com", "subject:(error OR failed)"]) assert.equal(withDefaults("Search_Email_Messages", schema, { ai_query: q }).input.ai_query, q)
})

test("an empty read is recognised, and its note says what was asked and never 'none' as a fact", () => {
  for (const e of ["No emails found", "[]", { count: 0, emails: [] }, { data: { emails: [] } }, { emails: [], nextPageToken: null }, { nextPageToken: "" }, { nextPageToken: "", resultSizeEstimate: 0 }]) assert.equal(isEmpty(e), true, JSON.stringify(e))
  for (const f of [{ emails: [{ id: "1" }] }, "Sent. Message id 12", { id: "x", labelIds: ["UNREAD"] }, { data: { emails: [{ id: "1" }], other: [] } }, { nextPageToken: "abc" }, { id: "m1", threadId: "t1" }]) assert.equal(isEmpty(f), false, JSON.stringify(f))
  const n = emptyNote({ search_mode: "ai", ai_query: "unread emails" })
  assert.match(n, /unread emails/)
  assert.match(n, /not as a fact|as a fact/)
})
