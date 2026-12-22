// A12: quiet wakes. The check qualifies in code, "empty" is strict (fail open), only scheduled wakes read it, every
// FULL_EVERY-th wake runs in full, and a change to the apps, job or instructions removes it. Throwaway database, no AI.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "agents-check-"))
await (await import("@/test-stubs")).offline()
let C: typeof import("./check"), S: typeof import("../store")

const catalog: import("./check").Catalog = {
  appInfo: async slug => slug === "gmail" ? { serviceId: "svc-gm", name: "Gmail", actions: [
    { key: "Search_Emails", name: "Search emails", type: "action" }, { key: "Send_Email", name: "Send email", type: "action" },
    { key: "Delete_Email", name: "Delete email", type: "action" }, { key: "Get_Emails_Sorted", name: "Sorted", type: "action" },
    { key: "New_Email_Arrives", name: "New email", type: "trigger" }] } : null,
  fieldsOf: async (_s, key) => key === "Search_Emails" ? [{ key: "query", required: true }, { key: "max", required: false }] : [],
}
const ok = { apps: ["gmail", "slack"], catalog, asks: (k: string) => /^(send|delete)/i.test(k) || k === "Get_Emails_Sorted" }
const raw = (o: object) => JSON.stringify(o)

before(async () => {
  const D = await import("@/server/db")
  S = await import("../store"); C = await import("./check")
  D.migrate("agents", S.MIGRATIONS)
  ;(await import("../deps")).depsForTest({ memory: { setInstructions: async () => {}, instructions: async () => "same", removeOwner: async () => {}, afterRun: async () => {} } as never })
  const K = await import("../kinds")
  K.registerKind({ kind: "ai-test", word: "test", face: "ai", faces: ["writer"], when: "test", async run() { return { status: "done", recap: "ok" } } })
})

test("cleanCheck keeps a real read in one of the plan's apps", async () => {
  const r = await C.cleanCheck(raw({ app: "Gmail", action: "Search_Emails", inputs: { query: "is:unread" } }), ok)
  assert.deepEqual(r, { check: { app: "gmail", action: "Search_Emails", inputs: { query: "is:unread" }, name: "Gmail" } })
})

test("cleanCheck refuses each way a check can be wrong, with a sentence, never a throw", async () => {
  const dropped = async (o: unknown, more: { catalog?: import("./check").Catalog | null; asks?: (k: string) => boolean } = {}) => { const r = await C.cleanCheck(o, { ...ok, ...more }) as { dropped?: string }; assert.ok(r.dropped, JSON.stringify(o)); return r.dropped! }
  assert.match(await dropped("not json"), /JSON/)
  assert.match(await dropped(raw([1])), /object/)
  assert.match(await dropped(raw({ app: "gmail" })), /app and an action/)
  assert.match(await dropped(raw({ app: "hubspot", action: "Search_Emails" })), /not one of the plan's apps/)
  assert.match(await dropped(raw({ app: "slack", action: "Search_Emails" })), /not an app viaSocket knows/)
  assert.match(await dropped(raw({ app: "gmail", action: "Made_Up", inputs: { query: "x" } })), /no action "Made_Up"/)
  assert.match(await dropped(raw({ app: "gmail", action: "New_Email_Arrives" })), /no action/, "a start is not an action")
  assert.match(await dropped(raw({ app: "gmail", action: "Send_Email", inputs: {} })), /not a read/)
  assert.match(await dropped(raw({ app: "gmail", action: "Delete_Email", inputs: {} })), /not a read/)
  assert.match(await dropped(raw({ app: "gmail", action: "Get_Emails_Sorted", inputs: {} })), /counted as a change/, "Tasks' own rule")
  assert.match(await dropped(raw({ app: "gmail", action: "Search_Emails", inputs: {} })), /does not give query/)
  assert.match(await dropped(raw({ app: "gmail", action: "Search_Emails", inputs: { query: "x".repeat(2100) } })), /longer than 2,000/)
  assert.match(await dropped(raw({ app: "gmail", action: "Search_Emails", inputs: "{bad" })), /JSON object/)
  assert.match(await dropped(raw({ app: "gmail", action: "Search_Emails", inputs: { query: "a" } }), { catalog: null }), /could not be read/)
  const boom = { ...catalog, fieldsOf: async () => { throw new Error("catalog down") } }
  assert.match(await dropped(raw({ app: "gmail", action: "Search_Emails", inputs: { query: "a" } }), { catalog: boom }), /could not be verified/)
  // an asks rule that throws counts as a change
  assert.match(await dropped(raw({ app: "gmail", action: "Search_Emails", inputs: { query: "a" } }), { asks: () => { throw new Error("x") } }), /counted as a change/)
})

const answer = (o: object) => ({ status: "done", harness: "Step 1 of 24.", ...o })
test("isEmpty is true only for an ok answer with nothing in it", () => {
  assert.equal(C.isEmpty(answer({ result: "[]" })), true, "an empty list")
  assert.equal(C.isEmpty(answer({ result: JSON.stringify({ emails: [], nextPageToken: null }) })), true, "an object whose only list is empty")
  assert.equal(C.isEmpty(answer({ emails: [] })), true, "the answer's own fields, spread")
  assert.equal(C.isEmpty(answer({ result: JSON.stringify({ count: 0 }) })), true, "a count of 0")
  assert.equal(C.isEmpty(answer({ result: JSON.stringify({ total: 0, rows: [] }) })), true)
  assert.equal(C.isEmpty(answer({ result: "{\"x\":1}", found_nothing: "matched nothing" })), true, "found_nothing")
  assert.equal(C.isEmpty(answer({ result: "[1]" })), false, "a list with something")
  assert.equal(C.isEmpty(answer({ result: JSON.stringify({ emails: [{ id: 1 }] }) })), false)
  assert.equal(C.isEmpty(answer({ result: JSON.stringify({ count: 0, emails: [{ id: 1 }] }) })), false, "a count that disagrees with a full list")
  assert.equal(C.isEmpty(answer({ result: JSON.stringify({ a: [], b: [] }) })), false, "two lists: not the only list")
  assert.equal(C.isEmpty(answer({ result: JSON.stringify({ name: "x" }) })), false, "a non-list object")
  assert.equal(C.isEmpty(answer({ result: "No emails found" })), false, "non-JSON")
  assert.equal(C.isEmpty(answer({})), false, "nothing to read")
  assert.equal(C.isEmpty({ error: "boom", result: "[]" }), false, "an error")
  assert.equal(C.isEmpty({ status: "failed", result: "[]" }), false, "a failed answer")
  assert.equal(C.isEmpty({ status: "waiting_for_approval", result: "[]" }), false)
  assert.equal(C.isEmpty({ ok: false, result: "[]" }), false)
  assert.equal(C.isEmpty("[]"), false)
  assert.equal(C.isEmpty(null), false)
})

test("a picked place wins over the check's own input", () => {
  const check = { app: "google-sheets", action: "Lookup_Rows", inputs: { spreadsheet_id: "guess", tab: "Sheet1" }, name: "Google Sheets" }
  const places = [{ app: "google-sheets", thing: "the list", action: "x", values: { spreadsheetId: { value: "REAL", label: "Customers" }, other: { value: "nope", label: "n" } } }]
  assert.deepEqual(C.withPlaces(check, places), { spreadsheet_id: "REAL", tab: "Sheet1" }, "only a field the check names is replaced")
  assert.deepEqual(C.withPlaces(check, [{ ...places[0], app: "slack" }]), check.inputs, "another app's place is left")
})

test("readEmpty sends the read and fails open on a slow, failed or odd answer", async () => {
  const check = { app: "gmail", action: "Search_Emails", inputs: { query: "is:unread" }, name: "Gmail" }
  let body = ""
  assert.equal(await C.readEmpty(check, [], async b => { body = b; return answer({ result: "[]" }) }), true)
  const sent = JSON.parse(body) as { app: string; action: string; inputs: string }
  assert.equal(sent.app, "gmail"); assert.deepEqual(JSON.parse(sent.inputs), { query: "is:unread" })
  assert.equal(await C.readEmpty(check, [], async () => answer({ result: "[1]" })), false)
  assert.equal(await C.readEmpty(check, [], async () => { throw new Error("down") }), false)
  assert.equal(await C.readEmpty(check, [], () => new Promise(r => setTimeout(() => r(answer({ result: "[]" })), 200)), 20), false, "slower than the limit is not empty")
})

test("only a scheduled wake reads the check, and every FULL_EVERY-th runs in full", () => {
  const config = { check: { app: "gmail", action: "Search_Emails", inputs: { query: "is:unread" }, name: "Gmail" } }
  assert.equal(C.FULL_EVERY, 4)
  assert.equal(C.shouldCheck("schedule", config, 0).do, "check")
  assert.equal(C.shouldCheck("schedule", config, 2).do, "check")
  assert.equal(C.shouldCheck("schedule", config, 3).do, "full", "after 3 skips in a row")
  for (const why of ["now", "first", "trial", "Care ran it again", "Work from your task list", "A follow-up you set came due", "Carrying on from your last run, which ran out of steps", "A new email arrived", "Its address was called", "Asked from Captain"]) assert.equal(C.shouldCheck(why, config, 0).do, "none", why)
  assert.equal(C.shouldCheck("schedule", {}, 0).do, "none", "no check")
  assert.equal(C.shouldCheck("schedule", { check: { app: "gmail" } }, 0).do, "none", "a malformed check")
})

test("skips are counted per agent and reset", () => {
  assert.equal(C.skipsOf("agent-a"), 0)
  assert.equal(C.addSkip("agent-a"), 1); assert.equal(C.addSkip("agent-a"), 2)
  assert.equal(C.skipsOf("agent-b"), 0)
  C.resetSkips("agent-a")
  assert.equal(C.skipsOf("agent-a"), 0)
})

test("a change to the apps or the job drops the check and says so; a name change keeps it", async () => {
  const check = { app: "gmail", action: "Search_Emails", inputs: { query: "is:unread" }, name: "Gmail" }
  const make = () => S.createAgent({ kind: "ai-test", name: "Test check", face: "writer", job: "Summarise unread mail", apps: ["gmail"], wake: { type: "schedule", days: ["mon"], time: "09:00" } as never, config: { check }, build: [], app: null })
  const a = make()
  await S.change(a.id, { name: "Test check renamed" }, "you", "Renamed")
  assert.deepEqual(S.getAgent(a.id)!.config.check, check, "a name change keeps it")
  C.addSkip(a.id)
  const n = await S.change(a.id, { job: "Summarise unread mail and flag invoices" }, "you", "Changed its job")
  assert.equal(S.getAgent(a.id)!.config.check, undefined)
  assert.equal(C.skipsOf(a.id), 0)
  assert.match(S.versionsOf(a.id).find(v => v.n === n)!.what, /Changed its job\. Its quick check was removed; it now runs the model on every wake/)
  const b = make()
  await S.change(b.id, { apps: ["gmail", "slack"] }, "you", "Added Slack")
  assert.equal(S.getAgent(b.id)!.config.check, undefined, "new apps")
  const c = make()
  await S.change(c.id, { instructions: "same" }, "you", "Same words")
  assert.deepEqual(S.getAgent(c.id)!.config.check, check, "instructions repeated as they are change nothing")
  await S.change(c.id, { instructions: "Different words" }, "you", "New words")
  assert.equal(S.getAgent(c.id)!.config.check, undefined, "new instructions")
  // an agent with no check says nothing about one
  const d = S.createAgent({ kind: "ai-test", name: "Test none", face: "writer", job: "x", apps: [], wake: { type: "manual" } as never, config: {}, build: [], app: null })
  const m = await S.change(d.id, { job: "y" }, "you", "Job")
  assert.doesNotMatch(S.versionsOf(d.id).find(v => v.n === m)!.what, /quick check/)
})

test("Undo brings the check back with the version it belonged to", async () => {
  const check = { app: "gmail", action: "Search_Emails", inputs: { query: "is:unread" }, name: "Gmail" }
  const a = S.createAgent({ kind: "ai-test", name: "Test undo", face: "writer", job: "Summarise", apps: ["gmail"], wake: { type: "manual" } as never, config: { check }, build: [], app: null })
  await S.change(a.id, { name: "First change" }, "you", "First")
  const n = await S.change(a.id, { job: "Another job" }, "you", "Job")
  assert.equal(S.getAgent(a.id)!.config.check, undefined)
  await S.undo(a.id, n)
  assert.deepEqual(S.getAgent(a.id)!.config.check, check)
})

test("Gmail's empty search (no messages list, resultSizeEstimate 0) is empty", () => {
  assert.equal(C.isEmpty({ status: "done", result: { resultSizeEstimate: 0 } }), true)
  assert.equal(C.isEmpty({ status: "done", result: { resultSizeEstimate: 2, messages: [{ id: "a" }, { id: "b" }] } }), false)
})
