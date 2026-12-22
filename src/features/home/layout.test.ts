import { test } from "node:test"
import assert from "node:assert/strict"
import { placeHome } from "./layout"

test("Home blocks: top under the box, two columns on desktop, Care under Needs you on a phone", () => {
  const blocks = [
    { order: 4, slot: "side" as const, Component: "done" },
    { order: 3, slot: "main" as const, Component: "crew" },
    { order: 1.5, slot: "side" as const, Component: "care" },
    { order: 1, slot: "main" as const, Component: "needs" },
    { order: 1, slot: "top" as const, Component: "starts" },
    { order: 0, slot: "top" as const, Component: "thread" },
    { order: 2, Component: "no slot" },
  ]
  const p = placeHome(blocks)
  assert.deepEqual(p.top.map(b => b.Component), ["thread", "starts"])
  assert.deepEqual(p.main.map(b => b.Component), ["needs", "no slot", "crew"])
  assert.deepEqual(p.side.map(b => b.Component), ["care", "done"])
  assert.deepEqual(p.phone.map(b => b.Component), ["needs", "care", "no slot", "crew", "done"])
})
