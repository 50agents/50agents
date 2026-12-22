import { test } from "node:test"
import assert from "node:assert/strict"
import { saysNo } from "./look"

test("a plain no, or too little, is let go; a real answer is not", () => {
  for (const t of ["no", "No.", "nope", "skip", "not now", "idk", "I don't know", "...", "-", "ok", "  "]) assert.equal(saysNo(t), true, t)
  for (const t of ["We bake bread", "no-code agency for cafes", "Nothing fancy, we sell shoes online"]) assert.equal(saysNo(t), false, t)
})

import { emailsIn } from "./look"
test("emails are read from any answer shape, one short line each", () => {
  const res = { data: { emails: [{ from: "a@x.com", subject: "Order 12", snippet: "When will it ship?" }, { sender: "b", title: "Invoice", body: "Due  Friday" }, { id: 3 }] } }
  assert.deepEqual(emailsIn(res), ["a@x.com | Order 12 | When will it ship?", "b | Invoice | Due Friday"])
  assert.deepEqual(emailsIn(JSON.stringify(res)).length, 2)
  assert.deepEqual(emailsIn(null), [])
})

import { run, readTold, lookForTest } from "./look"
import { onGate } from "@/server/ai"
test("at 0 credits an app action never runs and says why; once it runs it is charged as a read or a change", async () => {
  const off = process.env.CREDITS_OFF; delete process.env.CREDITS_OFF
  const ran: string[] = [], charged: { what: string; action: string }[] = []
  lookForTest({ exec: async (_s, _a, key) => { ran.push(key); return { ok: true } }, settings: { actKindOf: k => (k.startsWith("List") ? "read" : "send"), charge: c => { charged.push({ what: c.what, action: c.action }); return 1 } } })
  const d = { connected: async () => [], scriptFor: () => "script-1", ownAccounts: () => [] }
  const stop = onGate(() => "Out of credits: add the plan or top up in Settings, Usage.")
  try {
    await assert.rejects(run(d, "gmail", "List_all_Mails", {}), /Out of credits/)
    assert.deepEqual(ran, []); assert.deepEqual(charged, [])
    const told = await readTold("We bake bread for cafes", 0)
    assert.equal(told.keep, true); assert.match(told.blocked ?? "", /Out of credits/)
  } finally { stop() }
  await run(d, "gmail", "List_all_Mails", {}); await run(d, "gmail", "Send_Email", {})
  assert.deepEqual(ran, ["List_all_Mails", "Send_Email"])
  assert.deepEqual(charged, [{ what: "List all Mails", action: "read" }, { what: "Send Email", action: "change" }])
  if (off !== undefined) process.env.CREDITS_OFF = off
})
