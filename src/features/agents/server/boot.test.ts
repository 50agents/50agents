// D338 review (26 Nov): Memory knows whose crew a member is as soon as Agents is loaded, with no run, tick or Memory call
// (before this, only deps()'s first lazy load installed it, and a member read and wrote its own space until then).
// A file of its own, so no test has replaced deps() with a stand-in first.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "agents-boot-"))

test("importing Agents installs the home resolver in Memory, with no run", async () => {
  const { migrate } = await import("@/server/db")
  const S = await import("./store")
  migrate("agents", S.MIGRATIONS)
  const mk = (kind: string, app?: string) => S.createAgent({ kind, name: kind, face: "writer", job: "x", apps: [], wake: { type: "manual" }, config: {}, build: [], ...(app ? { app } : {}) })
  const app = mk("app"), member = mk("agent", app.id)
  const memory = await import("@/features/memory/server/harness")
  assert.equal(memory.memoryHome(member.id), member.id, "before Agents loads, a member has only its own space")
  await import("../server")
  for (let i = 0; i < 50 && memory.memoryHome(member.id) === member.id; i++) await new Promise(r => setTimeout(r, 100))
  assert.equal(memory.memoryHome(member.id), app.id)
  assert.equal(memory.memoryHome(app.id), app.id)
})
