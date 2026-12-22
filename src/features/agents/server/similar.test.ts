import { test } from "node:test"
import assert from "node:assert/strict"
import { similarTo } from "./similar"

const all = [
  { id: "agent-mail00000000", name: "Unread mail summary", job: "Summarises my unread Gmail every weekday morning", kind: "agent", apps: ["gmail"] },
  { id: "agent-app000000000", name: "Leads", job: "Keeps track of sales leads and follows up", kind: "app", apps: [] },
  { id: "agent-quote0000000", name: "Daily quote", job: "Writes one motivating quote", kind: "agent", apps: [] },
]

test("a plan for what an agent already does finds it; an unrelated plan finds nothing", () => {
  const m = similarTo({ name: "Inbox digest", job: "Summarise unread emails in Gmail each morning", apps: ["gmail"] }, all)
  assert.equal(m[0]?.id, "agent-mail00000000"); assert.match(m[0].why, /unread/)
  assert.equal(similarTo({ name: "Lead follow-ups", job: "Follow up with new sales leads" }, all)[0]?.id, "agent-app000000000")
  assert.deepEqual(similarTo({ name: "Invoice chaser", job: "Chase overdue invoices in Stripe", apps: ["stripe"] }, all), [])
  assert.deepEqual(similarTo({ name: "", job: "" }, all), [])
  // two shared words, or other apps, is not a match (round 1: a Friday invoice reminder matched a reminders automation)
  assert.deepEqual(similarTo({ name: "Invoice reminder", job: "Email me a reminder of unpaid invoices every Friday", apps: ["gmail"] }, [{ id: "agent-r1", name: "Payment reminders", job: "Email me a reminder when a payment fails", kind: "automation", apps: ["gmail"] }]), [])
  assert.deepEqual(similarTo({ name: "Unread mail summary", job: "Summarise my unread mail", apps: ["outlook"] }, all), [])
})

test("only a near-same job matches: other apps, or words shared only through steps, are a new agent (testers 1 and 2, 21 Nov)", () => {
  // the same summary, but to Slack: another job
  assert.deepEqual(similarTo({ name: "Unread summary to Slack", job: "Summarise my unread Gmail every morning in Slack", apps: ["gmail", "slack"] }, all), [])
  // steps that mention unread Gmail do not make a lead tracker the same as the mail summary
  assert.deepEqual(similarTo({ name: "New lead alert", job: "Tell me when a new lead writes in", steps: ["Read unread Gmail", "Summarise each lead email every morning"], apps: ["gmail"] }, all), [])
  // a few common words out of a long description is not the same job
  assert.deepEqual(similarTo({ name: "Weekly report", job: "Every Monday summarise unread Gmail, Stripe payouts, new HubSpot deals and Slack mentions into one report", apps: ["gmail"] }, all), [])
})
