import { describe, test } from "node:test"
import assert from "node:assert/strict"
import { transferAsk, TRANSFER_ASK_DESCRIPTION } from "./transfer-ask"
import type { Lookup } from "@/server/transfer"

const lookup: Lookup = id => (id === "agent-1" ? { id, kind: "agent", name: "Invoice chaser", app: null } : id === "auto-1" ? { id, kind: "automation", name: "Lead to sheet", app: null } : null)

describe("transfer_ask", () => {
  test("a real thing makes a card Captain shows as it came, from Captain, named from the record", () => {
    const r = transferAsk({ ask: "Start every reminder with the first name", thing: "agent", id: "agent-1", why: "its own chat" }, lookup) as { ok: boolean; widget: { type: string; props: Record<string, unknown> } }
    assert.equal(r.ok, true)
    assert.equal(r.widget.type, "transfer")
    assert.deepEqual(r.widget.props, { ask: "Start every reminder with the first name", to: { kind: "thing", thing: "agent", id: "agent-1" }, toName: "Invoice chaser", from: { kind: "captain", name: "Captain" }, why: "its own chat" })
  })
  test("an id Captain made up, or the wrong kind, is a plain reason and no card", () => {
    const a = transferAsk({ ask: "x", thing: "agent", id: "made-up-id" }, lookup) as { ok: boolean; error: string; widget?: unknown }
    assert.equal(a.ok, false); assert.equal(a.widget, undefined); assert.match(a.error, /not there/)
    const b = transferAsk({ ask: "x", thing: "app", id: "auto-1" }, lookup) as { ok: boolean; error: string }
    assert.equal(b.ok, false); assert.equal(b.error, "That is not an app.")
  })
  test("no ask, no card; a huge ask, no card", () => {
    assert.equal((transferAsk({ thing: "agent", id: "agent-1" }, lookup) as { ok: boolean }).ok, false)
    assert.equal((transferAsk({ ask: "x".repeat(4001), thing: "agent", id: "agent-1" }, lookup) as { ok: boolean }).ok, false)
  })
  test("the tool description fits viaSocket's limit", () => assert.ok(TRANSFER_ASK_DESCRIPTION.length <= 1000))
})
