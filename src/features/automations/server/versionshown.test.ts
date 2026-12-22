// A change's version card shows once in its chat (live proofs, 25 Nov: each version line and change card showed twice).
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { it } from "node:test"
import assert from "node:assert/strict"
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "versionshown-"))
process.env.WORKSPACE_ID ??= "ws-test-versionshown"
const { db } = await import("@/server/db")
const S = await import("./store")

it("knows whether a version's card is already in the chat", () => {
  assert.equal(S.versionShown("a1", 3), false) // no chat record at all
  db.exec("CREATE TABLE IF NOT EXISTS agents_message (id INTEGER PRIMARY KEY AUTOINCREMENT, agent TEXT NOT NULL, role TEXT NOT NULL, text TEXT NOT NULL, version INTEGER, at TEXT NOT NULL)")
  db.prepare("INSERT INTO agents_message (agent, role, text, version, at) VALUES (?, 'agent', 'Done.', ?, 'now')").run("a1", 3)
  assert.equal(S.versionShown("a1", 3), true)
  assert.equal(S.versionShown("a1", 4), false)
  assert.equal(S.versionShown("a2", 3), false)
})
