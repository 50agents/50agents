import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { CHIEF } from "@/lib/product"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "needs-test-"))
const { migrate } = await import("@/server/db")
const { features } = await import("@/server/registry")
const activity = (await import("@/features/activity/server")).default
const needs = await import("./server")
migrate("activity", activity.migrations!); migrate("needs", needs.default.migrations!)

const got: unknown[] = []
features.push({ id: "demo", onNeed: async a => void got.push(a) })
const answer = (id: string, body: unknown) => needs.default.api!.request(`/${id}/answer`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })

test("an item needs a title and choices", () => {
  assert.throws(() => needs.openNeed({ feature: "demo", kind: "x", title: "", choices: [{ id: "a", label: "A" }] }))
  assert.throws(() => needs.openNeed({ feature: "demo", kind: "x", title: "Q", choices: [] }))
})

test("only one answer acts, with the payload and the fields", async () => {
  const id = needs.openNeed({ feature: "demo", kind: "price", title: "Q?", choices: [{ id: "yes", label: "Yes" }], fields: [{ key: "note", label: "Note", value: "" }], payload: { secret: 1 }, chat: "not-a-chat" })
  assert.equal((await answer(id, { choice: "nope" })).status, 400)
  const first = await answer(id, { choice: "yes", fields: { note: "ok", extra: "ignored" } })
  assert.equal(first.status, 200)
  const body = await first.json() as Record<string, unknown>
  assert.equal(body.payload, undefined) // never sent to a screen
  assert.equal(body.chat, null) // only chief-… ids are kept
  assert.equal((await answer(id, { choice: "yes" })).status, 409)
  assert.deepEqual(got, [{ id, kind: "price", choice: "yes", fields: { note: "ok" }, payload: { secret: 1 } }])
})

test("a feature that fails leaves the item open", async () => {
  features.push({ id: "broken", onNeed: async () => { throw new Error("no") } })
  const id = needs.openNeed({ feature: "broken", kind: "x", title: "Q", choices: [{ id: "a", label: "A" }] })
  assert.equal((await answer(id, { choice: "a" })).status, 500)
  assert.equal(((await (await needs.default.api!.request(`/${id}`)).json()) as { status: string }).status, "open")
})

test("ask_person turns Chief's words into a card", async () => {
  const call = async (body: unknown) => (await (await needs.default.hooks!.request("/ask_person", { method: "POST", headers: { "content-type": "application/json", "x-50agents-chat": "chief-abcdefgh12" }, body: JSON.stringify(body) })).json()) as Record<string, string>
  assert.match((await call({ title: "Q", choices: "only one" })).error, /2 to 4/)
  const r = await call({ kind: "Confirm a price", title: "Which price?", purpose: "For quotes", facts: "Pricing page: $49\nnot a fact line\nEmail: $45", recommend: "$49", choices: "$49 | $45 |  | Ask me", chat: "chief-someoneelse1" })
  const item = await (await needs.default.api!.request(`/${r.id}`)).json() as Record<string, unknown>
  assert.equal(item.label, "Confirm a price")
  assert.deepEqual(item.facts, [{ label: "Pricing page", value: "$49" }, { label: "Email", value: "$45" }])
  assert.deepEqual((item.choices as { label: string }[]).map(c => c.label), ["$49", "$45", "Ask me"])
  assert.equal(item.recommend, "$49")
  assert.equal(item.chat, "chief-abcdefgh12", "the chat comes from the header Captain's call carries, never the model's chat field (P78)")
  assert.deepEqual(item.by, { name: CHIEF, kind: "chief" })
})

test("Dismiss closes an item with no action: the owner hears dismissed, a receipt says so", async () => {
  const id = needs.openNeed({ feature: "demo", kind: "question", title: "Which spreadsheet app?", choices: [{ id: "a", label: "Sheets" }, { id: "b", label: "Excel" }] })
  const dismiss = () => needs.default.api!.request(`/${id}/dismiss`, { method: "POST" })
  const r = await dismiss()
  assert.equal(r.status, 200)
  assert.equal(((await r.json()) as { choice: string }).choice, "dismissed")
  assert.equal((got.at(-1) as { choice: string; id: string }).choice, "dismissed")
  assert.equal((await dismiss()).status, 409)
  assert.equal((await answer(id, { choice: "a" })).status, 409)
  const { db } = await import("@/server/db")
  assert.ok(db.prepare("SELECT 1 FROM activity_event WHERE what = ?").get(`Dismissed "Which spreadsheet app?"`))
})

test("closeNeed: the owner closes its own item quietly, without onNeed; openNeedsOf lists its open items", async () => {
  const before = got.length
  const id = needs.openNeed({ feature: "care", kind: "reconnect", title: "Gmail needs signing in again", payload: { conn: 7 },
    choices: [{ id: "reconnect", label: "Sign in to Gmail", connect: "gmail" }, { id: "later", label: "Later", connect: "bad slug!" }] })
  const item = (await (await needs.default.api!.request(`/${id}`)).json()) as { choices: { id: string; connect?: string }[] }
  assert.deepEqual(item.choices, [{ id: "reconnect", label: "Sign in to Gmail", connect: "gmail" }, { id: "later", label: "Later" }])
  assert.deepEqual(needs.openNeedsOf("care").map(n => [n.id, n.payload]), [[id, { conn: 7 }]])
  assert.equal(needs.closeNeed(id, "It works again"), true)
  const closed = (await (await needs.default.api!.request(`/${id}`)).json()) as { choice: string; answer: Record<string, string> }
  assert.deepEqual([closed.choice, closed.answer], ["closed", { _note: "It works again" }]) // the card can say why, not "You chose closed"
  assert.equal(needs.closeNeed(id), false)
  assert.equal(got.length, before) // no onNeed
  assert.deepEqual(needs.openNeedsOf("care"), [])
  assert.equal((await answer(id, { choice: "reconnect" })).status, 409)
  const { db } = await import("@/server/db")
  assert.ok(db.prepare("SELECT 1 FROM activity_event WHERE what = ? AND quiet = 1").get(`Closed "Gmail needs signing in again": It works again`))
})

test("an item's link is kept only as a path inside the app", async () => {
  const linkOf = async (path: string) => {
    const id = needs.openNeed({ feature: "demo", kind: "x", title: "Q", choices: [{ id: "a", label: "A" }], link: { label: "Open Price watch", path } })
    return ((await (await needs.default.api!.request(`/${id}`)).json()) as { link: unknown }).link
  }
  assert.deepEqual(await linkOf("/agents/abc-123"), { label: "Open Price watch", path: "/agents/abc-123" })
  for (const bad of ["https://evil.example", "//evil.example", "javascript:alert(1)", "agents/abc", "/a b"]) assert.equal(await linkOf(bad), null, bad)
})

test("out of credits: approving a task is refused with the reason and stays open; Decline still answers", async () => {
  const { onGate } = await import("@/server/ai")
  features.push({ id: "tasks", onNeed: async a => void got.push(a) })
  const off = onGate(() => "out")
  try {
    const choices = [{ id: "approve", label: "Approve and send" }, { id: "decline", label: "Decline" }]
    const id = needs.openNeed({ feature: "tasks", kind: "action", title: "Send it?", choices })
    const r = await answer(id, { choice: "approve" })
    assert.equal(r.status, 402)
    assert.deepEqual(await r.json(), { error: "Out of credits. Add credits in Settings, then approve." })
    assert.equal((await (await needs.default.api!.request(`/${id}`)).json() as { status: string }).status, "open")
    assert.equal((await answer(id, { choice: "decline" })).status, 200)
    const other = needs.openNeed({ feature: "tasks", kind: "action", title: "Send another?", choices })
    assert.equal((await needs.default.api!.request(`/${other}/dismiss`, { method: "POST" })).status, 200)
    const auto = needs.openNeed({ feature: "automations", kind: "send", title: "Send the digest?", choices })
    assert.equal((await answer(auto, { choice: "approve" })).status, 402, "an automation's send too")
    const q = needs.openNeed({ feature: "demo", kind: "question", title: "Approve the policy?", choices })
    assert.equal((await answer(q, { choice: "approve" })).status, 200, "an approve that spends nothing still answers")
  } finally { off(); features.splice(features.findIndex(f => f.id === "tasks"), 1) }
})

test("stage 8: an item keeps a send's message and its group, cleaned", async () => {
  const id = needs.openNeed({ feature: "demo", kind: "send", title: "Reply to Ana", choices: [{ id: "yes", label: "Send" }],
    message: { to: " ana@example.com ", subject: "Invoice", text: "x".repeat(6000) }, group: { key: "run:agent-1:42", title: "Inbox helper wants to send 2 things" } })
  const bad = needs.openNeed({ feature: "demo", kind: "send", title: "Q", choices: [{ id: "yes", label: "Y" }], message: { text: "  " }, group: { key: "bad key/..", title: "x" } })
  const list = await (await needs.default.api!.request("/")).json() as { id: string; message: { to: string; text: string } | null; group: { key: string } | null }[]
  const a = list.find(n => n.id === id)!, b = list.find(n => n.id === bad)!
  assert.deepEqual([a.message!.to, a.message!.text.length, a.group!.key], ["ana@example.com", 6000, "run:agent-1:42"])
  assert.deepEqual([b.message, b.group], [null, null])
})
