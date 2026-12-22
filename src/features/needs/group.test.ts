import { test } from "node:test"
import assert from "node:assert/strict"
import { groupNeeds } from "./group"

test("stage 8 B: open items of one run show as one entry at its first place; alone, answered or ungrouped stay single", () => {
  const g = { key: "agent-run-7", title: "Inbox helper's run" }
  const list = [{ id: "a", status: "open", group: g }, { id: "b", status: "open" }, { id: "c", status: "open", group: g }, { id: "d", status: "answered", group: g },
    { id: "e", status: "open", group: { key: "agent-run-8", title: "x" } }]
  const out = groupNeeds(list)
  assert.deepEqual(out.map(e => "one" in e ? e.one.id : e.items.map(i => i.id).join("+")), ["a+c", "b", "d", "e"])
})

test("Send all answers only Tasks' sends; a delete, access or address waits one at a time (security review, 24 Nov)", async () => {
  const { sendsOf } = await import("./group")
  const send = { id: "a", feature: "tasks", message: { text: "hi" }, choices: [{ id: "approve" }, { id: "decline" }] }
  const del = { id: "b", feature: "agents", kind: "agent_delete", choices: [{ id: "delete" }, { id: "keep" }] }
  const addr = { id: "c", feature: "agents", kind: "address_on", choices: [{ id: "approve" }, { id: "decline" }] }
  const taskNoMessage = { id: "d", feature: "tasks", choices: [{ id: "approve" }] }
  assert.deepEqual(sendsOf([send, del, addr, taskNoMessage]).map(x => x.id), ["a"])
})
