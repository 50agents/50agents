// Bench A01 (8 Dec): "send me a daily summary of errors in my mail" on new space, which has two Gmails. The plan read with
// one and wrote the other's address, `finalize` counted that as someone else (P87) and the send asked every run.
import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { finalize, meIsSender } from "./design"
import type { Known, Plan } from "./plan"

const WORK = "me@work.example", HOME = "me.home@gmail.com"
const known: Known = {
  actions: { gmail: { Search_Email_Messages: { fields: ["ai_query"], required: [] }, Send_Email: { fields: ["to", "subject", "messageBody"], required: ["to"] } } },
  events: {},
}
const plan = (to: string, read = true): Plan => ({
  starts: [{ type: "schedule", say: "Every day at 9" }], title: { fixed: "Errors" },
  steps: [
    ...(read ? [{ name: "find", type: "action", say: "Find error emails", app: "gmail", action: "Search_Email_Messages", fields: { ai_query: { fixed: "error" } } }] : []),
    { name: "mail", type: "action", say: "Email the summary to you", app: "gmail", action: "Send_Email", fields: { to: { fixed: to }, subject: { fixed: "Errors" }, messageBody: { text: "x" } } },
  ],
} as unknown as Plan)
const sendOf = (p: Plan) => p.steps.find(s => s.name === "mail") as unknown as { fields: Record<string, { fixed: string }>; asks?: boolean }

describe("an email to you goes to the account it sends from (A01)", () => {
  it("moves the person's other address to the sending account's, and then it sends on its own", () => {
    const p = plan(WORK)
    const notes = meIsSender(p, [WORK, HOME], () => [HOME])
    assert.equal(sendOf(p).fields.to.fixed, HOME)
    assert.equal(notes.length, 1)
    assert.match(notes[0], /sends from me\.home@gmail\.com/)
    finalize(p, known, [WORK, HOME], {}, [], new Set(), () => [HOME])
    assert.equal(sendOf(p).asks, false, "no approval every run")
  })

  it("before the fix the same plan asked every run", () => {
    const p = plan(WORK)
    finalize(p, known, [WORK, HOME], {}, [], new Set(), () => [HOME])
    assert.equal(sendOf(p).asks, true)
  })

  it("never moves an address that is not the person's, so a send to someone else still asks", () => {
    const p = plan("client@example.com")
    assert.deepEqual(meIsSender(p, [WORK, HOME], () => [HOME]), [])
    assert.equal(sendOf(p).fields.to.fixed, "client@example.com")
    finalize(p, known, [WORK, HOME], {}, [], new Set(), () => [HOME])
    assert.equal(sendOf(p).asks, true)
  })

  it("leaves two addresses, a value from the data, an account with no single address, and a send-only plan alone", () => {
    const two = plan(`${WORK}, ${HOME}`)
    assert.deepEqual(meIsSender(two, [WORK, HOME], () => [HOME]), [], "two of the person's inboxes: never dropped to one")
    const fromData = plan(WORK); sendOf(fromData).fields.to = { from: "find.emails.0.from" } as never
    assert.deepEqual(meIsSender(fromData, [WORK, HOME], () => [HOME]), [])
    assert.deepEqual(meIsSender(plan(WORK), [WORK, HOME], () => []), [], "the sending account's address is unknown")
    assert.deepEqual(meIsSender(plan(WORK, false), [WORK, HOME], () => [HOME]), [], "send-only: senderFor picks the account instead")
  })

  it("an address the person wrote or picked stays theirs (it asks, as before)", () => {
    const p = plan(WORK)
    assert.deepEqual(meIsSender(p, [WORK, HOME], () => [HOME], `{"job":"email me at ${WORK.toUpperCase()} every morning"}`), [])
    assert.equal(sendOf(p).fields.to.fixed, WORK)
  })

  it("a plan that writes two of the person's addresses means both inboxes, so neither moves", () => {
    const p = plan(WORK)
    p.steps.push({ name: "mail2", type: "action", say: "Email it home too", app: "gmail", action: "Send_Email", fields: { to: { fixed: HOME }, subject: { fixed: "Errors" }, messageBody: { text: "x" } } } as never)
    assert.deepEqual(meIsSender(p, [WORK, HOME], () => [HOME]), [])
    assert.equal(sendOf(p).fields.to.fixed, WORK)
  })

  it("an address already the sending account's stays, in any case", () => {
    const p = plan("Me.Home@Gmail.com")
    assert.deepEqual(meIsSender(p, [WORK, HOME], () => [HOME]), [])
  })
})
