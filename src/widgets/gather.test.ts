import { test } from "node:test"
import assert from "node:assert/strict"
import { joinParts } from "./gather-join"
import { formLines, needsAnswer, startValue, type Field } from "./kit/form/send"

test("gather: one answer's cards join into one message, in card order, with one count (D363, X1)", () => {
  const all = joinParts({ 3: { done: 1, total: 1, text: "When should new leads land: As they arrive" }, 1: { done: 1, total: 1, text: "Which inbox: Gmail (work)" } })
  assert.equal(all.text, "Which inbox: Gmail (work)\nWhen should new leads land: As they arrive")
  assert.deepEqual([all.done, all.total], [2, 2])
})

test("gather: a card not yet answered holds Send back and adds no line", () => {
  const all = joinParts({ 0: { done: 1, total: 1, text: "Which inbox: Gmail (work)" }, 2: { done: 1, total: 3, text: "" } })
  assert.equal(all.done < all.total, true)
  assert.equal(all.text, "Which inbox: Gmail (work)")
})

test("form: a choice is never picked for the person; a text or a date keeps what the model gave", () => {
  assert.equal(startValue({ name: "inbox", label: "Inbox", kind: "select", options: ["Work", "Personal"], value: "Work" }), "")
  assert.equal(startValue({ name: "cols", label: "Columns", kind: "multiselect", options: ["A", "B"], value: "A, B" }), "")
  assert.equal(startValue({ name: "co", label: "Company", kind: "text", value: "Northwind" }), "Northwind")
  assert.equal(startValue({ name: "d", label: "Day", kind: "date", value: "2026-12-01" }), "2026-12-01")
})

test("form: only choices and picks must be answered before Send", () => {
  const f = (kind: string, options?: string[]): Field => ({ name: kind, label: kind, kind, options })
  assert.equal(needsAnswer(f("select", ["a", "b"])), true)
  assert.equal(needsAnswer(f("multiselect", ["a", "b"])), true)
  assert.equal(needsAnswer(f("time")), true)
  assert.equal(needsAnswer(f("text")), false)
  assert.equal(needsAnswer(f("select")), false)
})

test("form: the message is one line per filled field, as the chat sent it before", () => {
  const fields: Field[] = [{ name: "a", label: "Which inbox?" }, { name: "b", label: "Note" }, { name: "c", label: "When:" }]
  const v: Record<string, string> = { a: "Gmail (work)", b: " ", c: "09:00" }
  assert.equal(formLines(fields, x => v[x.name]), "Which inbox: Gmail (work)\nWhen: 09:00")
})
