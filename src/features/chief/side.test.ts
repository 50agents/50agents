import { describe, test } from "node:test"
import assert from "node:assert/strict"
import { SETTLE_MS, doneSideOf, reopenAt, settling, sideKey, sideOf } from "./side"

const plan = { type: "agent_plan", props: { id: "p1" } }
const other = { type: "app_plan", props: { id: "a1" } }
const none = new Set<string>()
describe("side", () => {
  test("a phone never splits", () => assert.equal(sideOf({ phone: true, building: plan, latest: plan, kept: plan, closed: none }), null))
  test("the open build comes first", () => assert.equal(sideOf({ phone: false, building: plan, latest: other, kept: null, closed: none }), plan))
  test("a finished build stays when nothing newer has a Canvas", () => assert.equal(sideOf({ phone: false, building: null, latest: null, kept: plan, closed: none }), plan))
  test("a newer answer's own Canvas wins over the kept build", () => assert.equal(sideOf({ phone: false, building: null, latest: other, kept: plan, closed: none }), other))
  test("a closed panel stays closed; the next one shows", () => {
    assert.equal(sideOf({ phone: false, building: null, latest: null, kept: plan, closed: new Set([sideKey(plan)]) }), null)
    assert.equal(sideOf({ phone: false, building: plan, latest: other, kept: null, closed: new Set([sideKey(plan)]) }), other)
  })
  test("nothing to show: no panel", () => assert.equal(sideOf({ phone: false, building: null, latest: null, kept: null, closed: none }), null))
})

describe("the Done card's panel line (P146)", () => {
  const none = new Set<string>()
  test("after a reload the panel shows the plan from the latest answer: still 'open on the right'", () => {
    // the live case: no kept build on this screen, the panel's first choice is the plan answered before the Done card
    assert.equal(doneSideOf({ shown: plan, first: plan, firstIsNewer: false, closed: none }), "shown")
  })
  test("closed by the person: Show on the right", () => assert.equal(doneSideOf({ shown: null, first: plan, firstIsNewer: false, closed: new Set([sideKey(plan)]) }), "closed"))
  test("reopened: shown again", () => assert.equal(doneSideOf({ shown: plan, first: plan, firstIsNewer: false, closed: none }), "shown"))
  test("a phone has no panel: nothing said", () => assert.equal(doneSideOf({ shown: null, first: null, firstIsNewer: false, closed: none }), null))
  test("a newer answer's own panel is about something else: nothing said", () => assert.equal(doneSideOf({ shown: other, first: other, firstIsNewer: true, closed: none }), null))
})

describe("the way back to a closed panel (P147)", () => {
  const W = (s: string) => (s.includes("p1") ? [plan] : s.includes("a1") ? [other] : [])
  const answers = ["p1", null, "a1", null]
  test("a plan card whose panel was closed gets Show on the right", () =>
    assert.equal(reopenAt({ answers, first: plan, closed: new Set([sideKey(plan)]), doneSide: null, widgetsOf: W }), 0))
  test("the newest card holding it, when it shows twice", () =>
    assert.equal(reopenAt({ answers: ["p1", "p1"], first: plan, closed: new Set([sideKey(plan)]), doneSide: null, widgetsOf: W }), 1))
  test("nothing closed: no extra button", () => assert.equal(reopenAt({ answers, first: plan, closed: new Set(), doneSide: null, widgetsOf: W }), -1))
  test("the Done card already offers it: one button only", () =>
    assert.equal(reopenAt({ answers, first: plan, closed: new Set([sideKey(plan)]), doneSide: "closed", widgetsOf: W }), -1))
  test("a phone (no panel to go back to): nothing", () => assert.equal(reopenAt({ answers, first: null, closed: new Set([sideKey(plan)]), doneSide: null, widgetsOf: W }), -1))
})

describe("a chat that just opened stays on its newest message (P148)", () => {
  test("cards growing in the first seconds keep it at the end", () => assert.equal(settling(1000, 0, false), true))
  test("not once the person scrolled", () => assert.equal(settling(1000, 0, true), false))
  test("not after the settle time", () => assert.equal(settling(SETTLE_MS + 1, 0, false), false))
  test("not before the chat has opened", () => assert.equal(settling(10, null, false), false))
})
