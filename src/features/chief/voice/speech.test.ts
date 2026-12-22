import { describe, test } from "node:test"
import assert from "node:assert/strict"
import { liveFailedBefore, markLive, recognitionLang } from "./speech"

describe("recognition language", () => {
  test("a browser in Hindi listens in Hindi", () => { assert.equal(recognitionLang(["hi"]), "hi-IN"); assert.equal(recognitionLang(["hi-IN", "en"]), "hi-IN") })
  test("any other India locale listens in en-IN, which also takes Hinglish", () => { for (const l of ["en-IN", "ta-IN", "gu-IN", "mr_IN"]) assert.equal(recognitionLang([l]), "en-IN", l) })
  test("everything else is the browser's own language", () => { assert.equal(recognitionLang(["en-US"]), "en-US"); assert.equal(recognitionLang(["de-DE", "en"]), "de-DE"); assert.equal(recognitionLang(["en-GB"]), "en-GB") })
  test("no language says English", () => { assert.equal(recognitionLang([]), "en-US"); assert.equal(recognitionLang([" "]), "en-US") })
  test("only the first language counts: a browser in English with Hindi second still listens in English", () => assert.equal(recognitionLang(["en-US", "hi"]), "en-US"))
  test("a browser whose own words failed is remembered, and forgiven once they work", () => {
    const m = new Map<string, string>(), store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }
    assert.equal(liveFailedBefore(store), false)
    markLive(store, false); assert.equal(liveFailedBefore(store), true)
    markLive(store, true); assert.equal(liveFailedBefore(store), false)
    assert.equal(liveFailedBefore({ getItem() { throw new Error("blocked") }, setItem() {}, removeItem() {} }), false)
  })
})
