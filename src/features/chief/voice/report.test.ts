import { describe, test } from "node:test"
import assert from "node:assert/strict"
import { entryOf, whoAmI } from "./report"

const chrome = { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36", language: "en-IN", onLine: true, hardwareConcurrency: 8,
  userAgentData: { brands: [{ brand: "Not_A Brand", version: "8" }, { brand: "Chromium", version: "120" }, { brand: "Google Chrome", version: "120" }], platform: "macOS", mobile: false } }

describe("voice report", () => {
  test("the brand comes from the browser's own brands, without the placeholder one", () => {
    const w = whoAmI(chrome)
    assert.equal(w.brand, "Chromium/120 Google Chrome/120"); assert.equal(w.platform, "macOS"); assert.equal(w.mobile, false); assert.equal(w.locale, "en-IN")
  })
  test("a browser without userAgentData is named by its user agent, cut short, and found mobile by it", () => {
    const w = whoAmI({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1", language: "hi", onLine: false })
    assert.match(w.brand, /Safari/); assert.ok(w.brand.length <= 120); assert.equal(w.mobile, true); assert.equal(w.platform, "iOS"); assert.equal(w.online, false)
  })
  test("an entry is the report and who sent it, and fits 2 KB however long the message", () => {
    const e = entryOf({ step: "model", code: "load failed", message: "x".repeat(5000), last: "download model.onnx", loadMs: null }, chrome)
    assert.equal(e.step, "model"); assert.equal(e.brand, "Chromium/120 Google Chrome/120")
    assert.ok(JSON.stringify(e).length <= 2048); assert.ok(String(e.message).length <= 200)
  })
  test("only shapes: the report type has no field for words", () => {
    const e = entryOf({ step: "words", code: "wrong script", language: "hi", chars: 24, scripts: { arabic: 18, tamil: 6 } }, chrome)
    assert.deepEqual(Object.keys(e).sort().filter(k => /text|words|said|heard/.test(k)), [])
  })
})
