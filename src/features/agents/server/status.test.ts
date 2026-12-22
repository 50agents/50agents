// P16 and the board: an agent's state comes first; paused ones go last; search by name and job.
import { test } from "node:test"
import assert from "node:assert/strict"
import { boardOrder, moodOf, statusLine } from "../status"

const card = (o: Record<string, unknown>) => ({ status: "live", name: "x", job: "x", nextRunAt: null, when: "When you ask", last: null, ...o }) as never
test("its state comes first: paused beats a failed last run (P16)", () => {
  assert.deepEqual(statusLine(card({ status: "paused", last: { status: "failed", waits: 0 } })), { text: "Paused", tone: "muted" })
  assert.deepEqual(statusLine(card({ status: "paused", last: { status: "done", waits: 1 } })), { text: "Paused · 1 thing waits on you", tone: "warning" })
  assert.equal(statusLine(card({ status: "building", last: { status: "failed", waits: 0 } })).text, "Being built")
  assert.equal(statusLine(card({ last: { status: "failed", waits: 0 } })).text, "Last run did not work")
  assert.equal(statusLine(card({ last: { status: "done", waits: 2 } })).text, "2 things wait on you")
  assert.equal(moodOf(card({ status: "paused", last: { status: "failed", waits: 0, at: new Date().toISOString() } })), "sleep")
})
test("a run you stopped reads quietly; one a spending limit stopped keeps its warning", () => {
  assert.deepEqual(statusLine(card({ last: { status: "stopped", recap: "Stopped by you.", waits: 0 } })), { text: "Last run stopped by you", tone: "muted" })
  assert.equal(statusLine(card({ last: { status: "stopped", recap: "Daily limit reached", waits: 0 } })).tone, "warning")
})
test("the board: paused last, and search keeps every word's matches", () => {
  const list = [
    { status: "paused", name: "Invoice reminders", job: "Chases unpaid invoices" },
    { status: "live", name: "Morning mail", job: "Summarises unread mail" },
    { status: "live", name: "Leads", job: "Keeps sales leads" },
  ] as never[]
  assert.deepEqual(boardOrder(list).map((a: { name: string }) => a.name), ["Morning mail", "Leads", "Invoice reminders"])
  assert.deepEqual(boardOrder(list, "unread MAIL").map((a: { name: string }) => a.name), ["Morning mail"])
  assert.deepEqual(boardOrder(list, "invoices").map((a: { name: string }) => a.name), ["Invoice reminders"])
  assert.deepEqual(boardOrder(list, "zzz"), [])
})

test("held by its kind: shown first, warning, sad face", () => {
  const held = card({ held: "Paused: out of credits", last: { status: "done", waits: 0, at: new Date().toISOString() } })
  assert.deepEqual(statusLine(held), { text: "Paused: out of credits", tone: "warning" })
  assert.equal(moodOf(held), "sad")
  assert.equal(statusLine(card({ held: null })).tone, "success")
})
test("a draft (built and tested, never made live) reads as a draft, not paused", () => {
  assert.deepEqual(statusLine(card({ status: "paused", draft: true })), { text: "Draft: not live yet", tone: "info" })
})
