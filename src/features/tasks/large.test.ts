import { test } from "node:test"
import assert from "node:assert/strict"
import { compact, listsThings, MAX_CHARS, PAGE, pageOf, withDefaults } from "./large"

// A stand-in for a big Gmail search: 120 emails, each with a long body, and the app's own next page token.
const mail = (n: number) => ({
  id: `m${n}`, threadId: `t${n}`, from: `Vendor ${n} <billing${n}@vendor.com>`, to: "me@acme.com", subject: `Invoice #${1000 + n}`,
  originalSentDate: `2026-11-${String(1 + (n % 12)).padStart(2, "0")}`, body: "Dear customer, ".repeat(200), labelIds: ["INBOX", "CATEGORY_UPDATES"], html: "<p>x</p>",
})
const big = { messages: Array.from({ length: 120 }, (_, i) => mail(i + 1)), nextPageToken: "0338258388", resultSizeEstimate: 412 }

test("a big read comes back as a count, one page of compact rows and how to get more", () => {
  const r = pageOf(big)
  assert.ok(r.paged)
  const a = r.answer as { count: number; total_in_app: number; page: number; pages: number; rows: Record<string, unknown>[]; shown: string; next: string }
  assert.deepEqual([a.count, a.total_in_app, a.page, a.pages, a.rows.length], [120, 412, 1, 5, PAGE])
  assert.deepEqual(Object.keys(a.rows[0]), ["id", "threadId", "from", "to", "subject", "originalSentDate"], "only the fields that tell emails apart")
  assert.match(a.shown, /returned 120 items; it estimates about 412 match/); assert.match(a.shown, /page 1 of 5 .*items 1 to 25/)
  assert.match(a.next, /"page": "2" beside inputs/); assert.match(a.next, /nextPageToken/); assert.match(a.next, /narrower query/)
  assert.ok(JSON.stringify(a).length < MAX_CHARS, "the page itself fits")
})

test("later pages, and the last page says nothing about a next page", () => {
  const p5 = pageOf(big, 5)
  assert.ok(p5.paged)
  const a = p5.answer as { page: number; rows: { id: string }[]; shown: string; next: string }
  assert.deepEqual([a.page, a.rows.length, a.rows[0].id], [5, 20, "m101"])
  assert.match(a.shown, /items 101 to 120/)
  assert.doesNotMatch(a.next, /"page":/)
  const tooFar = pageOf(big, 99)
  assert.ok(tooFar.paged && (tooFar.answer as { page: number }).page === 5, "a page past the end shows the last")
})

test("a small answer goes through as it is, without the html", () => {
  const r = pageOf({ messages: [mail(1), mail(2)].map(m => ({ ...m, body: "short" })) })
  assert.ok(!r.paged && r.text.includes("Invoice #1001") && !r.text.includes("<p>"))
})

test("a long answer with no list is cut with plain words on what to do", () => {
  const r = pageOf({ body: "x".repeat(20_000) })
  assert.ok(r.paged); assert.match((r.answer as { next: string }).next, /narrower query/)
})

test("compact keeps the fields that matter, else the first few simple ones", () => {
  assert.deepEqual(compact({ id: 7, amount_due: 120.5, currency: "USD", customer: { name: "Acme" }, lines: [1, 2], notes: "x" }), { id: 7, amount_due: 120.5, currency: "USD", customer: "Acme" })
  assert.deepEqual(compact({ a: 1, b: "two", c: [3] }), { a: 1, b: "two" })
})

test("a list read gets 25 items and 30 days when none was given; the agent's own values win", () => {
  const now = new Date("2026-11-13T10:00:00Z")
  const gmail = { properties: { search_mode: { type: "string" }, ai_query: { type: "string" }, pagination: { type: "object", properties: { maxResults: { type: "number" }, pageToken: { type: "string" } } } } }
  const d = withDefaults("Search_Email_Messages", gmail, { search_mode: "ai", ai_query: "invoices from vendors" }, now)
  assert.deepEqual(d.input, { search_mode: "ai", ai_query: "invoices from vendors, from the last 30 days", pagination: { maxResults: 25 } })
  assert.equal(d.applied.length, 2)
  const own = withDefaults("Search_Email_Messages", gmail, { search_mode: "ai", ai_query: "invoices since March", pagination: { maxResults: 100 } }, now)
  assert.deepEqual(own.applied, [], "a time word and a size the agent gave are kept")
  const since = withDefaults("List_Invoices", { properties: { limit: { type: "integer" }, created_after: { type: "string" } } }, {}, now)
  assert.deepEqual(since.input, { limit: 25, created_after: "2026-10-14" })
  assert.deepEqual(withDefaults("Send_Email", gmail, {}, now).applied, [], "only reads that list things")
  assert.ok(listsThings("List_all_Mails") && listsThings("Search_Email_Messages") && !listsThings("Get_Gmail_Message_by_ID"))
})
