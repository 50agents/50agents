import { test } from "node:test"
import assert from "node:assert/strict"
import { closedWords } from "./closed"

const w = (iso: string) => "today 13:57"
test("a card its feature closed says who closed it and why, never 'You chose'", () => {
  assert.equal(closedWords({ answer: { _note: "A newer version of the tool replaced it." }, answeredAt: "2026-12-01T08:27:00Z" }, w), "Closed by 50agents, today 13:57. A newer version of the tool replaced it.")
  assert.equal(closedWords({ answer: { _note: "The connection works again" }, answeredAt: "2026-12-01T08:27:00Z" }, w), "Closed by 50agents, today 13:57. The connection works again.")
  assert.equal(closedWords({ answer: {}, answeredAt: "2026-12-01T08:27:00Z" }, w), "Closed by 50agents, today 13:57.")
  assert.equal(closedWords({ answer: {}, answeredAt: null }, w), "Closed by 50agents.")
})
