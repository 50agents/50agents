// Agents A2 part 6: a double tap on an approved send in Needs you sends once. The real Needs you route and Tasks' own
// onNeed, on a throwaway database: the same card answered twice at once acts once (Needs you closes the item in one update,
// and Tasks moves the task from "needs" to "held" in one update, so the second tap finds nothing to do).
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "agents-a2-tap-"))
await (await import("@/test-stubs")).offline()
const { migrate, db } = await import("@/server/db")
const { features } = await import("@/server/registry")
const activity = (await import("@/features/activity/server")).default
const needs = await import("@/features/needs/server")
const tasks = await import("@/features/tasks/server")
migrate("activity", activity.migrations!); migrate("needs", needs.default.migrations!); migrate("tasks", tasks.default.migrations!)
features.push({ id: "tasks", onNeed: tasks.default.onNeed } as never)

const answer = (id: string, body: unknown) => needs.default.api!.request(`/${id}/answer`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
const newSend = () => {
  const id = Number(db.prepare(`INSERT INTO tasks_task (kind, title, app, app_name, action, action_name, input, labels, to_whom, status, by, created_at, asks, owner)
    VALUES ('action', 'Email Ravi', 'gmail', 'Gmail', 'Send_Email', 'Send Email', ?, '{}', 'ravi@x.example', 'needs', 'Collector', ?, 1, 'agent-tap')`)
    .run(JSON.stringify({ to: "ravi@x.example", subject: "Invoice", body: "Hi" }), new Date().toISOString()).lastInsertRowid)
  const need = needs.openNeed({ feature: "tasks", kind: "action", title: "Email Ravi", choices: [{ id: "approve", label: "Send" }, { id: "decline", label: "Not now" }], payload: { taskId: id } })
  db.prepare("UPDATE tasks_task SET need_id = ? WHERE id = ?").run(need, id)
  return { id, need }
}

test("answering the same send card twice at once approves it once: one hold, one timer to run it", async () => {
  const { id, need } = newSend()
  const timers: number[] = []
  const real = globalThis.setTimeout
  globalThis.setTimeout = ((fn: () => void, ms?: number, ...rest: unknown[]) => { if ((ms ?? 0) >= 1000) { timers.push(ms!); return 0 as never } return real(fn, ms, ...rest) }) as typeof setTimeout
  let codes: number[]
  try { codes = (await Promise.all([answer(need, { choice: "approve" }), answer(need, { choice: "approve" })])).map(r => r.status) } finally { globalThis.setTimeout = real }
  assert.deepEqual(codes.sort(), [200, 409], "the second tap is told it was already answered")
  assert.equal(timers.length, 1, "the send is set to run once")
  assert.equal((db.prepare("SELECT status FROM tasks_task WHERE id = ?").get(id) as { status: string }).status, "held")
})

test("Tasks' own answer is idempotent too: onNeed twice for one task holds it once", async () => {
  const { id } = newSend()
  let timers = 0
  const real = globalThis.setTimeout
  globalThis.setTimeout = ((fn: () => void, ms?: number, ...rest: unknown[]) => { if ((ms ?? 0) >= 1000) { timers++; return 0 as never } return real(fn, ms, ...rest) }) as typeof setTimeout
  try {
    const a = { id: "n", kind: "action", choice: "approve", fields: {}, payload: { taskId: id } }
    await Promise.all([tasks.default.onNeed!(a), tasks.default.onNeed!(a)])
    await tasks.default.onNeed!({ ...a, choice: "decline" })
  } finally { globalThis.setTimeout = real }
  assert.equal(timers, 1)
  assert.equal((db.prepare("SELECT status FROM tasks_task WHERE id = ?").get(id) as { status: string }).status, "held", "a late Decline does not undo an approval")
})
