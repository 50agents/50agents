// The builder has no web browser: viaSocket's browser sign-in answers are detours, never plans, and their links never show.
// The links here are made up in the shape of the live ones (27 Nov); no real token.
import { it } from "node:test"
import assert from "node:assert/strict"
import { DETOUR_WORDS, isBrowserDetour, MAX_DETOURS, NO_BROWSER, noLinks } from "./browser"

it("isBrowserDetour: the two live shapes are detours; a normal turn, an email with links and an empty answer are not", () => {
  assert.equal(isBrowserDetour('{"say":"Please sign in to viaSocket [here](https://example.test/login?t=abc)","calls":[]}'), true)
  assert.equal(isBrowserDetour("Please log in at https://api.gtwy.ai/browser/live/abc123?token=xyz"), true)
  assert.equal(isBrowserDetour("PLEASE SIGN IN TO VIASOCKET"), true)
  assert.equal(isBrowserDetour('{"say":"Reading what Gmail needs","calls":[{"tool":"read_action","args":{"app":"gmail"}}]}'), false)
  assert.equal(isBrowserDetour('{"say":"Testing it","calls":[{"tool":"write_plan","args":{"plan":{"note":"see https://github.com/acme/repo/pull/12"}}}]}'), false)
  assert.equal(isBrowserDetour(""), false)
})

it("noLinks: markdown links keep their words, bare links go, other words stay", () => {
  assert.equal(noLinks("Please sign in to viaSocket [here](https://example.test/login?t=abc)"), "Please sign in to viaSocket here")
  assert.equal(noLinks("Please log in at https://api.gtwy.ai/browser/live/abc?token=xyz now"), "Please log in at [link removed] now")
  assert.equal(noLinks("No link here."), "No link here.")
  assert.ok(!/token|https?:/.test(noLinks("a https://x.test/?token=1 b [c](https://y.test/?token=2)")))
})

it("the words: plain, no link, no em dash; at least one retry before stopping", () => {
  for (const w of [NO_BROWSER, DETOUR_WORDS]) { assert.ok(!/https?:|—/.test(w)); assert.ok(w.length > 20) }
  assert.ok(MAX_DETOURS >= 1)
})
