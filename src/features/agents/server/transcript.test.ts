// D292: an AI agent's chat sends the chat so far from our own record, never leaving it to viaSocket's thread history (which keeps
// only about the last 7 exchanges word for word). Pure.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "agents-transcript-"))

test("the transcript keeps a detail given many messages back, oldest first, and caps the lines", async () => {
  const E = await import("./engine")
  const msgs = Array.from({ length: 24 }, (_, i) => ({ id: i, role: i % 2 ? "agent" : "you", text: i === 0 ? "Use the code ZETA-41 for every invoice" : `message ${i}`, version: null, need: null, at: "" })) as unknown as Parameters<typeof E.transcriptOf>[0]
  const t = E.transcriptOf(msgs)
  assert.match(t.split("\n")[0], /^Person: Use the code ZETA-41/) // 12 exchanges back, still there word for word
  assert.match(t, /You or the app: \[(DATA-[0-9a-f]{12})\] message 23 \[\/\1\]/) // its own lines fenced as data (stage 5 review)
  const many = Array.from({ length: 50 }, (_, i) => ({ ...msgs[1], id: i, text: `m${i}` }))
  assert.equal(E.transcriptOf(many).split("\n").filter(l => /^(Person|You or the app):/.test(l)).length, E.CHAT_LINES)
})

test("D295: a run's Items lines are read up to the next heading; a handoff is kept with its message", async () => {
  const E = await import("./engine")
  const out = "Title: Inbox\nSummary: 2 need you.\nItems:\n- Priya Shah | drafted a reply | asks for invoice 4471\n- 18 newsletters | skipped | need nothing\n\nDone: yes\nCovered: Looked at 20 of 20\nHandled: a,b\nRecap: drafted 1"
  assert.deepEqual(E.itemsOf(out), ["- Priya Shah | drafted a reply | asks for invoice 4471", "- 18 newsletters | skipped | need nothing"])
  assert.deepEqual(E.itemsOf("Title: x\nDone: yes"), [])
  // a stored output has no Covered/Handled lines: the list ends where the list ends (a widget, "Didn't work this run")
  assert.deepEqual(E.itemsOf("Summary: x\nItems:\n\n- a | b | c\n```widget\n{}\n```\nDidn't work this run: run_action"), ["- a | b | c"])
  const { migrate } = await import("@/server/db"); const S = await import("./store")
  migrate("agents", S.MIGRATIONS)
  const a = S.createAgent({ kind: "agent", name: "Helper", face: "writer", job: "x", apps: [], wake: { type: "manual" }, config: {}, build: [] })
  const id = Number(S.addMessage(a.id, "agent", "I can't do that here; the button gives it to Captain.").lastInsertRowid)
  S.setHandoff(id, "Draft a reply to Priya about invoice 4471")
  assert.equal(S.messagesOf(a.id).at(-1)!.handoff, "Draft a reply to Priya about invoice 4471")
  S.deleteAgent(a.id)
  const { db } = await import("@/server/db")
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM agents_handoff WHERE message = ?").get(id) as { n: number }).n, 0) // gone with its agent
})
