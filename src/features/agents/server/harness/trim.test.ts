// A13: an oversize answer is cut before the model gets it, and a call that failed the same way twice is not made
// a third time. The proxy parts on a throwaway database.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { ANSWER_MAX, trimAnswer, failKey } from "./trim"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "agents-trim-"))
let S: typeof import("../store"), St: typeof import("./steps")
before(async () => {
  const { migrate } = await import("@/server/db")
  S = await import("../store")
  migrate("agents", S.MIGRATIONS)
  St = await import("./steps")
})

// 200 made-up rows, as a Sheets read answers
const rows = Array.from({ length: 200 }, (_, i) => ({ row: i + 2, name: `Bench customer ${i}`, email: `bench${i}@example.invalid`, last_order: "2026-11-02", note: "A made-up row for the A13 test, about one line of text." }))

test("a small answer is untouched", () => {
  const a = { ok: true, result: rows.slice(0, 5) }
  assert.deepEqual(trimAnswer(a), { answer: a, cut: false })
})

test("a 200-row answer is cut under the limit, keeps its first rows in order and says how many there were", () => {
  const { answer, cut } = trimAnswer({ ok: true, result: { values: rows } })
  const a = answer as { ok: boolean; result: { values: typeof rows }; trimmed: { total: number; shown: number; next: string } }
  assert.equal(cut, true)
  assert.ok(JSON.stringify(a).length <= ANSWER_MAX, `${JSON.stringify(a).length}`)
  assert.equal(a.ok, true)
  assert.equal(a.trimmed.total, 200)
  assert.equal(a.result.values.length, a.trimmed.shown)
  assert.ok(a.trimmed.shown >= 3)
  assert.deepEqual(a.result.values[0], rows[0])
  assert.match(a.trimmed.next, /run_code/)
})

test("a bare list and one long text are cut too", () => {
  const list = trimAnswer(rows).answer as { result: unknown[]; trimmed: { total: number } }
  assert.equal(list.trimmed.total, 200)
  const text = trimAnswer({ ok: true, body: "x".repeat(50_000) }).answer as { body: string }
  assert.ok(text.body.length < 2_100)
  assert.match(text.body, /cut: 50000 characters/)
})

test("failKey folds numbers and case", () => assert.equal(failKey("Error 50213: Row Not Found"), failKey("error 50299: row not found")))

test("through the proxy: the model gets the cut answer, the trace keeps the full size and it is no failure", async () => {
  const a = S.createAgent({ kind: "agent", name: "Test A13 trim", face: "writer", job: "x", apps: ["google_sheets"], wake: { type: "manual" }, config: {}, build: [] })
  const run = S.startRun(a.id, "now")
  const pass = async () => ({ status: 200, text: JSON.stringify({ ok: true, result: rows }) })
  const got = await St.step("tasks/run_action", run, {}, JSON.stringify({ app: "google_sheets", action: "List_Rows_in_Sheet", inputs: { spreadsheet: "x" } }), pass) as { trimmed?: { total: number } }
  assert.equal(got.trimmed?.total, 200)
  const t = St.traceOf(run).at(-1)!
  assert.equal(t.ok, true)
  assert.equal(t.note, St.TRIMMED)
  assert.ok(t.size > ANSWER_MAX)
  assert.deepEqual(St.unrecoveredOf(run), [])
})

test("through the proxy: the same call failing the same way twice is not made a third time", async () => {
  const a = S.createAgent({ kind: "agent", name: "Test A13 fails", face: "writer", job: "x", apps: ["google_sheets"], wake: { type: "manual" }, config: {}, build: [] })
  const run = S.startRun(a.id, "now")
  let calls = 0
  const pass = async () => { calls++; return { status: 200, text: JSON.stringify({ ok: false, error: `Row ${1000 + calls} not found` }) } }
  const body = JSON.stringify({ app: "google_sheets", action: "Get_Row", inputs: { row: 9 } })
  await St.step("tasks/run_action", run, {}, body, pass)
  await St.step("tasks/run_action", run, {}, body, pass)
  const third = await St.step("tasks/run_action", run, {}, body, pass) as { ok: boolean; error: string }
  assert.equal(calls, 2, "the third was not made")
  assert.equal(third.ok, false)
  assert.match(third.error, /failed 2 times the same way/)
  assert.equal(St.traceOf(run).at(-1)!.note, St.REPEAT_FAIL)
  // another call is still made
  await St.step("tasks/run_action", run, {}, JSON.stringify({ app: "google_sheets", action: "Get_Row", inputs: { row: 10 } }), pass)
  assert.equal(calls, 3)
})

test("an oversize answer with no list and no long text is not marked cut", () => {
  const big: Record<string, string> = {}
  for (let i = 0; i < 2000; i++) big[`k${i}`] = "x".repeat(10)
  const r = trimAnswer(big, 1000)
  assert.equal(r.cut, false)
})

test("through the proxy: a send that failed twice is made again once its words change, and a refused call is no failure", async () => {
  const a = S.createAgent({ kind: "agent", name: "Test A13 send", face: "writer", job: "x", apps: ["gmail"], wake: { type: "manual" }, config: {}, build: [] })
  const run = S.startRun(a.id, "schedule")
  let calls = 0
  const pass = async () => { calls++; return { status: 200, text: JSON.stringify({ ok: false, error: "invalid field" }) } }
  const send = (body: string) => JSON.stringify({ app: "gmail", action: "Send_Email", inputs: { to: "me@example.com", subject: "Hi", body } })
  await St.step("tasks/run_action", run, {}, send("one"), pass)
  await St.step("tasks/run_action", run, {}, send("one"), pass)
  await St.step("tasks/run_action", run, {}, send("one"), pass)
  assert.equal(calls, 2, "the same send a third time is not made")
  assert.equal(St.failedOf(run).length, 2, "the refused call is not counted as a failure")
  await St.step("tasks/run_action", run, {}, send("fixed words"), pass)
  assert.equal(calls, 3, "a corrected send is made")
})

test("through the proxy: two different object errors are not one failure", async () => {
  const a = S.createAgent({ kind: "agent", name: "Test A13 objerr", face: "writer", job: "x", apps: ["google_sheets"], wake: { type: "manual" }, config: {}, build: [] })
  const run = S.startRun(a.id, "now")
  let calls = 0
  const pass = async () => { calls++; return { status: 200, text: JSON.stringify({ ok: false, error: { code: calls } }) } }
  const body = JSON.stringify({ app: "google_sheets", action: "Get_Row", inputs: { row: 1 } })
  for (let i = 0; i < 3; i++) await St.step("tasks/run_action", run, {}, body, pass)
  assert.equal(calls, 3)
})
