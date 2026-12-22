import { test } from "node:test"
import assert from "node:assert/strict"
import { openState, OPEN_WORDS, SLOW_MS } from "./open-state"

test("a loading build says opening, then slow", () => {
  assert.equal(openState({ isError: false }, 0), "opening")
  assert.equal(openState({ isError: false }, SLOW_MS - 1), "opening")
  assert.equal(openState({ isError: false }, SLOW_MS), "slow")
})
test("a paused fetch (phone offline) is slow at once, never opening for good", () => {
  assert.equal(openState({ isError: false, isPaused: true }, 0), "slow")
})
test("the server's 404 for a deleted or rebuilt build says gone", () => {
  assert.equal(openState({ isError: true, error: new Error("That build is gone.") }, 0), "gone")
  assert.match(OPEN_WORDS.gone, /gone/)
})
test("any other error says it could not be loaded", () => {
  assert.equal(openState({ isError: true, error: new Error("Request failed (500)") }, 0), "failed")
  assert.equal(openState({ isError: true }, 0), "failed")
})
test("no state says Opening build mode except opening", () => {
  for (const k of Object.keys(OPEN_WORDS) as (keyof typeof OPEN_WORDS)[]) assert.equal(/Opening/.test(OPEN_WORDS[k]), k === "opening")
})
