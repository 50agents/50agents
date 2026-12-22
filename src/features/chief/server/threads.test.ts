import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

// P117 (26 Nov): Past chats come from our own rows, on a throwaway database. viaSocket's list is a stand-in.
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "chief-threads-"))
const W = await import("@/server/workspace")
const { migrate, db } = await import("@/server/db")
migrate("chief", (await import("../server")).default.migrations)
const { listChats, keptMessages, droppedByViaSocket, keepReply, keepReplies, forgetReplies } = await import("./threads")
const { keepSaid } = await import("./said")

type Person = import("@/server/workspace").Person
const w = W.legacy()
const owner: Person = { id: "p-owner", name: "Asha", email: "asha@example.com", role: "Owner" }
const a: Person = { id: "p-a", name: "Ravi", email: "ravi@example.com", role: "Member" }
const b: Person = { id: "p-b", name: "Meera", email: "meera@example.com", role: "Member" }
const as = <T,>(p: Person, fn: () => T) => W.inWorkspace(w, p, fn)
const row = (id: string, who: string | null, at = "2026-11-01T00:00:00.000Z") => db.prepare("INSERT INTO chief_thread VALUES (?, ?, ?)").run(id, who, at)
const remote = (id: string, title: string | null, updatedAt: string) => ({ threadId: id, title, updatedAt })

test("a listed chat saves its title and time, and keeps them once viaSocket stops listing it", () => {
  row("chief-thrA0001", a.id)
  const first = as(a, () => listChats([remote("chief-thrA0001", "Plan the launch", "2026-11-20T10:00:00.000Z")]))
  assert.deepEqual(first, [{ id: "chief-thrA0001", title: "Plan the launch", at: "2026-11-20T10:00:00.000Z" }])
  assert.deepEqual({ ...(db.prepare("SELECT title, last_at FROM chief_thread_meta WHERE thread_id = ?").get("chief-thrA0001") as object) }, { title: "Plan the launch", last_at: "2026-11-20T10:00:00.000Z" })
  assert.deepEqual(as(a, () => listChats([])), first, "still listed with the saved title and time")
  const newer = as(a, () => listChats([remote("chief-thrA0001", "Plan the launch", "2026-11-22T10:00:00.000Z")]))
  assert.equal(newer[0].at, "2026-11-22T10:00:00.000Z", "a newer time is saved again")
})

test("an unlisted chat with no saved title uses the first kept message cut at a word; one with no title and nothing kept (before chief_said began) is left out", () => {
  row("chief-thrB0001", a.id)
  keepSaid("chief-thrB0001", "Please draft a short summary of last week's pipeline movement for the sales team", undefined, "2026-11-10T09:00:00.000Z")
  keepSaid("chief-thrB0001", "and send it", undefined, "2026-11-10T09:05:00.000Z")
  row("chief-thrEmpty1", a.id)
  const list = as(a, () => listChats(null))
  const c = list.find(x => x.id === "chief-thrB0001")!
  assert.equal(c.title, "Please draft a short summary of last week's pipeline")
  assert.ok(c.title!.length <= 60)
  assert.equal(c.at, "2026-11-10T09:05:00.000Z", "the newest kept message")
  assert.ok(!list.some(x => x.id === "chief-thrEmpty1"), "no title and nothing kept: not listed")
})

test("newest first, and an unlisted chat with no kept message but a saved title uses the row", () => {
  const list = as(a, () => listChats(null))
  assert.deepEqual(list.map(x => x.id), ["chief-thrA0001", "chief-thrB0001"])
})

test("hidden chats and another person's chats are left out; an unowned chat is the Owner's only", () => {
  row("chief-thrH0001", a.id); keepSaid("chief-thrH0001", "hide me")
  db.prepare("INSERT INTO chief_hidden VALUES (?, ?)").run("chief-thrH0001", "2026-11-11T00:00:00.000Z")
  row("chief-thrM0001", b.id); keepSaid("chief-thrM0001", "Meera's own")
  row("chief-thrO0001", null); keepSaid("chief-thrO0001", "from before sign-in")
  const ids = (p: Person) => as(p, () => listChats(null)).map(x => x.id)
  assert.ok(!ids(a).includes("chief-thrH0001"))
  assert.ok(!ids(a).includes("chief-thrM0001"))
  assert.ok(!ids(a).includes("chief-thrO0001"))
  assert.deepEqual(ids(b), ["chief-thrM0001"])
  assert.deepEqual(ids(owner), ["chief-thrO0001"])
})

test("remote null lists from our rows alone, and a listed hidden chat stays out", () => {
  const list = as(a, () => listChats([remote("chief-thrH0001", "Hidden one", "2026-11-30T00:00:00.000Z"), remote("chief-thrM0001", "Not mine", "2026-11-30T00:00:00.000Z")]))
  assert.ok(!list.some(x => x.id === "chief-thrH0001" || x.id === "chief-thrM0001"))
  assert.ok(as(a, () => listChats(null)).length >= 2)
})

test("keptMessages are the person's words, oldest first", () => {
  keepSaid("chief-thrK0001", "second", undefined, "2026-11-12T10:00:00.000Z")
  keepSaid("chief-thrK0001", "first", undefined, "2026-11-12T09:00:00.000Z")
  assert.deepEqual(keptMessages("chief-thrK0001"), [
    { role: "user", content: "first", at: "2026-11-12T09:00:00.000Z" },
    { role: "user", content: "second", at: "2026-11-12T10:00:00.000Z" },
  ])
  assert.deepEqual(keptMessages("chief-nothing"), [])
})

test("a chat counts as dropped by viaSocket only when it holds nothing and the chat has been still over an hour", () => {
  const now = Date.parse("2026-11-26T12:00:00.000Z")
  row("chief-thrG0001", a.id, "2026-11-18T04:00:00.000Z")
  assert.equal(droppedByViaSocket("chief-thrG0001", 0, now), true, "old, nothing in viaSocket")
  assert.equal(droppedByViaSocket("chief-thrG0001", 3, now), false, "viaSocket still has it")
  row("chief-thrN0001", a.id, "2026-11-26T11:59:30.000Z")
  keepSaid("chief-thrN0001", "a brand new ask", undefined, "2026-11-26T11:59:40.000Z")
  assert.equal(droppedByViaSocket("chief-thrN0001", 0, now), false, "a new chat whose first answer is not in viaSocket yet")
  assert.equal(droppedByViaSocket("chief-unknown01", 0, now), false, "no row: not ours to call gone")
})

test("a chat viaSocket listed once keeps its saved title and stays listed with nothing kept; with neither it is left out", () => {
  row("chief-thrT0001", a.id)
  as(a, () => listChats([remote("chief-thrT0001", "Weekly lead report", "2026-11-19T08:00:00.000Z")]))
  const later = as(a, () => listChats([]))
  assert.deepEqual(later.find(x => x.id === "chief-thrT0001"), { id: "chief-thrT0001", title: "Weekly lead report", at: "2026-11-19T08:00:00.000Z" })
  row("chief-thrZ0001", a.id)
  assert.ok(!as(a, () => listChats([])).some(x => x.id === "chief-thrZ0001"))
})

test("D339: Captain's replies are kept once each, merged with the person's words by time, copied from viaSocket, and forgotten with the chat", () => {
  const C = "chief-thrR0001"
  row(C, a.id, "2026-11-15T09:00:00.000Z")
  keepSaid(C, "Who owes us money?", undefined, "2026-11-15T09:00:05.000Z")
  keepReply(C, "msg-1", "Three customers: A, B and C.", "2026-11-15T09:00:20.000Z")
  keepReply(C, "msg-1", "a second copy of the same answer", "2026-11-15T09:00:30.000Z")
  keepReplies(C, [
    { role: "user", content: "never copied: the person's words come from chief_said", messageId: "msg-2", at: "2026-11-15T10:00:00.000Z" },
    { role: "assistant", content: "Sent the reminders.", messageId: "msg-2", at: "2026-11-15T10:00:10.000Z" },
    { role: "assistant", content: "no id, not copied", at: "2026-11-15T10:00:11.000Z" },
  ])
  assert.deepEqual(keptMessages(C).map(m => `${m.role}:${m.content}`), ["user:Who owes us money?", "assistant:Three customers: A, B and C.", "assistant:Sent the reminders."])
  const listed = as(a, () => listChats([])).find(x => x.id === C)!
  assert.equal(listed.at, "2026-11-15T10:00:10.000Z", "the newest kept reply moves the chat")
  assert.equal(droppedByViaSocket(C, 0, Date.parse("2026-11-26T00:00:00.000Z")), true)
  forgetReplies(C)
  assert.deepEqual(keptMessages(C).map(m => m.role), ["user"])
})

test("D339: a chat with only a kept reply is listed, and a reply whose run was stopped is never shown", () => {
  const C = "chief-thrS0001"
  row(C, a.id, "2026-11-16T09:00:00.000Z")
  keepReply(C, "msg-s1", "An answer that was later withdrawn", "2026-11-16T09:00:20.000Z")
  keepReply(C, "msg-s2", "The answer that stands", "2026-11-16T09:05:20.000Z")
  assert.ok(as(a, () => listChats([])).some(x => x.id === C))
  db.prepare("INSERT INTO chief_stopped (run_id, thread_id, message_id, message, at, told) VALUES ('run-x', ?, 'msg-s1', '', ?, 0)").run(C, "2026-11-16T09:00:10.000Z")
  assert.deepEqual(keptMessages(C).map(m => m.content), ["The answer that stands"])
})

test("D339: watchCost keeps Captain's final reply (ledger block stripped) once, and not a stopped one", async () => {
  const { watchCost } = await import("../server")
  type LiveEvent = import("@/server/ai").LiveEvent
  const channel = () => { let push: (e: LiveEvent) => void = () => {}; return { listen: async (_: string, cb: (e: LiveEvent) => void) => { push = cb; return () => {} }, push: (e: LiveEvent) => push(e) } }
  const answer = (message_id: string, content: string): LiveEvent => ({ success: true, response: { data: { content, message_id, model: "gpt-6.1-terra" } } })
  await as(a, async () => {
    const ch = channel(), cost = await watchCost("chief-thrW0001", ch.listen)
    cost.sent("m-w1")
    ch.push(answer("m-w1", "Done: the sheet has three rows.\n```ledger\n{\"asks\":[]}\n```"))
    ch.push(answer("m-w1", "a repeat after the answer"))
    const st = channel(), cost2 = await watchCost("chief-thrW0002", st.listen, () => {}, () => Date.now())
    cost2.sent("m-w2")
    st.push(answer("m-w2", "an answer the person stopped"))
  })
  assert.deepEqual(keptMessages("chief-thrW0001").map(m => [m.role, m.content, m.messageId]), [["assistant", "Done: the sheet has three rows.", "m-w1"]])
  assert.deepEqual(keptMessages("chief-thrW0002"), [])
})
