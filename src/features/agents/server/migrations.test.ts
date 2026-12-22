// Migrations are tracked by position (src/server/db.ts apply: agents:<i+1>), so a new one must go at the end. A live
// workspace has every shipped one; upgrading it must run only the new ones and leave every table in place (stage 2's
// manager check, 22 Nov: one inserted mid-list was never run on live, and every AI agent run would have failed).
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "agents-migrations-"))

/** How many agents migrations are live (on origin/main) when this test was last updated. Raise it as each batch ships. */
const LIVE = 24

test("a live workspace upgrades: only the new migrations run, and every new table is there", async () => {
  const { migrate, db } = await import("@/server/db")
  const S = await import("./store")
  assert.ok(S.MIGRATIONS.length >= LIVE)
  assert.match(S.MIGRATIONS[LIVE - 1], /agents_change_chat/, "the last live migration keeps its place")
  migrate("agents", S.MIGRATIONS.slice(0, LIVE)) // as a live workspace has it today
  const a = S.createAgent({ kind: "agent", name: "Old", face: "writer", job: "x", apps: [], wake: { type: "manual" }, build: [] })
  migrate("agents", S.MIGRATIONS) // this branch's code starts on it
  assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'agents_seen_fact'").get(), "agents_seen_fact made on upgrade")
  assert.deepEqual(S.factChanges(a.id, [{ path: "facts/a", text: "A." }]), [])
  S.deleteAgent(a.id) // clears every agents_* table it lists, the new one included
  assert.equal(S.getAgent(a.id), undefined)
})
