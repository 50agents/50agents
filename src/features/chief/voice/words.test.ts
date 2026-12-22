import { describe, test } from "node:test"
import assert from "node:assert/strict"
import { judge, scriptsOf, usable } from "./words"

describe("on-device words made safe", () => {
  test("plain English and romanized Hinglish pass", () => {
    assert.equal(usable(" Remind me to send the invoice to Priya tomorrow morning. ", "en"), "Remind me to send the invoice to Priya tomorrow morning.")
    assert.equal(usable("Subek Pya ko invoice Bhejnika Reminder Lagao", "hi"), "Subek Pya ko invoice Bhejnika Reminder Lagao")
  })
  test("Devanagari Hindi passes when it is Hindi", () => assert.equal(usable("कल सुबह प्रिया को इनवॉइस भेजो", "hi"), "कल सुबह प्रिया को इनवॉइस भेजो"))
  test("silence's habits come out as nothing", () => {
    for (const t of ["", "  ", "[BLANK_AUDIO]", "(music)", "♪♪", "you", "You", "Thank you.", "Thanks for watching.", "..."]) assert.equal(usable(t, "en"), "", JSON.stringify(t))
  })
  test("Urdu or Tamil letters, which the base model writes for Hindi, are not used", () => {
    assert.equal(usable("سبیک پیا کو بھیجنے کا", "hi"), "")
    assert.equal(usable("சுبھیک் பியாக کو இன்வோய்ச்", "hi"), "")
    assert.equal(usable("Subek ko ان்வோஸ் reminder", "hi"), "")
  })
  test("two scripts in one line, or Devanagari where English was heard, are not used", () => {
    assert.equal(usable("अगर सुबेट Priya को bhejo", "hi"), "")
    assert.equal(usable("अगर सुबेट को", "en"), "")
  })
  test("a Hindi line with a few English product words is fine", () => assert.equal(usable("कल Gmail पर invoice भेजो", "hi"), "कल Gmail पर invoice भेजो"))
  test("a dropped text says why, in a reason the crash log can keep", () => {
    assert.deepEqual(judge("", "en"), { text: "", why: "empty" })
    assert.equal(judge("[BLANK_AUDIO]", "en").why, "silence habit")
    assert.equal(judge("سبیک پیا", "hi").why, "wrong script")
    assert.equal(judge("अगर सुबेट Priya को", "hi").why, "mixed scripts")
    assert.equal(judge("अगर सुबेट को", "en").why, "devanagari for english")
    assert.deepEqual(judge("hello there", "en"), { text: "hello there" })
  })
  test("scripts are counted, never kept as words", () => assert.deepEqual(scriptsOf("Subek ko ان்வோ 12"), { latin: 7, arabic: 2, tamil: 3 }))
})
