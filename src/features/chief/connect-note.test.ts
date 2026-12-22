// small-fixes-1208 (8 Dec, chat chief-mx752zfppbbng1): a Connect on an automation's set-up card sent "[app note] X is connected
// now", Captain drafted again (69 credits) and the cards were asked again. That card carries itself on, so no app note.
import { test } from "node:test"
import assert from "node:assert/strict"
import { asksStill, connectIsQuiet } from "./connect-note"

const plan = 'Here is the plan.\n```widget\n{"type": "agent_plan", "props": {"id": "draft-abc123"}}\n```'
const connectCard = 'Connect Slack first.\n```widget\n{"type": "connect", "props": {"app": "slack"}}\n```'

test("a connect from an automation's set-up card is quiet, wherever its plan card is", () => {
  assert.equal(connectIsQuiet(plan, true), true)
  assert.equal(connectIsQuiet("Anything else?", true), true)
})
test("a plain Connect card still carries the chat on (C5: the app note starts draft_agent)", () => {
  assert.equal(connectIsQuiet(connectCard), false)
  assert.equal(connectIsQuiet(connectCard, false), false)
  // an AI agent's plan card never calls this (its own button), and a plan in the answer alone does not silence a card's connect
  assert.equal(connectIsQuiet(`${plan}\n${connectCard}`), false)
})
test("an answer that still asks stays quiet, as before", () => {
  for (const t of ["form", "choices", "confirm", "app_build"]) {
    const a = `\`\`\`widget\n{"type": "${t}", "props": {}}\n\`\`\``
    assert.equal(asksStill(a), true); assert.equal(connectIsQuiet(a), true)
  }
})
