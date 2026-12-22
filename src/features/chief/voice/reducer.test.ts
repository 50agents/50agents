import { describe, test } from "node:test"
import assert from "node:assert/strict"
import { addWords, IDLE, voiceReducer as r, type VoiceEvent, type VoiceState, wordsOf } from "./reducer"

const run = (events: VoiceEvent[], from: VoiceState = IDLE) => events.reduce(r, from)

describe("voice box order", () => {
  test("a tap asks for the microphone; nothing shows as recorded until it is granted", () => {
    assert.deepEqual(run([{ type: "tap" }]), { kind: "asking" })
    assert.deepEqual(run([{ type: "tap" }, { type: "heard", words: "x", interim: "" }]), { kind: "asking" }) // words before the microphone are ignored
    assert.deepEqual(run([{ type: "tap" }, { type: "done" }]), { kind: "asking" }) // Done is not there to press yet
  })
  test("granted records, words arrive, Done closes it", () => {
    const rec = run([{ type: "tap" }, { type: "granted" }, { type: "heard", words: "hello there", interim: "how" }])
    assert.deepEqual(rec, { kind: "recording", words: "hello there", interim: "how" })
    assert.equal(wordsOf(rec as never), "hello there how")
    assert.deepEqual(r(rec, { type: "done" }), { kind: "finishing", writing: false })
    assert.deepEqual(r({ kind: "finishing", writing: false }, { type: "finished" }), IDLE)
  })
  test("no words caught: Done writes the recording out first", () => {
    assert.deepEqual(run([{ type: "tap" }, { type: "granted" }, { type: "done" }]), { kind: "finishing", writing: true })
    assert.deepEqual(run([{ type: "tap" }, { type: "granted" }, { type: "heard", words: "  ", interim: " " }, { type: "done" }]), { kind: "finishing", writing: true })
  })
  test("refused says so, and a tap tries again", () => {
    const refused = run([{ type: "tap" }, { type: "denied" }])
    assert.deepEqual(refused, { kind: "refused" })
    assert.deepEqual(r(refused, { type: "tap" }), { kind: "asking" })
    assert.deepEqual(r(refused, { type: "dismiss" }), IDLE)
  })
  test("no words from the browser or the device: nothing is kept, the person is told, a tap tries again", () => {
    const fin: VoiceState = { kind: "finishing", writing: true }
    const e = r(fin, { type: "empty" })
    assert.deepEqual(e, { kind: "empty" })
    assert.deepEqual(r(e, { type: "tap" }), { kind: "asking" })
    assert.deepEqual(r(e, { type: "dismiss" }), IDLE)
    assert.deepEqual(r(IDLE, { type: "empty" }), IDLE) // only a recording being finished can come back empty
  })
  test("Cancel keeps nothing, from every step", () => {
    for (const s of [{ kind: "asking" }, { kind: "refused" }, { kind: "empty" }, { kind: "recording", words: "a", interim: "" }, { kind: "finishing", writing: true }] as VoiceState[]) assert.deepEqual(r(s, { type: "cancel" }), IDLE)
    assert.deepEqual(r(IDLE, { type: "cancel" }), IDLE)
  })
  test("events out of order change nothing", () => {
    assert.deepEqual(r(IDLE, { type: "granted" }), IDLE)
    assert.deepEqual(r(IDLE, { type: "done" }), IDLE)
    assert.deepEqual(r(IDLE, { type: "finished" }), IDLE)
    const fin: VoiceState = { kind: "finishing", writing: true }
    assert.deepEqual(r(fin, { type: "tap" }), fin) // no second take while one is being written out
    assert.deepEqual(r(fin, { type: "heard", words: "late", interim: "" }), fin)
  })
  test("Done adds the words after what is typed, never over it", () => {
    assert.equal(addWords("", "buy milk"), "buy milk")
    assert.equal(addWords("Remind me to ", "buy milk"), "Remind me to buy milk")
    assert.equal(addWords("typed", "   "), "typed")
  })
})
