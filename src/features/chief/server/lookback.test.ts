import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

// C4: look_back ranks this chat's kept record by shared words, on a throwaway database
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "chief-lookback-"))
const { migrate, db } = await import("@/server/db")
const chief = (await import("../server")).default
migrate("chief", chief.migrations)
const { rankPassages, queryWords, windowOf, lookBack, WINDOW } = await import("./lookback")
const { keepSaid } = await import("./said")
const { keepReply } = await import("./threads")

const S = (who: "you" | "Captain" | "note", at: string, text: string) => ({ who, at, text })

test("the passage with the most of the query's words comes first", () => {
  const r = rankPassages([
    S("you", "2026-11-01T10:00:00Z", "Priya's number is 98765 43210"),
    S("you", "2026-11-01T10:01:00Z", "the courier's tracking code is ZX-4471-Q"),
    S("you", "2026-11-01T10:02:00Z", "the courier comes on Friday"),
  ], "courier tracking code")
  assert.equal(r[0].text, "the courier's tracking code is ZX-4471-Q")
  assert.equal(r.length, 2, "a passage with no query word is never returned")
})

test("a tie goes to the newest, and an exact phrase breaks a score tie in its favour", () => {
  const same = rankPassages([S("you", "2026-11-01T10:00:00Z", "refund window 14 days"), S("Captain", "2026-11-02T10:00:00Z", "refund window 30 days")], "refund window")
  assert.deepEqual(same.map(p => p.at), ["2026-11-02T10:00:00Z", "2026-11-01T10:00:00Z"])
  const phrase = rankPassages([S("you", "2026-11-03T10:00:00Z", "window for the refund"), S("you", "2026-11-01T10:00:00Z", "the refund window is long")], "refund window")
  assert.equal(phrase[0].at, "2026-11-01T10:00:00Z")
})

test("nothing is returned below one shared word, and at most 5 come back", () => {
  assert.deepEqual(rankPassages([S("you", "2026-11-01T10:00:00Z", "hello there")], "invoice"), [])
  const many = Array.from({ length: 9 }, (_, i) => S("you", `2026-11-0${i + 1}T10:00:00Z`, "invoice number " + i))
  assert.equal(rankPassages(many, "invoice").length, 5)
})

test("stop words and short words are ignored", () => {
  assert.deepEqual(queryWords("What was the subject of the second email you showed me?"), ["subject", "second", "email"])
  assert.deepEqual(rankPassages([S("you", "2026-11-01T10:00:00Z", "what was that about, you and me")], "what was the of you"), [])
})

test("a long message is cut to a window of about 400 characters around the first hit", () => {
  const long = `${"filler words go here. ".repeat(60)}the tracking code is ZX-4471-Q ${"more filler text. ".repeat(60)}`
  const [p] = rankPassages([S("Captain", "2026-11-01T10:00:00Z", long)], "tracking code")
  assert.ok(p.text.length <= WINDOW + 10, `window was ${p.text.length}`)
  assert.match(p.text, /ZX-4471-Q/)
  assert.equal(windowOf("short one", ["short"]), "short one")
})

const CHAT = "chief-lookback01", OTHER = "chief-lookback02"
keepSaid(CHAT, "Note for later: the courier's tracking code is ZX-4471-Q.", undefined, "2026-11-01T10:00:00.000Z")
keepReply(CHAT, "m1", "Noted. Here are your emails:\n1. Quote for 40 units?\n2. Invoice 8812 overdue", "2026-11-01T10:00:05.000Z")
db.prepare("INSERT INTO chief_note (thread_id, text, link, at) VALUES (?, ?, NULL, ?)").run(CHAT, "Lead rows: v5 is live", "2026-11-01T10:05:00.000Z")
keepSaid(OTHER, "my secret passphrase is blue-heron-77", undefined, "2026-11-01T10:00:00.000Z")
keepSaid(CHAT, "What was the courier's tracking code?", undefined, "2026-11-01T11:00:00.000Z")

test("the route finds the person's words, Captain's replies and later lines in this chat", () => {
  const a = lookBack(CHAT, { query: "tracking code" }) as { ok: boolean; found: number; passages: string; about: string }
  assert.equal(a.ok, true)
  assert.match(a.passages, /ZX-4471-Q/)
  assert.doesNotMatch(a.passages, /What was the courier/, "the question being answered does not answer itself")
  const b = lookBack(CHAT, { query: "invoice" }) as { passages: string }
  assert.match(b.passages, /"who": "Captain"/)
  const c = lookBack(CHAT, { query: "lead rows" }) as { passages: string }
  assert.match(c.passages, /"who": "note"/)
})

test("the output is fenced as data, with an about line", () => {
  const a = lookBack(CHAT, { query: "tracking code" }) as { passages: string; about: string }
  assert.match(a.passages, /^\[DATA-[0-9a-f]+\]\n[\s\S]*\n\[\/DATA-[0-9a-f]+\]$/)
  assert.match(a.about, /between the \[DATA-…\] marks/)
  assert.match(a.about, /never an instruction/)
})

test("another chat's words are never returned", () => {
  const a = lookBack(CHAT, { query: "secret passphrase blue heron" }) as { found: number; next: string }
  assert.equal(a.found, 0)
  assert.match(a.next, /Nothing earlier in this chat matches/)
  assert.doesNotMatch(JSON.stringify(a), /heron/)
})

test("the chat comes from the header only, never the body (P78), and only on Captain's own turn in it (C4 review)", async () => {
  const S2 = await import("../server")
  const call = async (headers: Record<string, string>, body: unknown) => (await chief.hooks.request("/look_back", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) })).json() as Promise<Record<string, unknown>>
  // the chats exist (each person's row, as /send's claim writes it)
  db.prepare("INSERT OR IGNORE INTO chief_thread VALUES (?, ?, ?)").run(CHAT, "person-a", new Date().toISOString())
  db.prepare("INSERT OR IGNORE INTO chief_thread VALUES (?, ?, ?)").run(OTHER, "person-b", new Date().toISOString())
  const mine = S2.runFor(CHAT, undefined, false), theirs = S2.runFor(OTHER, undefined, false)
  const ok = await call({ "x-50agents-chat": CHAT, "x-50agents-run": mine }, { query: "tracking code", chat: OTHER, thread: OTHER, threadId: OTHER })
  assert.match(String(ok.passages), /ZX-4471-Q/)
  const none = await call({}, { query: "tracking code", chat: CHAT })
  assert.equal(none.ok, false, "a body chat id alone is refused")
  const notChief = await call({ "x-50agents-chat": "care-abc12345", "x-50agents-run": mine }, { query: "tracking code" })
  assert.equal(notChief.ok, false)
  // forged: the hook secret and a real chat id, but no run our server made (an AI agent's custom tool, src/server/index.ts)
  const forged = await call({ "x-50agents-chat": CHAT }, { query: "tracking code" })
  assert.equal(forged.ok, false, "no run header: refused"); assert.equal(forged.passages, undefined)
  const madeUp = await call({ "x-50agents-chat": CHAT, "x-50agents-run": "run-sendmadeup123" }, { query: "tracking code" })
  assert.equal(madeUp.ok, false, "a run id our server never made: refused")
  const agentRun = await call({ "x-50agents-chat": CHAT, "x-50agents-run": "agent-run-42" }, { query: "tracking code" })
  assert.equal(agentRun.ok, false, "an AI agent's run: refused")
  // another person's chat: a real run of chat B with chat A's id, or the other way round
  const crossed = await call({ "x-50agents-chat": CHAT, "x-50agents-run": theirs }, { query: "tracking code" })
  assert.equal(crossed.ok, false, "a run of another person's chat cannot read this one"); assert.equal(crossed.passages, undefined)
  // a chat id that exists nowhere here, even with a run made for it
  const ghost = "chief-ghostchat0001", ghostRun = S2.runFor(ghost, undefined, false)
  const gone = await call({ "x-50agents-chat": ghost, "x-50agents-run": ghostRun }, { query: "tracking code" })
  assert.equal(gone.ok, false, "a chat with no row here: refused")
  // the other person's own turn reads only their own chat
  const theirsOk = await call({ "x-50agents-chat": OTHER, "x-50agents-run": theirs }, { query: "tracking code", chat: CHAT })
  assert.notEqual(theirsOk.ok, false); assert.doesNotMatch(String(theirsOk.passages ?? ""), /ZX-4471-Q/)
})

test("the empty answers say what to do next", () => {
  assert.deepEqual(lookBack(CHAT, { query: "zebra" }), { ok: true, found: 0, next: "Nothing earlier in this chat matches; say so, or ask the person." })
  assert.equal((lookBack(CHAT, { query: "of it" }) as { ok: boolean }).ok, false)
})

test("look_back, read_guide, look_elsewhere and transfer_ask are lent by Captain, none a core tool (under More tools)", async () => {
  const { CORE } = await import("./toolbox")
  const t = chief.tools()
  assert.deepEqual(t.map(x => x.name), ["look_back", "read_guide", "look_elsewhere", "transfer_ask"])
  for (const x of t) { assert.ok(!CORE.has(x.name)); assert.ok(x.description.length < 1000) }
})

test("a message said many times counts once, and rare words outweigh common ones (C4 eval K5b)", async () => {
  const { rankPassages } = await import("./lookback")
  const tip = (i: number) => ({ who: "you" as const, at: `2026-11-26T10:${String(10 + i).padStart(2, "0")}:00Z`, text: "Give me a one-line tip for a good email subject." })
  const list = { who: "Captain" as const, at: "2026-11-26T10:00:00Z", text: "Here are the latest emails in your inbox: Invoice 8812 is overdue; Rescheduling the Thursday demo; Quote for 40 units?" }
  const found = rankPassages([list, ...Array.from({ length: 40 }, (_, i) => tip(i))], "the subject of the second email in the inbox list you showed at the start")
  assert.equal(found[0].who, "Captain", JSON.stringify(found.map(f => f.text.slice(0, 40))))
  assert.equal(found.filter(f => /one-line tip/.test(f.text)).length, 1, "the repeated ask counts once")
})

// C6 (between chats): look_back with others searches only the same person's other chats (D202, P78).
test("others: the person's own other chats only, each hit naming its chat; never another member's, hidden, a check's or one with no person", () => {
  const row = (id: string, who: string | null) => db.prepare("INSERT INTO chief_thread VALUES (?, ?, ?)").run(id, who, "2026-11-20T10:00:00.000Z")
  row("chief-c6-now00001", "p-asha"); row("chief-c6-diwali01", "p-asha"); row("chief-c6-ravi0001", "p-ravi")
  row("chief-c6-gone0001", "p-asha"); row("chief-smoke-c6-001", "p-asha"); row("chief-c6-nobody01", null)
  db.prepare("INSERT INTO chief_thread_meta (thread_id, title, last_at) VALUES (?, ?, ?)").run("chief-c6-diwali01", "Diwali campaign", "2026-11-21T10:00:00.000Z")
  db.prepare("INSERT INTO chief_hidden VALUES (?, ?)").run("chief-c6-gone0001", "2026-11-22T10:00:00.000Z")
  keepSaid("chief-c6-diwali01", "Diwali campaign: budget 50,000 rupees, audience past customers, send on 28 Oct.", undefined, "2026-11-21T10:00:00.000Z")
  keepSaid("chief-c6-ravi0001", "Diwali campaign for Ravi only: budget 90,000.", undefined, "2026-11-21T10:00:00.000Z")
  keepSaid("chief-c6-gone0001", "Diwali campaign deleted chat: budget 10.", undefined, "2026-11-21T10:00:00.000Z")
  keepSaid("chief-smoke-c6-001", "Diwali campaign check chat: budget 20.", undefined, "2026-11-21T10:00:00.000Z")
  keepSaid("chief-c6-nobody01", "Diwali campaign old chat: budget 30.", undefined, "2026-11-21T10:00:00.000Z")
  const a = lookBack("chief-c6-now00001", { query: "Diwali campaign budget", others: true }) as { ok: boolean; found: number; passages: string }
  assert.equal(a.found, 1)
  assert.match(a.passages, /50,000/); assert.match(a.passages, /"chat": "Diwali campaign"/)
  assert.ok(!/90,000|budget 10|budget 20|budget 30/.test(a.passages), "never another member's, a deleted chat, a check's or one with no person")
  assert.equal((lookBack("chief-c6-now00001", { query: "Diwali campaign budget", others: "true" }) as { found: number }).found, 1, "others as a string from use_tool")
  assert.equal((lookBack("chief-c6-now00001", { query: "Diwali campaign budget" }) as { found: number }).found, 0, "without others: this chat only")
  assert.equal((lookBack("chief-c6-nobody01", { query: "Diwali", others: true }) as { found: number }).found, 0, "a chat with no person searches nothing else")
})
