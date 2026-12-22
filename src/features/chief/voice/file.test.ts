import { describe, test } from "node:test"
import assert from "node:assert/strict"
import { needsWords, pickType, voiceFile, voiceParts } from "./file"

describe("voice file", () => {
  test("a codec suffix is cut, so the type is always bare", () => {
    assert.deepEqual(voiceParts("audio/webm;codecs=opus"), { type: "audio/webm", ext: "webm" })
    assert.deepEqual(voiceParts("AUDIO/WEBM; codecs=opus"), { type: "audio/webm", ext: "webm" })
  })
  test("an empty or non-audio recorder type falls back to the chunk's, then to webm", () => {
    assert.deepEqual(voiceParts("", "audio/webm;codecs=opus"), { type: "audio/webm", ext: "webm" })
    assert.deepEqual(voiceParts("", ""), { type: "audio/webm", ext: "webm" })
    assert.deepEqual(voiceParts("video/webm", ""), { type: "audio/webm", ext: "webm" })
  })
  test("Safari's mp4 is named m4a, ogg and mp3 keep their own extension", () => {
    assert.deepEqual(voiceParts("audio/mp4"), { type: "audio/mp4", ext: "m4a" })
    assert.deepEqual(voiceParts("audio/ogg;codecs=opus"), { type: "audio/ogg", ext: "ogg" })
    assert.deepEqual(voiceParts("audio/mpeg"), { type: "audio/mpeg", ext: "mp3" })
  })
  test("the recorder type asked for is the first supported", () => {
    assert.equal(pickType(t => t === "audio/mp4"), "audio/mp4")
    assert.equal(pickType(() => true), "audio/webm")
    assert.equal(pickType(() => false), "")
  })
  test("the File always has a bare audio type and a matching name; nothing recorded makes no File", () => {
    const f = voiceFile([new Blob(["abc"], { type: "audio/webm;codecs=opus" })], "")!
    assert.equal(f.type, "audio/webm"); assert.equal(f.name, "Voice note.webm"); assert.equal(f.size, 3)
    assert.equal(voiceFile([], "audio/webm"), null)
    assert.equal(voiceFile([new Blob([])], "audio/webm"), null)
  })
  test("a recording with no words waits for the person's words", () => {
    assert.equal(needsWords({}, ""), true)
    assert.equal(needsWords({}, "  "), true)
    assert.equal(needsWords({}, "hi"), false)
    assert.equal(needsWords(null, ""), false) // no recording: an ordinary message
  })
})
