import { test } from "node:test"
import assert from "node:assert/strict"
import { drawsCard, latestCards } from "./card-once"

const card = (id: string, type = "app_build") => `A couple of quick questions.\n\n\`\`\`widget\n{"type": "${type}", "props": {"id": "${id}"}}\n\`\`\``

test("the same live card in two answers draws only in the latest (apps 1d-1 live check)", () => {
  const msgs = [card("build-1"), null, card("build-1")]
  const last = latestCards(msgs)
  const w = { type: "app_build", props: { id: "build-1" } }
  assert.equal(drawsCard(last, 0, w), false)
  assert.equal(drawsCard(last, 2, w), true)
})

test("different cards, or the same type with other props, each draw", () => {
  const msgs = [card("build-1"), card("build-2"), card("build-1", "app_plan")]
  const last = latestCards(msgs)
  assert.equal(drawsCard(last, 0, { type: "app_build", props: { id: "build-1" } }), true)
  assert.equal(drawsCard(last, 1, { type: "app_build", props: { id: "build-2" } }), true)
  assert.equal(drawsCard(last, 2, { type: "app_plan", props: { id: "build-1" } }), true)
})

test("a message with no widget or a broken one changes nothing", () => {
  const last = latestCards(["just words", "```widget\n{broken\n```", null])
  assert.equal(last.size, 0)
})
