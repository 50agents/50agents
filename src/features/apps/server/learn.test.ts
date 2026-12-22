// 1f-b item 5: what a duty run teaches the app's brief. No model, no network: Agents' three exports are stand-ins here
// (their own tests live in Agents); the kv and the lines are the real ones.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "apps-learn-"))
let learnFromRun: typeof import("./learn")["learnFromRun"]
before(async () => {
  const m = await import("@/server/db"); const S = await import("./store"); m.migrate("apps", S.MIGRATIONS)
  ;({ learnFromRun } = await import("./learn"))
})
const duty = { key: "chase", title: "Chases unpaid invoices" }
const mk = (o: { steps?: { app: string; action: string }[]; failed?: string[]; wrote?: boolean | null | Error; keptBy?: number }) => {
  const lines: { app: string; heading: string; line: string }[] = []
  return { lines, api: {
    dutyRecipe: (_a: string, _k: string, run?: number) => (o.keptBy != null && run !== o.keptBy ? [] : o.steps ?? []), failedSteps: () => o.failed ?? [],
    appendBrief: async (app: string, heading: string, line: string) => { if (o.wrote instanceof Error) throw o.wrote; if (o.wrote === null || o.wrote === false) return o.wrote as boolean | null; lines.push({ app, heading, line }); return true } } }
}

test("a good run adds one What works line; the same recipe again adds none; a changed one adds one", async () => {
  const a = mk({ steps: [{ app: "gmail", action: "Search_Email_Messages" }, { app: "gmail", action: "Send_Email" }] })
  await learnFromRun("app-1", "agent-1", duty, { id: 1, status: "done", endedAt: "2026-11-27T10:00:00.000Z" }, a.api)
  assert.deepEqual(a.lines, [{ app: "app-1", heading: "What works", line: "Chases unpaid invoices: worked on 2026-11-27 with gmail Search_Email_Messages, gmail Send_Email" }])
  await learnFromRun("app-1", "agent-1", duty, { id: 2, status: "done", endedAt: "2026-11-28T10:00:00.000Z" }, a.api)
  assert.equal(a.lines.length, 1, "the same recipe on a later day is not written again")
  const b = mk({ steps: [{ app: "gmail", action: "Send_Email" }] })
  await learnFromRun("app-1", "agent-1", duty, { id: 3, status: "done", endedAt: "2026-11-29T10:00:00.000Z" }, b.api)
  assert.equal(b.lines.length, 1); assert.match(b.lines[0].line, /worked on 2026-11-29 with gmail Send_Email$/)
  const other = mk({ steps: [{ app: "gmail", action: "Send_Email" }] })
  await learnFromRun("app-1", "agent-1", { key: "other", title: "Other duty" }, { id: 4, status: "done" }, other.api)
  assert.equal(other.lines.length, 1, "each duty keeps its own line")
})

test("a failed run adds one What to avoid line with tool names only, once per different failure", async () => {
  const a = mk({ failed: ["run_action", "records_add"] })
  await learnFromRun("app-2", "agent-2", duty, { id: 10, status: "failed", endedAt: "2026-11-27T10:00:00.000Z" }, a.api)
  assert.deepEqual(a.lines, [{ app: "app-2", heading: "What to avoid", line: "Chases unpaid invoices: failed on 2026-11-27 at run_action, records_add" }])
  await learnFromRun("app-2", "agent-2", duty, { id: 11, status: "failed", endedAt: "2026-11-28T10:00:00.000Z" }, a.api)
  assert.equal(a.lines.length, 1)
})

test("nothing but titles, dates, app and action names and tool names: a name that is words, an input or a value is dropped", async () => {
  const a = mk({ steps: [{ app: "gmail", action: "Send_Email to ravi@x.co about Invoice 42" }, { app: "slack", action: "Post_Message" }], failed: ["run_action", "Hi Ravi, your invoice 42 is late"] })
  await learnFromRun("app-3", "agent-3", duty, { id: 20, status: "done", endedAt: "2026-11-27T10:00:00.000Z" }, a.api)
  await learnFromRun("app-3", "agent-3", duty, { id: 21, status: "failed", endedAt: "2026-11-27T10:00:00.000Z" }, a.api)
  assert.deepEqual(a.lines.map(l => l.line), ["Chases unpaid invoices: worked on 2026-11-27 with slack Post_Message", "Chases unpaid invoices: failed on 2026-11-27 at run_action"])
  for (const l of a.lines) assert.ok(!/ravi|invoice 42|@/i.test(l.line.replace(/^Chases unpaid invoices/, "")))
})

test("a run that stopped or is running writes nothing; a run with no steps or no failed steps writes nothing", async () => {
  const a = mk({ steps: [{ app: "gmail", action: "Send_Email" }], failed: ["run_action"] })
  for (const status of ["stopped", "running"]) await learnFromRun("app-4", "agent-4", duty, { id: 30, status }, a.api)
  const none = mk({})
  await learnFromRun("app-4", "agent-4", duty, { id: 31, status: "done" }, none.api); await learnFromRun("app-4", "agent-4", duty, { id: 32, status: "failed" }, none.api); await learnFromRun("app-4", "agent-4", duty, { id: 33, status: "waits" }, none.api)
  assert.equal(a.lines.length + none.lines.length, 0)
})

test("1h: a run that waits for a send's yes writes What works when it kept its recipe this run, and nothing when it did not", async () => {
  const kept = mk({ steps: [{ app: "gmail", action: "Send_Email" }], keptBy: 40 })
  await learnFromRun("app-5", "agent-5", duty, { id: 40, status: "waits", endedAt: "2026-11-27T10:00:00.000Z" }, kept.api)
  assert.deepEqual(kept.lines, [{ app: "app-5", heading: "What works", line: "Chases unpaid invoices: worked on 2026-11-27 with gmail Send_Email" }])
  const old = mk({ steps: [{ app: "gmail", action: "Send_Email" }], keptBy: 1 }) // the recipe is an older run's (the 10ead05 guard)
  await learnFromRun("app-6", "agent-6", duty, { id: 41, status: "waits" }, old.api)
  assert.equal(old.lines.length, 0)
  const failed = mk({ steps: [{ app: "gmail", action: "Send_Email" }], failed: ["run_action"] })
  await learnFromRun("app-7", "agent-7", duty, { id: 42, status: "failed", endedAt: "2026-11-27T10:00:00.000Z" }, failed.api)
  assert.deepEqual(failed.lines.map(l => l.heading), ["What to avoid"]) // failed stays What to avoid
})
