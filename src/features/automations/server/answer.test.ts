import { it } from "node:test"
import assert from "node:assert/strict"
import { meaningOf, OUT_OF_CREDITS, refusalOf } from "./answer"

it("Approve sends, Dismiss does nothing (Needs you writes its receipt), anything else is a decline", () => {
  assert.equal(meaningOf("approve"), "send")
  assert.equal(meaningOf("dismissed"), "dismissed")
  assert.equal(meaningOf("decline"), "declined")
  assert.equal(meaningOf("something new"), "declined")
})

it("at 0 credits an approval is refused with the card's words; Decline and Dismiss still go through", () => {
  assert.equal(refusalOf("send", "Out of credits: add the plan"), OUT_OF_CREDITS)
  assert.equal(refusalOf("send", null), null)
  assert.equal(refusalOf("declined", "Out of credits: add the plan"), null)
  assert.equal(refusalOf("dismissed", "Out of credits: add the plan"), null)
})
