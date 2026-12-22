import { test } from "node:test"
import assert from "node:assert/strict"
import { ALSO_MAX, alsoOf, findActions, findActionTool } from "./toolbox"

// C5 (27 Nov): find_action's also finds several actions in one call, at the same time.
test("also is parsed from JSON or an array, capped, and malformed items are skipped", () => {
  assert.deepEqual(alsoOf('[{"app":"gmail","what":"search"},{"what":"no app"},{"app":"slack","what":"dm","action":"Send"}]'),
    [{ app: "gmail", what: "search", action: undefined }, { app: "slack", what: "dm", action: "Send" }])
  assert.equal(alsoOf(Array.from({ length: 6 }, () => ({ app: "x", what: "y" }))).length, ALSO_MAX)
  assert.deepEqual(alsoOf("not json"), []); assert.deepEqual(alsoOf({ app: "x" }), []); assert.deepEqual(alsoOf(undefined), [])
  assert.ok(findActionTool().description.length < 1000, "viaSocket refuses a tool description over 1,000 characters")
})

test("the first answer is as before; also's answers come in the same reply, fetched together", async () => {
  const lent = [{ name: "app_actions", url: "http://x/hooks/tasks/app_actions" }, { name: "action_inputs", url: "http://x/hooks/tasks/action_inputs" }] as never
  let open = 0, most = 0
  const call = (async (_url: string, init: { body: string }) => {
    open++; most = Math.max(most, open); await new Promise(r => setTimeout(r, 20)); open--
    const b = JSON.parse(init.body) as { app?: string; action?: string }
    const out = b.action ? { inputs: { type: "object", properties: { q: { type: "string" } } } } : { connected: true, actions: [{ key: `${b.app}_Act`, name: "Act", description: "do" }] }
    return new Response(JSON.stringify(out), { headers: { "content-type": "application/json" } })
  }) as unknown as typeof fetch
  const plain = await findActions(lent, { app: "gmail", what: "search" }, {}, call) as Record<string, unknown>
  assert.equal(plain.also, undefined, "no also: the same answer as find_action gave")
  const both = await findActions(lent, { app: "gmail", what: "search", also: '[{"app":"google-sheets","what":"add a row"}]' }, {}, call) as { also?: { ok: boolean }[] }
  assert.equal(both.also?.length, 1)
  assert.ok(most >= 2, "the lookups ran at the same time")
})
