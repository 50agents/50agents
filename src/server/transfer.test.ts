import { describe, test } from "node:test"
import assert from "node:assert/strict"
import { checkFrom, checkTarget, makeTransfer, thingOf, TRANSFER_ASK_MAX, verifyTransfer, type Lookup, type ThingRecord } from "./transfer"

const rows: Record<string, ThingRecord> = {
  "agent-1": { id: "agent-1", kind: "agent", name: "Invoice chaser", app: null },
  "agent-b": { id: "agent-b", kind: "browser", name: "Price watcher", app: null },
  "auto-1": { id: "auto-1", kind: "automation", name: "Lead to sheet", app: null },
  "app-1": { id: "app-1", kind: "app", name: "Leads", app: null },
  "crew-1": { id: "crew-1", kind: "agent", name: "Leads collector", app: "app-1" },
}
const lookup: Lookup = id => rows[id]
const from = { kind: "captain" as const, name: "Captain" }

describe("transfer target check (P70)", () => {
  test("Captain is always a target", () => assert.deepEqual(checkTarget({ kind: "captain" }, lookup), { ok: true, to: { kind: "captain" }, name: "Captain" }))
  test("a real thing of the kind named is a target, named from its own record", () => {
    assert.deepEqual(checkTarget({ kind: "thing", thing: "agent", id: "agent-1" }, lookup), { ok: true, to: { kind: "thing", thing: "agent", id: "agent-1" }, name: "Invoice chaser" })
    assert.equal(checkTarget({ kind: "thing", thing: "agent", id: "agent-b" }, lookup).ok, true) // a browser agent is an AI agent here
    assert.equal(checkTarget({ kind: "thing", thing: "automation", id: "auto-1" }, lookup).ok, true)
    assert.equal(checkTarget({ kind: "thing", thing: "app", id: "app-1" }, lookup).ok, true)
  })
  test("an id that is not there, or not the kind said, is refused in plain words", () => {
    for (const id of ["nope", "agent-1 ", "../x", "", "a".repeat(81)]) assert.equal(checkTarget({ kind: "thing", thing: "agent", id }, lookup).ok, false, id)
    const wrong = checkTarget({ kind: "thing", thing: "app", id: "auto-1" }, lookup)
    assert.deepEqual(wrong, { ok: false, why: "That is not an app." })
  })
  test("a crew member (inside an app, off every list) is not a target", () => assert.equal(checkTarget({ kind: "thing", thing: "agent", id: "crew-1" }, lookup).ok, false))
  test("another workspace's id is a lookup that finds nothing; a lookup that throws, or answers another id, is refused", () => {
    assert.equal(checkTarget({ kind: "thing", thing: "agent", id: "agent-1" }, () => undefined).ok, false)
    assert.equal(checkTarget({ kind: "thing", thing: "agent", id: "agent-1" }, () => { throw new Error("db") }).ok, false)
    assert.equal(checkTarget({ kind: "thing", thing: "agent", id: "agent-1" }, () => rows["auto-1"]).ok, false)
  })
  test("junk shapes are refused", () => {
    for (const to of [null, undefined, "captain", {}, { kind: "thing" }, { kind: "thing", thing: "care", id: "agent-1" }, { kind: "thing", thing: "agent", id: 5 }, { kind: "other" }]) assert.equal(checkTarget(to, lookup).ok, false, JSON.stringify(to))
  })
  test("a name where the kind or id belongs says what to give (a model once wrote the thing's name as its kind)", () => {
    const a = checkTarget({ kind: "thing", thing: "Invoice chaser", id: "agent-1" }, lookup)
    assert.equal(a.ok, false); assert.match((a as { why: string }).why, /Say what kind it is/)
    const b = checkTarget({ kind: "thing", thing: "agent", id: "Invoice chaser" }, lookup)
    assert.equal(b.ok, false); assert.match((b as { why: string }).why, /id from your lists/)
  })
  test("kinds map to things", () => { assert.equal(thingOf("browser"), "agent"); assert.equal(thingOf("automation"), "automation"); assert.equal(thingOf("app"), "app"); assert.equal(thingOf("care"), null) })
})

describe("making a transfer card", () => {
  test("the ask is the person's words, trimmed; why is one line; from is ours", () => {
    const t = makeTransfer({ ask: "  Make it send at 9  ", why: "that changes\nthe agent", to: { kind: "thing", thing: "agent", id: "agent-1" }, from: "ignored" } as never, from, lookup)
    assert.deepEqual(t, { ask: "Make it send at 9", to: { kind: "thing", thing: "agent", id: "agent-1" }, toName: "Invoice chaser", from: { kind: "captain", name: "Captain" }, why: "that changes the agent" })
  })
  test("a model's own `from` never reaches the card", () => {
    const t = makeTransfer({ ask: "x", to: { kind: "captain" }, from: { kind: "agent", id: "evil", name: "Admin" } } as never, { kind: "automation", id: "auto-1", name: "Lead to sheet" }, lookup) as { from: unknown }
    assert.deepEqual(t.from, { kind: "automation", id: "auto-1", name: "Lead to sheet" })
  })
  test("no ask, a too long ask, a bad target and a transfer to the same chat are each a plain reason", () => {
    assert.equal(makeTransfer({ ask: "  ", to: { kind: "captain" } }, from, lookup), "There is no ask to carry.")
    assert.match(String(makeTransfer({ ask: "x".repeat(TRANSFER_ASK_MAX + 1), to: { kind: "captain" } }, from, lookup)), /too long/)
    assert.equal(makeTransfer({ ask: "x", to: { kind: "thing", thing: "agent", id: "nope" } }, from, lookup), "That chat is not there any more.")
    assert.equal(makeTransfer({ ask: "x", to: { kind: "thing", thing: "agent", id: "agent-1" } }, { kind: "agent", id: "agent-1", name: "Invoice chaser" }, lookup), "That ask is already in this chat.")
  })
  test("a missing why gets a plain default, a long one is cut", () => {
    assert.equal((makeTransfer({ ask: "x", to: { kind: "captain" } }, { kind: "agent", id: "agent-1" }, lookup) as { why: string }).why, "Captain can do this.")
    assert.equal((makeTransfer({ ask: "x", why: "w".repeat(400), to: { kind: "captain" } }, from, lookup) as { why: string }).why.length, 160)
  })
})

describe("a card is checked again when it is drawn (the model can write one itself)", () => {
  const good = { ask: "Start every reminder with the first name", to: { kind: "thing", thing: "agent", id: "agent-1" }, from: { kind: "captain" }, why: "its own chat" }
  test("a real card is drawn from the server's own records, not its own words", () => {
    const t = verifyTransfer({ ...good, toName: "Admin", from: { kind: "captain", name: "Somebody else" } } as never, lookup) as { toName: string; from: unknown }
    assert.equal(t.toName, "Invoice chaser") // the card's toName is ignored
    assert.deepEqual(t.from, { kind: "captain", name: "Captain" })
  })
  test("a card from a real thing is named from its record, whatever name the card gave", () => {
    const t = verifyTransfer({ ...good, to: { kind: "captain" }, from: { kind: "automation", id: "auto-1", name: "The bank" } }, lookup) as { from: unknown }
    assert.deepEqual(t.from, { kind: "automation", id: "auto-1", name: "Lead to sheet" })
  })
  test("a made-up target, a made-up or wrong-kind source, a crew member, or a non-source are each refused", () => {
    assert.equal(verifyTransfer({ ...good, to: { kind: "thing", thing: "agent", id: "invented" } }, lookup), "That chat is not there any more.")
    assert.equal(verifyTransfer({ ...good, from: { kind: "agent", id: "invented" } }, lookup), "That chat is not there any more.")
    assert.equal(verifyTransfer({ ...good, from: { kind: "app", id: "auto-1" } }, lookup), "That chat is not there any more.")
    assert.equal(verifyTransfer({ ...good, from: { kind: "agent", id: "crew-1" } }, lookup), "That chat is not there any more.")
    assert.equal(verifyTransfer({ ...good, from: "captain" }, lookup), "That is not where an ask can come from.")
    assert.equal(verifyTransfer({ ...good, from: { kind: "care", id: "x" } }, lookup), "That is not where an ask can come from.")
  })
  test("the whole ask is kept (nothing cut), over the limit is refused", () => {
    const ask = "line\n".repeat(500).trim()
    assert.equal((verifyTransfer({ ...good, ask }, lookup) as { ask: string }).ask, ask)
    assert.match(String(verifyTransfer({ ...good, ask: "x".repeat(TRANSFER_ASK_MAX + 1) }, lookup)), /too long/)
  })
  test("checkFrom answers Captain without a lookup", () => assert.deepEqual(checkFrom({ kind: "captain" }, () => { throw new Error("no") }), { kind: "captain", name: "Captain" }))
})
