import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

// C6 follow-ups (manager's review, 27 Nov): look_back with others through the real hook and the real hide route, the
// 20-chat limit and the 5-passage cap, on a throwaway database.
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "chief-lookback-others-"))
const W = await import("@/server/workspace")
const { migrate, db } = await import("@/server/db")
const S = await import("../server")
const chief = S.default
migrate("chief", chief.migrations)
const { lookBack, OTHER_CHATS, MAX_PASSAGES, WINDOW, otherChatsOf } = await import("./lookback")
const { keepSaid } = await import("./said")

type Person = import("@/server/workspace").Person
const w = W.legacy()
const asha: Person = { id: "p-oth-asha", name: "Asha", email: "asha@example.com", role: "Member" }
const row = (id: string, who: string | null, at = "2026-11-20T10:00:00.000Z") => db.prepare("INSERT INTO chief_thread VALUES (?, ?, ?)").run(id, who, at)
const hook = async (headers: Record<string, string>, body: unknown) => (await chief.hooks.request("/look_back", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) })).json() as Promise<Record<string, unknown>>

row("chief-oth-now0001", asha.id); row("chief-oth-gst0001", asha.id); row("chief-oth-ravi001", "p-oth-ravi")
keepSaid("chief-oth-gst0001", "GST filing reminder: the accountant is Kavya, due 20 Dec.", undefined, "2026-11-21T10:00:00.000Z")

test("others through the hook: no run, a made-up run and another chat's run are refused; Captain's own run reads", async () => {
  const body = { query: "GST filing accountant", others: true }
  const none = await hook({ "x-50agents-chat": "chief-oth-now0001" }, body)
  assert.equal(none.ok, false, "no run header"); assert.equal(none.passages, undefined)
  const madeUp = await hook({ "x-50agents-chat": "chief-oth-now0001", "x-50agents-run": "run-sendmadeup999" }, body)
  assert.equal(madeUp.ok, false, "a run our server never made"); assert.equal(madeUp.passages, undefined)
  const ravis = S.runFor("chief-oth-ravi001", undefined, false)
  const crossed = await hook({ "x-50agents-chat": "chief-oth-now0001", "x-50agents-run": ravis }, body)
  assert.equal(crossed.ok, false, "another chat's run"); assert.equal(crossed.passages, undefined)
  const ok = await hook({ "x-50agents-chat": "chief-oth-now0001", "x-50agents-run": S.runFor("chief-oth-now0001", undefined, false) }, body)
  assert.match(String(ok.passages), /Kavya/)
  const fromRavi = await hook({ "x-50agents-chat": "chief-oth-ravi001", "x-50agents-run": ravis }, body)
  assert.doesNotMatch(String(fromRavi.passages ?? ""), /Kavya/, "another member's own turn never reaches Asha's chats")
})

test("a chat deleted through the real hide route after it has records drops out", async () => {
  row("chief-oth-hide001", asha.id)
  keepSaid("chief-oth-hide001", "Warehouse lease: landlord Mehta, rent 75,000 a month.", undefined, "2026-11-22T10:00:00.000Z")
  assert.equal((lookBack("chief-oth-now0001", { query: "warehouse lease landlord", others: true }) as { found: number }).found, 1)
  const r = await W.inWorkspace(w, asha, () => chief.api.request("/threads/chief-oth-hide001/hide", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ hidden: true }) }))
  assert.equal(r.status, 200)
  assert.ok(!otherChatsOf("chief-oth-now0001").some(o => o.id === "chief-oth-hide001"))
  assert.equal((lookBack("chief-oth-now0001", { query: "warehouse lease landlord", others: true }) as { found: number }).found, 0)
})

test(`only the ${OTHER_CHATS} latest other chats are searched; the oldest is skipped`, () => {
  row("chief-oth-many-me", "p-oth-many")
  for (let i = 0; i <= OTHER_CHATS; i++) {
    const id = `chief-oth-many-${String(i).padStart(2, "0")}`
    row(id, "p-oth-many", `2026-11-${String(i + 1).padStart(2, "0")}T10:00:00.000Z`)
    keepSaid(id, `Vendor note ${i}: pallet supplier code PAL-${i}.`, undefined, "2026-11-25T10:00:00.000Z")
  }
  const ids = otherChatsOf("chief-oth-many-me").map(o => o.id)
  assert.equal(ids.length, OTHER_CHATS)
  assert.ok(!ids.includes("chief-oth-many-00"), "the oldest of 21 is skipped")
  assert.ok(ids.includes(`chief-oth-many-${OTHER_CHATS}`))
})

test(`more than ${MAX_PASSAGES} hits come back as ${MAX_PASSAGES} passages of about ${WINDOW} characters`, () => {
  row("chief-oth-cap-me", "p-oth-cap")
  for (let i = 0; i < 8; i++) {
    const id = `chief-oth-cap-${i}`
    row(id, "p-oth-cap", `2026-11-1${i}T10:00:00.000Z`)
    keepSaid(id, `${"Filler words about the week. ".repeat(20)}The courier invoice ${i} is due Friday. ${"More filler after it. ".repeat(20)}`, undefined, "2026-11-25T10:00:00.000Z")
  }
  const r = lookBack("chief-oth-cap-me", { query: "courier invoice", others: true }) as { found: number; passages: string }
  assert.equal(r.found, MAX_PASSAGES)
  const texts = [...r.passages.matchAll(/"text": "((?:[^"\\]|\\.)*)"/g)].map(m => m[1])
  assert.equal(texts.length, MAX_PASSAGES)
  for (const t of texts) { assert.ok(t.length <= WINDOW + 10, `passage ${t.length} long`); assert.match(t, /courier invoice/) }
})

test("a long chat title is cut to about 80 characters", () => {
  row("chief-oth-long-me", "p-oth-long"); row("chief-oth-long-01", "p-oth-long")
  db.prepare("INSERT INTO chief_thread_meta (thread_id, title, last_at) VALUES (?, ?, ?)").run("chief-oth-long-01", "Quarterly planning ".repeat(10), "2026-11-21T10:00:00.000Z")
  keepSaid("chief-oth-long-01", "Offsite venue: Lonavala, 12 people.", undefined, "2026-11-21T10:00:00.000Z")
  const r = lookBack("chief-oth-long-me", { query: "offsite venue", others: true }) as { passages: string }
  const chat = /"chat": "([^"]*)"/.exec(r.passages)![1]
  assert.ok(chat.length <= 80, `title ${chat.length} long`)
})
