// P60 (20 Nov): a test that opens the database without a DATA_DIR of its own must never touch the worktree's data/:
// it reset the local legacy workspace to an empty viaSocket user. Here a child process under the test runner, started in a
// folder holding a real-looking data/auth.db, loads workspace.ts with no DATA_DIR; that auth.db must be left as it was.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { execFileSync } from "node:child_process"
import { pathToFileURL } from "node:url"
import { DatabaseSync } from "node:sqlite"

test("under the test runner, no DATA_DIR means a throwaway folder: the worktree's data/auth.db is not touched", () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "worktree-"))
  fs.mkdirSync(path.join(cwd, "data"))
  const file = path.join(cwd, "data", "auth.db")
  const real = new DatabaseSync(file)
  real.exec("CREATE TABLE workspace (id TEXT PRIMARY KEY, name TEXT, company_id TEXT, vs_user TEXT UNIQUE, dir TEXT, created_at TEXT, deleted_at TEXT, free_start INTEGER DEFAULT 1)")
  real.prepare("INSERT INTO workspace (id, name, vs_user, dir, created_at) VALUES ('legacy', 'viaSocket', 'ws-c10001', '', '2026-11-20')").run()
  real.close()
  const tsx = path.resolve("node_modules/tsx/dist/esm/index.mjs")
  const ws = path.resolve("src/server/workspace.ts")
  const env: NodeJS.ProcessEnv = { ...process.env, NODE_TEST_CONTEXT: "child-v8", WORKSPACE_ID: "" }
  delete env.DATA_DIR
  const out = execFileSync(process.execPath, ["--import", pathToFileURL(tsx).href, "-e", `const m = await import(${JSON.stringify(pathToFileURL(ws).href)}); console.log(m.DATA_DIR)`], { cwd, env, encoding: "utf8" }).trim()
  assert.ok(out.startsWith(os.tmpdir().replace(/\/$/, "")) || out.includes("50agents-test-"), `it used ${out}`)
  assert.notEqual(path.resolve(out), path.join(cwd, "data"))
  const after = new DatabaseSync(file)
  assert.equal((after.prepare("SELECT vs_user FROM workspace WHERE id = 'legacy'").get() as { vs_user: string }).vs_user, "ws-c10001")
  after.close()
})
