// The sign-in page's legal line: only a copy's own privacy policy, never 50agents.com's on someone else's server.
import { test } from "node:test"
import assert from "node:assert/strict"
import { privacy, signInPage } from "./signin-page"

test("no privacy policy set: no legal line and no link to 50agents.com", () => {
  assert.equal(privacy(""), "")
  const page = signInPage("block-ref")
  assert.doesNotMatch(page, /50agents\.com\/help\/privacy-policy/)
  assert.doesNotMatch(page, /<p class="legal">/)
})

test("a privacy policy set: linked under the card, escaped", () => {
  const line = privacy("https://example.com/privacy?a=1&b=2")
  assert.match(line, /By continuing you agree to our <a href="https:\/\/example\.com\/privacy\?a=1&#38;b=2"/)
})
