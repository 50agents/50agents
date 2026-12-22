import { describe, test } from "node:test"
import assert from "node:assert/strict"
import { forAI, voiceIdsOf } from "./voice-send"

const V = "f-9526fd04-5feb-41bb-bed6-c6d5f653def5", F = "f-11111111-2222-3333-4444-555555555555"
describe("a voice note goes as its words", () => {
  test("its recording is not attached to the AI call, other files are", () => {
    const m = `[Voice note: ${V}]\n\nremind me to send the invoice\n\n[Attached file: leads.pdf]`
    assert.deepEqual([...voiceIdsOf(m)], [V])
    assert.deepEqual(forAI(m, [V, F]), { files: [F], wordless: false })
  })
  test("a voice note with words is not wordless", () => assert.equal(forAI(`[Voice note: ${V}]\n\nhello there`, [V]).wordless, false))
  test("a voice note with no words, alone or with only a file chip, is wordless", () => {
    assert.equal(forAI(`[Voice note: ${V}]`, [V]).wordless, true)
    assert.equal(forAI(`[Voice note: ${V}]\n\n[Attached file: a.pdf]`, [V, F]).wordless, true)
  })
  test("an ordinary message, or one that only mentions a voice note in a sentence, is untouched", () => {
    assert.deepEqual(forAI("just words", [F]), { files: [F], wordless: false })
    assert.deepEqual(forAI(`I sent [Voice note: ${V}] earlier`, [V]), { files: [V], wordless: false }) // only a line of its own is a label
    assert.equal(forAI("", []).wordless, false)
  })
  test("a text file's fenced block counts as content, not as words to send alone", () => {
    assert.equal(forAI(`[Voice note: ${V}]\n\n\`\`\`file a.csv\nx,y\n\`\`\``, [V]).wordless, true)
  })
  test("a label with no id (an older note) still counts as a voice note", () => assert.equal(forAI("[Voice note]", []).wordless, true))
})
