// sendOfNeed (1h, P54): the one read-only export Apps uses to see how a send ended.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "tasks-sendofneed-"))
await (await import("@/test-stubs")).offline()
const { migrate, db } = await import("@/server/db")
const tasks = await import("./server")
migrate("tasks", tasks.default.migrations!)
const add = (status: string, needId: string | null, runAt: string | null = null) => Number(db.prepare("INSERT INTO tasks_task (kind, title, status, run_at, by, created_at, owner, need_id) VALUES ('action', ?, ?, ?, 'Collector', ?, 'agent-1', ?)").run(`t-${status}`, status, runAt, new Date().toISOString(), needId).lastInsertRowid)

test("sendOfNeed gives the status and run time of the task behind a need, null when there is none", () => {
  add("scheduled", "need-aaa", "2026-12-01T09:00:00.000Z"); add("done", "need-bbb")
  assert.deepEqual(tasks.sendOfNeed("need-aaa"), { status: "scheduled", runAt: "2026-12-01T09:00:00.000Z", owner: "agent-1" })
  assert.deepEqual(tasks.sendOfNeed("need-bbb"), { status: "done", runAt: null, owner: "agent-1" })
  assert.equal(tasks.sendOfNeed("need-nope"), null)
})

test("with several tasks for one need, the newest is the answer; and it changes nothing", () => {
  add("held", "need-ccc"); add("failed", "need-ccc")
  const before = db.prepare("SELECT COUNT(*) AS n FROM tasks_task").get() as { n: number }
  assert.equal(tasks.sendOfNeed("need-ccc")!.status, "failed")
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM tasks_task").get() as { n: number }).n, before.n)
})
