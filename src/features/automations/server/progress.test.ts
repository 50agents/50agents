// The seasoned builder's guard: what counts as progress, when a build must stop and ask, and the made-up entry.
// carriedFrom lives in builder.ts, which needs the same data folder setup as builder.test.ts.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { it } from "node:test"
import assert from "node:assert/strict"
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "progress-"))
process.env.WORKSPACE_ID ??= "ws-test-progress"
const { migrate } = await import("@/server/db")
const S = await import("./store")
migrate("automations", S.MIGRATIONS)
import type { Gauge, Known } from "./progress"
const P = await import("./progress")
const { carriedFrom } = await import("./builder")
const { factKeys, measure, sameBlocker, stuckQuestion, madeUpShape, withNamed, entrySlot, askNowWords, isErrorAnswer, tapsFor, SENT_ONE, MADE_UP } = P
const fresh = (): Gauge => ({ seen: [], still: 0, blockers: [] })
const none = new Set<string>()

it("factKeys: a new field, a made item, a changed plan and an event turning real each add a key; the same memo gives equal sets", () => {
  const base: Known = { fields: { a: 1 }, events: { e: { real: false } }, made: [{ app: "sheet", name: "Leads" }], plan: { steps: 1 } }
  const k0 = factKeys(base)
  const eq = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every(x => b.has(x))
  assert.ok(eq(k0, factKeys(structuredClone(base))), "same memo twice")
  const grew = (m: Known) => [...factKeys(m)].some(k => !k0.has(k))
  assert.ok(grew({ ...base, fields: { a: 1, b: 2 } }), "new field")
  assert.ok(grew({ ...base, made: [...base.made!, { app: "doc", name: "Notes" }] }), "made item")
  assert.ok(grew({ ...base, plan: { steps: 2 } }), "changed plan")
  assert.ok(grew({ ...base, events: { e: { real: true } } }), "event turns real")
})

it("measure: a new fact resets still to 0", () => {
  const g = fresh(); g.still = 1
  assert.deepEqual(measure(g, none, new Set(["x"]), []), { stuck: null })
  assert.equal(g.still, 0)
})

it("measure: a new tool answer without a new fact is progress", () => {
  const g = fresh(); g.still = 1
  assert.deepEqual(measure(g, none, none, [{ rows: 3 }]), { stuck: null })
  assert.equal(g.still, 0)
})

it("measure: two turns of only seen answers give stuck still on the second, not the first", () => {
  const g = fresh()
  measure(g, none, none, [{ a: 1 }]) // seen now
  assert.deepEqual(measure(g, none, none, [{ a: 1 }]), { stuck: null })
  assert.equal(g.still, 1)
  assert.deepEqual(measure(g, none, none, [{ a: 1 }]), { stuck: "still" })
})

it("measure: the same tool error answer repeated counts as nothing new", () => {
  const g = fresh()
  const err = { ok: false, error: "no entry yet" }
  measure(g, none, none, [err])
  assert.equal(measure(g, none, none, [err]).stuck, null)
  assert.equal(measure(g, none, none, [err]).stuck, "still")
})

it("measure: a repeated blocker stops the second time; unrelated blockers do not", () => {
  const g = fresh()
  assert.equal(measure(g, none, new Set(["a"]), [], "the new form has no entry to test on").stuck, null)
  const r = measure(g, none, new Set(["b"]), [], "no test entry in the form yet")
  assert.equal(r.stuck, "blocker")
  assert.equal(r.blocker, "no test entry in the form yet")
  const h = fresh()
  measure(h, none, new Set(["a"]), [], "Slack channel missing")
  assert.equal(measure(h, none, new Set(["b"]), [], "no test entry in the form").stuck, null)
})

it("measure: seen stays capped at 200", () => {
  const g = fresh()
  measure(g, none, none, Array.from({ length: 250 }, (_, i) => ({ i })))
  assert.equal(g.seen.length, 200)
  measure(g, none, none, [{ extra: 1 }])
  assert.equal(g.seen.length, 200)
})

it("sameBlocker", () => {
  assert.equal(sameBlocker("the new form has no entry to test on", "no test entry in the form yet"), true)
  assert.equal(sameBlocker("no test submission yet", "the form has no test submission"), true)
  assert.equal(sameBlocker("Slack channel missing", "no test entry in the form"), false)
  assert.equal(sameBlocker("", "no test entry"), false)
  assert.equal(sameBlocker("no test entry", ""), false)
  assert.equal(sameBlocker("", ""), false)
})

it("stuckQuestion: entry blockers offer the entry taps, others the generic two, never empty, no em dashes", () => {
  const e = stuckQuestion("The form has no entry to test on.", undefined)
  assert.ok(e.options.includes(SENT_ONE) && e.options.includes(MADE_UP))
  assert.match(e.question, /stuck: the form has no entry to test on\./)
  const g = stuckQuestion("Slack channel missing", undefined)
  assert.equal(g.options.length, 2)
  assert.ok(!g.options.includes(SENT_ONE) && !g.options.includes(MADE_UP))
  const n = stuckQuestion(undefined, undefined)
  assert.ok(n.question.length > 0 && n.options.length >= 2)
  const fromSay = stuckQuestion(undefined, "Found nothing to go on")
  assert.match(fromSay.question, /found nothing to go on/)
  for (const q of [e, g, n, fromSay]) assert.ok(![q.question, ...q.options].join(" ").includes("—"))
})

it("madeUpShape: trims, dedupes, caps at 40, null when nothing", () => {
  assert.deepEqual(madeUpShape([" Name ", "Name", "Email", "", null]), { Name: "(made-up Name)", Email: "(made-up Email)" })
  assert.equal(madeUpShape([]), null)
  assert.equal(madeUpShape("Name"), null)
  assert.equal(madeUpShape(undefined), null)
  assert.equal(Object.keys(madeUpShape(Array.from({ length: 60 }, (_, i) => `f${i}`))!).length, 40)
})

it("askNowWords: names ask_person and both taps; no em dashes", () => {
  for (const [why, b] of [["still", undefined], ["blocker", "no entry"]] as const) {
    const w = askNowWords(why, b)
    assert.ok(w.includes("ask_person") && w.includes(SENT_ONE) && w.includes(MADE_UP))
    assert.ok(!w.includes("—"))
  }
  assert.ok(askNowWords("blocker", "no entry").includes("no entry"))
})

it("carriedFrom: null memo gives null; keeps made and only non-real events; the note names the made thing and the question", () => {
  assert.equal(carriedFrom(null), null)
  assert.equal(carriedFrom({ memo: undefined as never }), null)
  const r = carriedFrom({ memo: { made: [{ app: "googlesheets", name: "Leads" }], events: { real: { real: true }, shape: { real: false } }, question: "Did you send a test entry?" } as never })!
  assert.deepEqual(r.keep.made, [{ app: "googlesheets", name: "Leads" }])
  assert.deepEqual(Object.keys(r.keep.events!), ["shape"])
  assert.ok(r.note.includes('googlesheets "Leads"'))
  assert.ok(r.note.includes("Did you send a test entry?"))
})

it("isErrorAnswer: a failed app answer is an error; a real entry, an event with extra keys, or a non-object is not", () => {
  assert.equal(isErrorAnswer({ message: "Request failed with status code 404", status: 404, code: "ERR_BAD_REQUEST", originalError: { code: "NOT_FOUND", description: "Endpoint not found" } }), true)
  assert.equal(isErrorAnswer({ Name: "A", Email: "a@b.c" }), false)
  assert.equal(isErrorAnswer({ status: 404, name: "x", order_id: "1" }), false)
  assert.equal(isErrorAnswer(null), false)
  assert.equal(isErrorAnswer([{ status: 404 }]), false)
  assert.equal(isErrorAnswer("Request failed with status code 404"), false)
  assert.equal(isErrorAnswer({ message: "hello" }), false)
})

it("tapsFor: a missing entry gets the two ways on; any other question gets none", () => {
  assert.deepEqual(tapsFor("Please add the questions, then submit a test request"), [SENT_ONE, MADE_UP])
  assert.deepEqual(tapsFor("Which Slack channel should it post to?"), [])
})

it("withNamed: adds only the named fields a sample lacks, as made-up values (a new Typeform form's sample, 27 Nov)", () => {
  const sample = { "Form ID": "cgOb5r0i", "Response ID": "sample_response_id", name: "kept" }
  const out = withNamed(sample, ["Name", "Email", "Leave from"])
  assert.equal(out.name, "kept")
  assert.equal(out.Name, undefined)
  assert.equal(out.Email, "(made-up Email)")
  assert.equal(out["Leave from"], "(made-up Leave from)")
  assert.equal(out["Form ID"], "cgOb5r0i")
  assert.deepEqual(withNamed(sample, []), sample)
})

it("withNamed: the fields go inside the sample's empty slot for the entry (Typeform's real sample, read live 27 Nov)", () => {
  // the shape viaSocket answered for a new Typeform form with no questions yet
  const typeform = { "Form ID": "cgOb5r0i", "Form Name": "Test seasoned leave form", "Response ID": "sample_response_id", "Submission Status": "completed", "Landed At": "2026-11-27T08:50:15.820Z", Answers: {} }
  assert.equal(entrySlot(typeform), "Answers")
  const out = withNamed(typeform, ["Name", "Reason"]) as { Answers: Record<string, string>; Name?: string }
  assert.deepEqual(out.Answers, { Name: "(made-up Name)", Reason: "(made-up Reason)" })
  assert.equal(out.Name, undefined)
  assert.equal((out as Record<string, unknown>)["Form ID"], "cgOb5r0i")
  // no empty slot: at the top, as before; two empty objects with no entry-like name: no guess
  assert.equal(entrySlot({ id: "1" }), null)
  assert.equal(entrySlot({ meta: {}, extra: {} }), null)
  assert.equal(entrySlot({ meta: {}, fields: {} }), "fields")
})

it("an app's 'no responses yet' is no entry, so the builder asks at once instead of planning from it (bench, 9 Dec)", () => {
  const { noEntryWords, NO_ENTRY_SAY } = P
  assert.match(noEntryWords({ Hint: "No responses found. Please submit the form to generate data." })!, /No responses found/)
  assert.ok(noEntryWords({ message: "No records found", success: false }))
  assert.ok(noEntryWords({ status: "ok", message: "Nothing found yet" }))
  // a real entry is never read as empty, even with a message field or the word "no" in an answer
  assert.equal(noEntryWords({ Name: "Asha", Comments: "No responses from support yet", Rating: 2 }), null)
  assert.equal(noEntryWords({ message: "Thanks for your order", status: "paid" }), null)
  assert.equal(noEntryWords({ message: "No responses found", order: 12 }), null, "another field makes it an entry")
  assert.equal(noEntryWords([{ Hint: "No responses found" }]), null)
  assert.equal(noEntryWords(null), null)
  assert.match(NO_ENTRY_SAY, /ask the person now for one test entry/)
  assert.match(NO_ENTRY_SAY, /"fields"/)
  // its question gets the two taps
  assert.deepEqual(tapsFor("The form has no responses yet. Could you submit a test entry?"), [SENT_ONE, MADE_UP])
})

it("a real entry keeps the fields the builder named that it lacks as empty, in its own key style, only names the app showed (D403, 9 Dec)", () => {
  const { withLacking, namesIn } = P
  // Asha's expense entry: the optional "Receipt link" was left blank, so Google Forms left it out
  const entry = { responseId: "r1", createTime: "2026-12-09T07:40:00Z", Employee_name: "Asha", Expense_ID: "EXP-1", Amount__INR_: "12500", What_was_it_for: "Laptop" }
  // what a read of the form's details showed this build: its question titles
  const seen = namesIn({ formId: "f1", items: [{ title: "Employee name" }, { title: "Expense ID" }, { title: "Amount (INR)" }, { title: "Receipt link", questionItem: { question: { required: false } } }, { title: "What was it for" }] })
  assert.ok(seen.includes("receiptlink") && seen.includes("items") && seen.includes("title"))
  const r = withLacking(entry, ["Receipt link", "Expense ID", "amount (inr)"], seen)
  assert.deepEqual(r.added, ["Receipt_link"], "the entry's own style; names it already has (any spelling) are not added")
  assert.deepEqual(r.unknown, [])
  assert.deepEqual(r.event, { ...entry, Receipt_link: null })
  // the manager's review: a misread name, or a question the form does not have, is never an always-empty field
  const wrong = withLacking(entry, ["Receipt", "Manager approval"], seen)
  assert.deepEqual(wrong.added, [])
  assert.deepEqual(wrong.unknown, ["Receipt", "Manager approval"])
  assert.equal(wrong.event, entry)
  // nothing read yet: nothing is added, and the builder is told to read the questions first
  assert.deepEqual(withLacking(entry, ["Receipt link"]).unknown, ["Receipt link"])
  // keys with spaces: the name goes as it is
  assert.deepEqual(withLacking({ Name: "A", "Start date": "x" }, ["Drive folder"], ["drivefolder"]).added, ["Drive folder"])
  // a nested entry (Typeform's Answers, Calendly's payload) is left as it is: where the field belongs is not known
  const nested = { Answers: { Name: "A" }, id: "1" }
  assert.deepEqual(withLacking(nested, ["Email"], ["email"]), { event: nested, added: [], unknown: [] })
  // nothing named, or everything there: the same entry back
  assert.deepEqual(withLacking(entry, [], seen), { event: entry, added: [], unknown: [] })
  assert.equal(withLacking(entry, ["Employee name"], seen).event, entry)
  assert.deepEqual(withLacking(null, ["x"]).added, [])
  assert.deepEqual(withLacking([{ a: 1 }], ["x"]).added, [])
  // namesIn keeps what it had, skips long texts, stops at 400
  assert.deepEqual(namesIn({ a: "x".repeat(200) }, ["kept"]), ["kept", "a"])
  assert.equal(namesIn(Array.from({ length: 50 }, (_, i) => Object.fromEntries(Array.from({ length: 20 }, (_, j) => [`k${i}_${j}`, 1])))).length, 400)
})
