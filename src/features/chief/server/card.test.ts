import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

// Ticket (a), 27 Nov: a tap the app build card already acted on reaches the chat's ledger through /card, with no Captain
// turn (each was about 18.5 credits on live); only the chat's own person may write there (P78).
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "chief-card-"))
const W = await import("@/server/workspace")
const { migrate, db } = await import("@/server/db")
const chief = (await import("../server")).default
migrate("chief", chief.migrations)
const { givenOf } = await import("./ledger")

type Person = import("@/server/workspace").Person
const w = W.legacy()
const a: Person = { id: "p-card-a", name: "Ravi", email: "ravi@example.com", role: "Member" }
const b: Person = { id: "p-card-b", name: "Meera", email: "meera@example.com", role: "Member" }
const as = <T,>(p: Person, fn: () => T) => W.inWorkspace(w, p, fn)
db.prepare("INSERT INTO chief_thread VALUES (?, ?, ?)").run("chief-cardA00001", a.id, new Date().toISOString())
const post = (p: Person, body: unknown) => as(p, () => chief.api.request("/card", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }))

test("a card tap goes in the ledger word for word, and starts no turn", async () => {
  const r = await post(a, { threadId: "chief-cardA00001", message: "Who will use it: Just me" })
  assert.equal(r.status, 200)
  assert.deepEqual(givenOf("chief-cardA00001").map(g => ({ ...g })), [{ label: "Who will use it", value: "Just me" }])
})

test("another person's chat, a bad id or an empty note is refused and writes nothing", async () => {
  assert.equal((await post(b, { threadId: "chief-cardA00001", message: "Who will use it: Everyone" })).status, 400)
  assert.equal((await post(a, { threadId: "not-a-chat", message: "x: y" })).status, 400)
  assert.equal((await post(a, { threadId: "chief-cardA00001", message: "  " })).status, 400)
  assert.equal((await post(a, { threadId: "chief-cardA00001", message: "x".repeat(2001) })).status, 400)
  assert.deepEqual(givenOf("chief-cardA00001").map(g => ({ ...g })), [{ label: "Who will use it", value: "Just me" }])
})
