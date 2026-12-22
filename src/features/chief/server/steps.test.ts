import { test } from "node:test"
import assert from "node:assert/strict"
import { MAX_STEPS, STEPS_FOR, STEP_WORDS, causeOf, endSteps, isStep, noteBuilt, personSpoke, stepEnded, stepStarted, stepWanted, takeStep } from "./steps"
import type { Ask } from "./ledger"

const L = (asks: Ask[], focus: string | null = null) => ({ asks, focus })
const open = L([{ id: "b", title: "Next piece", status: "open" }])

test("a step goes only while the ledger has work that doesn't wait on the person", () => {
  assert.equal(stepWanted(L([])).go, false)
  assert.equal(stepWanted(L([{ id: "a", title: "Leads app", status: "done" }])).go, false)
  assert.deepEqual(stepWanted(L([{ id: "a", title: "Leads app", status: "done" }, { id: "b", title: "Follow-up AI agent", status: "open" }])), { go: true, next: "Follow-up AI agent" })
  // anything waiting on the person holds the loop after a cut-off: Captain never acts past a question
  assert.equal(stepWanted(L([{ id: "b", title: "Follow-up", status: "open" }, { id: "c", title: "Slack post", status: "waiting", waiting: "their go" }])).go, false)
  assert.deepEqual(stepWanted(L([{ id: "b", title: "B", status: "open" }, { id: "c", title: "C", status: "working" }], "b")), { go: true, next: "B" })
})

test("after a build, an ask waiting on that build goes on; nothing left stays quiet", () => {
  const l = L([{ id: "a", title: "Enquiries app", status: "waiting", waiting: "app card answers" }, { id: "b", title: "Follow-up AI agent", status: "parked" }])
  assert.equal(stepWanted(l, "cut").go, false)
  assert.deepEqual(stepWanted(l, "built"), { go: true, next: "Follow-up AI agent" })
  assert.equal(stepWanted(L([{ id: "a", title: "A", status: "done" }]), "built").go, false)
})

test("at most MAX_STEPS steps, within STEPS_FOR of the person's last message; Stop ends the chain", () => {
  const chat = "chief-test-steps01"
  assert.equal(takeStep(chat, open).go, false, "no message from the person since start: no steps")
  personSpoke(chat, 1_000)
  for (let i = 0; i < MAX_STEPS; i++) assert.equal(takeStep(chat, open, "cut", 2_000).go, true)
  assert.equal(takeStep(chat, open, "cut", 2_000).go, false)
  personSpoke(chat, 1_000)
  assert.equal(takeStep(chat, open, "cut", 1_000 + STEPS_FOR + 1).go, false, "too long after their message")
  assert.equal(takeStep(chat, open, "cut", 2_000).go, true)
  endSteps(chat)
  assert.equal(takeStep(chat, open, "cut", 2_000).go, false, "Stop ends it")
  // a step that is not wanted is not counted
  personSpoke(chat, 1_000)
  for (let i = 0; i < MAX_STEPS + 2; i++) takeStep(chat, L([]), "cut", 2_000)
  assert.equal(takeStep(chat, open, "cut", 2_000).go, true)
})

test("one step at a time per chat", () => {
  const chat = "chief-test-steps02"
  personSpoke(chat)
  stepStarted(chat, "run-step-a1b2c3d4")
  assert.equal(takeStep(chat, open).go, false)
  stepEnded(chat, "run-step-other123")
  assert.equal(takeStep(chat, open).go, false, "another run's end leaves it")
  stepEnded(chat, "run-step-a1b2c3d4")
  assert.equal(takeStep(chat, open).go, true)
})

test("the server decides the cause: built only when a plan turned built since its last look", () => {
  const chat = "chief-test-steps03"
  assert.equal(causeOf(chat, 0), "cut", "no baseline yet")
  noteBuilt(chat, 1)
  assert.equal(causeOf(chat, 1), "cut", "nothing new built")
  assert.equal(causeOf(chat, 2), "built")
  assert.equal(causeOf(chat, 2), "cut", "counted once")
})

test("a step's words are ours, fixed, with no titles", () => {
  for (const w of Object.values(STEP_WORDS)) assert.ok(isStep(w))
  assert.ok(!isStep("carry on with it"))
})

test("the built step tells Captain to report the check first, in fixed words", () => {
  assert.match(STEP_WORDS.built, /^\[carry on\] A plan was built\. First, in one line, say what was built and, only when its line in This chat so far has a check, how it went/)
  assert.match(STEP_WORDS.built, /a draft is not live/)
})

test("the built step tells Captain to report the check first, in fixed words", () => {
  assert.match(STEP_WORDS.built, /^\[carry on\] A plan was built\. First, in one line, say what was built and, only when its line in This chat so far has a check, how it went/)
  assert.match(STEP_WORDS.built, /a draft is not live/)
})

// D348 (cost step B): a build with nothing else for Captain is said by our server, no Captain turn.
test("a quiet build: something new, no failed check, and no more open asks than the pieces just built", async () => {
  const { quietBuilt } = await import("./steps")
  const app = { key: "app:Leads", name: "Leads", failed: false, draft: false, screen: "/agents/a1" }
  const one = L([{ id: "a", title: "Leads app", status: "waiting", waiting: "Build it" }, { id: "z", title: "Old", status: "done" }])
  assert.deepEqual(quietBuilt(one, [app]), { quiet: true })
  assert.deepEqual(quietBuilt(L([]), [app]), { quiet: true }, "no ledger at all: nothing else to do")
  assert.equal(quietBuilt(one, []).quiet, false, "nothing new was built: Captain decides, as before")
  assert.deepEqual(quietBuilt(one, [{ ...app, failed: true }]), { quiet: false, why: "a check failed" })
  assert.deepEqual(quietBuilt(L([{ id: "a", title: "Leads app", status: "working" }, { id: "b", title: "Follow-up AI agent", status: "parked" }]), [app]), { quiet: false, why: "more left to do" }, "a whole solution's next piece")
  assert.deepEqual(quietBuilt(L([{ id: "a", title: "Leads app", status: "working" }, { id: "q", title: "Which channel?", status: "waiting", waiting: "their answer" }]), [app]), { quiet: false, why: "more left to do" }, "a question still open")
})

test("the quiet line comes from records only: name, draft, check; one line, cut short", async () => {
  const { builtLine } = await import("./steps")
  assert.equal(builtLine({ key: "k", name: "Leads", failed: false, draft: false }), "Leads is built.")
  assert.equal(builtLine({ key: "k", name: "Invoice chaser", failed: false, draft: true, words: "it read 3 invoices and would have sent 1 reminder." }),
    "Invoice chaser is built as a draft: it stays off until you tap Make it live on its screen. Its check: it read 3 invoices and would have sent 1 reminder.")
  assert.equal(builtLine({ key: "k", name: "A \"quoted\"\n`name` [x]", failed: false, draft: false }), "A quoted name x is built.")
  assert.ok(builtLine({ key: "k", name: "N", failed: false, draft: true, words: "w".repeat(400) }).length <= 300)
})

test("P175: a built plan is a draft from its own state, even with no check (a later part of a system)", async () => {
  const { draftPlan, builtLine } = await import("./steps")
  assert.equal(draftPlan({ state: "draft" }), true)
  assert.equal(draftPlan({ state: "draft", check: { state: "live" } }), true, "its own state wins")
  assert.equal(draftPlan({ state: "live" }), false)
  assert.equal(draftPlan({ check: { state: "draft" } }), true, "the check only as a fallback")
  assert.equal(draftPlan({}), false)
  // both parts of a system get the same full wording, each once
  const lines = ["Log leave requests", "Notify leave decisions"].map(name => builtLine({ key: name, name, failed: false, draft: draftPlan({ state: "draft" }) }))
  for (const l of lines) assert.match(l, /is built as a draft: it stays off until you tap Make it live on its screen\.$/)
  assert.equal(new Set(lines).size, 2)
})
