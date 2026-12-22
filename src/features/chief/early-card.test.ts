import { test } from "node:test"
import assert from "node:assert/strict"
import { earlyCard } from "./early-card"

const answer = (show: string) => ({ content: JSON.stringify({ session: "build-1", show, say: "Show the widget in show exactly as given" }) })
const card = (type: string) => "```widget\n" + JSON.stringify({ type, props: { id: "build-1" } }) + "\n```"

test("build_app's card is taken from its answer while Captain works", () => {
  assert.equal(earlyCard([answer(card("app_build"))]), card("app_build"))
})
test("other widgets, answers without show, and text that is not JSON are left for the answer", () => {
  assert.equal(earlyCard([answer(card("agent_plan"))]), undefined)
  assert.equal(earlyCard([{ content: JSON.stringify({ ok: true }) }, { content: "plain words" }, {}]), undefined)
  assert.equal(earlyCard(undefined), undefined)
})
