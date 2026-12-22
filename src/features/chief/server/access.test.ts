import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

// P78 (22 Nov): Captain's chats are private to each person, on a throwaway database. viaSocket is a stand-in that says
// whether it already holds messages under an id.
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "chief-access-"))
const W = await import("@/server/workspace")
const { migrate, db } = await import("@/server/db")
migrate("chief", (await import("../server")).default.migrations)
const { mayOpen, visible } = await import("./access")
const { hasChatted } = await import("../server")

type Person = import("@/server/workspace").Person
const w = W.legacy()
const owner: Person = { id: "p-owner", name: "Asha", email: "asha@example.com", role: "Owner" }
const a: Person = { id: "p-a", name: "Ravi", email: "ravi@example.com", role: "Member" }
const b: Person = { id: "p-b", name: "Meera", email: "meera@example.com", role: "Member" }
const as = <T,>(p: Person, fn: () => T) => W.inWorkspace(w, p, fn)
const row = (id: string, who: string | null) => db.prepare("INSERT INTO chief_thread VALUES (?, ?, ?)").run(id, who, new Date().toISOString())
const held = new Set<string>()
const has = async (id: string) => held.has(id)

row("chief-accessA0001", a.id)
row("chief-accessB0001", b.id)
row("chief-accessOld01", null) // made before sign-in

test("two people: A's chat is not in B's list, and B is refused on A's id", async () => {
  assert.ok(as(a, visible).has("chief-accessA0001"))
  assert.ok(!as(b, visible).has("chief-accessA0001"), "B's list leaves out A's chat")
  assert.ok(as(b, visible).has("chief-accessB0001"))
  held.add("chief-accessA0001")
  assert.equal(await as(b, () => mayOpen("chief-accessA0001", has)), false, "B can't open, send to, stop or hide A's chat")
  assert.equal(await as(a, () => mayOpen("chief-accessA0001", has)), true)
})

test("an id with no row opens only while viaSocket has nothing under it (a new chat), and never when viaSocket can't say", async () => {
  assert.equal(await as(b, () => mayOpen("chief-accessNew01", has)), true, "a brand new chat, before its first send")
  held.add("chief-accessStray") // a chat this server never made: a local run on new space's viaSocket user
  assert.equal(await as(b, () => mayOpen("chief-accessStray", has)), false, "a member can't read or claim it")
  assert.equal(await as(owner, () => mayOpen("chief-accessStray", has)), false, "nor the Owner: /cleanup is the Owner's way to keep one")
  const down = async () => { throw new Error("viaSocket is down") }
  assert.equal(await as(b, () => mayOpen("chief-accessNew02", down)), false, "refused, not leaked")
})

test("a chat with no person (before sign-in) is the Owner's: no other member lists or opens it", async () => {
  held.add("chief-accessOld01")
  assert.ok(as(owner, visible).has("chief-accessOld01"))
  assert.equal(await as(owner, () => mayOpen("chief-accessOld01", has)), true)
  for (const p of [a, b]) {
    assert.ok(!as(p, visible).has("chief-accessOld01"), `${p.name} doesn't see it`)
    assert.equal(await as(p, () => mayOpen("chief-accessOld01", has)), false, `${p.name} can't open it`)
  }
  assert.ok(!as(owner, visible).has("chief-accessA0001"), "the Owner doesn't see a member's own chat either")
})

test("hasChatted counts only this person's chats, so another member's or an old unowned chat doesn't mark them", () => {
  const c: Person = { id: "p-c", name: "Kiran", email: "kiran@example.com", role: "Member" }
  assert.equal(as(c, hasChatted), false)
  assert.equal(as(a, hasChatted), true)
})

// Security check round (P78, 22 Nov)
const { claim, chatOwner, seesChat } = await import("./access")
const chief = (await import("../server")).default

test("a send claims a new chat before anything goes to viaSocket: two people on one new id, one wins", async () => {
  const [x, y] = await Promise.all([as(a, () => claim("chief-accessRace1", has)), as(b, () => claim("chief-accessRace1", has))])
  assert.equal([x, y].filter(Boolean).length, 1, "exactly one of them owns it")
  const winner = x ? a : b, loser = x ? b : a
  held.add("chief-accessRace1")
  assert.equal(await as(loser, () => mayOpen("chief-accessRace1", has)), false)
  assert.equal(await as(winner, () => mayOpen("chief-accessRace1", has)), true)
})

test("a send that fails after viaSocket kept the message never locks its person out", async () => {
  assert.equal(await as(a, () => claim("chief-accessFail1", has)), true) // the claim comes before the send
  held.add("chief-accessFail1") // the send timed out, but viaSocket kept the message
  assert.equal(await as(a, () => mayOpen("chief-accessFail1", has)), true, "still theirs")
  assert.equal(await as(a, () => claim("chief-accessFail1", has)), true, "Try again sends")
})

test("the live stream opens only for a chat the person may open (viaSocket's pass never reaches the browser)", async () => {
  const r = await as(b, () => chief.api.request("/threads/chief-accessA0001/live"))
  assert.equal(r.status, 400)
  const s = await as(b, () => chief.api.request("/socket"))
  assert.notEqual(s.status, 200, "the workspace-wide pass is gone")
})

test("an unowned chat's Needs you items go to the Owner; another screen names a chat only to its person", () => {
  W.authDb.prepare("INSERT OR IGNORE INTO member (workspace, person, role, at, joined_at) VALUES (?, ?, 'Owner', ?, ?)").run(w.id, owner.id, "2026-11-01", "2026-11-01")
  assert.equal(chatOwner("chief-accessOld01"), owner.id)
  assert.equal(chatOwner("chief-accessA0001"), a.id)
  assert.equal(chatOwner("chief-accessNone1"), null)
  assert.equal(as(a, () => seesChat("chief-accessA0001")), true)
  assert.equal(as(b, () => seesChat("chief-accessA0001")), false, "Memory hides A's chat id from B")
  assert.equal(as(b, () => seesChat("chief-accessOld01")), false)
  assert.equal(as(owner, () => seesChat("chief-accessOld01")), true)
})

test("a live stream relays a chat's events only to its person: B's stream on A's new id ends once A's send claims it", async () => {
  const { liveCheck } = await import("./access")
  assert.equal(as(b, () => liveCheck("chief-accessLive1")), "skip", "no row yet: nothing is relayed, nothing to relay")
  assert.equal(await as(a, () => claim("chief-accessLive1", has)), true) // A sends
  assert.equal(as(b, () => liveCheck("chief-accessLive1")), "end", "B's open stream ends")
  assert.equal(as(a, () => liveCheck("chief-accessLive1")), "relay")
  assert.equal(as(owner, () => liveCheck("chief-accessOld01")), "relay")
  assert.equal(as(a, () => liveCheck("chief-accessOld01")), "end")
})

test("Memory reaches Captain's rule by path the way the server runs it (tsx from source)", async () => {
  const url = new URL("../../memory/server.ts", import.meta.url)
  const m = await import(new URL("../chief/server.ts", url).href) as { seesChat?: unknown }
  assert.equal(typeof m.seesChat, "function")
})
