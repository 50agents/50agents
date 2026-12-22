import { describe, test } from "node:test"
import assert from "node:assert/strict"
import { goesShort } from "./short"

// P144 (30 Nov, live, chief-mx2th2bgfo1kzh): an automation plan ("Log new emails", Gmail to Sheets) waited on a set-up pick
// that its own card in the chat holds; X2b's short card hid it while the panel said "One pick waits on you, in the chat".
const open = { beside: true, open: true, building: false, holdsAsk: false }
describe("short plan cards (X2b)", () => {
  test("the live case: a card whose own body holds a pick never goes short", () => {
    assert.equal(goesShort({ ...open, holdsAsk: true }), false)
  })
  test("an open plan with nothing waiting in what is hidden goes short beside its panel", () => {
    assert.equal(goesShort(open), true)
  })
  test("not beside its panel: full", () => assert.equal(goesShort({ ...open, beside: false }), false))
  test("being built or no longer open: full", () => {
    assert.equal(goesShort({ ...open, building: true }), false)
    assert.equal(goesShort({ ...open, open: false }), false)
  })
})
