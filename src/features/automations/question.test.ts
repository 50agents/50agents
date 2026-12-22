// The builder's question in words shows on the plan card also after the set-up cards were answered (live test, 29 Nov).
import { it } from "node:test"
import assert from "node:assert/strict"
const { cardState, questionShows, questionText } = await import("./question")

it("a question shows with no cards, or with cards already answered; never while cards wait or are coming", () => {
  const base = { asking: true, open: true, cardsComing: false }
  assert.equal(questionShows({ ...base, setup: null }), true)
  assert.equal(questionShows({ ...base, setup: { answers: { "0": {} } } }), true, "the live test's case")
  assert.equal(questionShows({ ...base, setup: { answers: null } }), false, "cards still wait: the cards show instead")
  assert.equal(questionShows({ ...base, cardsComing: true, setup: null }), false)
  assert.equal(questionShows({ ...base, open: false, setup: null }), false)
  assert.equal(questionShows({ ...base, asking: false, setup: null }), false)
})

it("a question after the answered cards shows: the manager's live state (asking, answered, tests 1, a question)", () => {
  const fresh = { state: "asking", question: "The form sample has no answers. Could you submit a test leave request?\n- I sent a test entry, carry on\n- Use a made-up entry", setup: { answers: { "0": {} } } }
  const c = cardState(fresh, "asking")
  assert.equal(c.working, false, "not read as working")
  assert.equal(c.asking, true)
  assert.equal(questionShows({ asking: c.asking, open: true, cardsComing: false, setup: fresh.setup }), true)
  assert.match(questionText(fresh, null), /test leave request/)
})

it("cards just answered, before the server reads working: still working, no question", () => {
  const c = cardState({ state: "asking", question: null, setup: { answers: { "0": {} } } }, "asking")
  assert.equal(c.working, true)
  assert.equal(c.asking, false)
})

it("the fresh state wins over Agents' copy; with nothing fresh, Agents' copy is used", () => {
  assert.equal(cardState({ state: "working", question: null, setup: null }, "asking").working, true)
  assert.deepEqual(cardState(null, "asking"), { state: "asking", working: false, asking: true })
  assert.equal(questionText(null, "Which app?"), "Which app?")
  assert.equal(questionText({ question: "Fresh?" }, "Old?"), "Fresh?")
})
