import { describe, test } from "node:test"
import assert from "node:assert/strict"
import { chooseModel, MODEL_FILES, MODELS, shouldPrefetch } from "./model"

describe("which Whisper this device loads", () => {
  test("base everywhere: small was measured and is not clearly better for its cost (15 to 32 s to words, 259 MB)", () => {
    for (const d of [{}, { mobile: true }, { width: 1440, memGb: 16, cores: 10 }, { mobile: false, width: 820 }]) assert.equal(chooseModel(d), "base")
  })
  test("the override picks either model and ignores anything else", () => {
    assert.equal(chooseModel({ mobile: true }, "small"), "small")
    assert.equal(chooseModel({ width: 1440 }, "base"), "base")
    assert.equal(chooseModel({ width: 1440 }, "huge"), "base")
    assert.equal(chooseModel({ width: 1440 }, null), "base")
  })
  test("both are multilingual onnx-community Whisper models", () => { for (const m of Object.values(MODELS)) assert.match(m, /^onnx-community\/whisper-(base|small)$/) })
  test("the model is fetched quietly in the background on a desktop that will need it", () => {
    assert.equal(shouldPrefetch({ mobile: false, width: 1440, online: true, hasCache: true, needed: true }), true)
    assert.equal(shouldPrefetch({ width: 1280, needed: true }), true)
  })
  test("never where the browser's own words work (Chrome, Edge, Safari): they would download it for nothing", () => {
    assert.equal(shouldPrefetch({ mobile: false, width: 1440, online: true, hasCache: true, needed: false }), false)
    assert.equal(shouldPrefetch({ mobile: false, width: 1440, online: true, hasCache: true }), false) // not said to be needed: not fetched
  })
  test("never on a phone or tablet, a narrow screen, with data saver on, on 2g or 3g, offline, or with no browser cache", () => {
    assert.equal(shouldPrefetch({ mobile: true, width: 1440, needed: true }), false)
    assert.equal(shouldPrefetch({ width: 820, needed: true }), false)
    assert.equal(shouldPrefetch({ width: 1440, saveData: true, needed: true }), false)
    for (const t of ["slow-2g", "2g", "3g"]) assert.equal(shouldPrefetch({ width: 1440, effectiveType: t, needed: true }), false, t)
    assert.equal(shouldPrefetch({ width: 1440, effectiveType: "4g", needed: true }), true)
    assert.equal(shouldPrefetch({ width: 1440, online: false, needed: true }), false)
    assert.equal(shouldPrefetch({ width: 1440, hasCache: false, needed: true }), false)
    assert.equal(shouldPrefetch({}), false)
  })
  test("the model's files are the config, the tokenizer and the two int8 networks", () => {
    assert.equal(MODEL_FILES.length, 7); assert.ok(MODEL_FILES.every(f => !f.startsWith("/") && !f.includes("..")))
  })
})
