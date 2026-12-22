// The automations misses of the D410 gate run (slice automations-misses-1210, 10 Dec): each test names the case it comes from.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "misses-test-"))
process.env.WORKSPACE_ID ??= "ws-test-misses"
const { db, migrate } = await import("@/server/db")
const conn = await import("@/features/connections/server")
migrate("connections", conn.default.migrations!)
const { accountsOf, givenAddress, TO_ME } = await import("./setup")
const { senderFor } = await import("./builder")
const { columnNeed } = await import("./column-need")
const { check, compile, pathsOf } = await import("./plan")
const { shows, whenKeys, readable, uncomment } = await import("../when")
type Plan = import("./plan").Plan
type Known = import("./plan").Known
type Ids = import("./plan").Ids
type Step = import("./plan").Step

// ---- A01, A09: a card asking who the person is ----
test("A01, A09: a typed box asking which Gmail user they are is never theirs to type; Captain's wordings read as the person", () => {
  const box = { key: "to", label: "Which Gmail user are you?", kind: "text", fromAccount: false }
  assert.equal(givenAddress(box, "find error emails and send the summary"), true, "whatever the words: the builder has their address")
  assert.equal(givenAddress({ ...box, fromAccount: true }, ""), false, "a pick from their account (Slack's user) stays")
  assert.equal(givenAddress({ key: "to", label: "Who should get it?", kind: "text" }, "email my client the invoice"), false)
  for (const w of ["email the summary to the account owner", "email the count to my own connected Gmail address", "send it to the owner"]) assert.match(w, TO_ME, w)
  assert.doesNotMatch("when an invoice lands in your inbox, forward it to the accountant", TO_ME)
})

// ---- A04: a card that is not shown pins no account ----
const add = (auth: string, account: string) => db.prepare("INSERT INTO connections_link (auth_id, slug, service_id, app, script_id, status, account, connected_at) VALUES (?, 'gmail', 'svc', 'Gmail', ?, 'ok', ?, ?)").run(auth, `s-${auth}`, account, new Date().toISOString())
add("a-old", "me@old.com"); add("a-new", "me@new.com") // the newest is new.com
test("A04: reading a card's accounts pins nothing, so a send-only reminder goes from the account it is addressed to", () => {
  const got = accountsOf("gmail", "draft-a04ab")
  assert.equal(got.accounts?.length, 2)
  assert.equal(got.used, got.accounts!.find(a => a.used)!.id, "the newest, ticked")
  assert.equal(conn.pinnedOf("draft-a04ab", "gmail"), undefined, "not pinned until the card is shown")
  senderFor({ starts: [{ type: "schedule", say: "Every Friday" }], title: { fixed: "x" }, steps: [{ name: "r", type: "action", say: "Remind you", app: "gmail", action: "Send_Email", fields: { to: { fixed: "me@old.com" } } }] } as never, "draft-a04ab")
  assert.deepEqual(conn.accountAddresses("gmail", "draft-a04ab"), ["me@old.com"], "senderFor picked the recipient's own account")
  assert.equal(accountsOf("gmail", "agent-x").used, undefined, "a change never pins")
})

// ---- C02: a plan on mail logs the email itself ----
test("C02: on a mail start, 'email details' is the email that came in; an address reading still asks; a form start as before", () => {
  const log = (say: string) => ({ name: "log", type: "action", app: "google-sheets", action: "Add_New_Row_to_Sheet", say, fields: {} } as unknown as Step)
  const BILLING = ["Received", "Subject", "Summary"]
  assert.equal(columnNeed(log("Add billing email details to the Billing sheet"), BILLING, true), null)
  assert.deepEqual(columnNeed(log("Log the sender's email and the subject"), BILLING, true), { step: "log", header: "Email", kind: "email" })
  assert.deepEqual(columnNeed(log("Log the email address and the subject"), BILLING, true), { step: "log", header: "Email", kind: "email" })
  assert.deepEqual(columnNeed(log("Log the email and other details with the employee name"), ["Employee name", "Status"]), { step: "log", header: "Employee email", kind: "email" }, "P164, a form start")
})

// ---- C03: a comparison with another value in braces ----
const invoices = [{ Invoice: "TEST-1001", Date: "2026-11-01", Status: "Unpaid" }, { Invoice: "TEST-1002", Date: "2026-12-05", Status: "Unpaid" }]
const known: Known = {
  actions: { "google-sheets": { Fetch_Rows: { fields: ["spreadsheet_id"], required: ["spreadsheet_id"] } }, slack: { Send_Direct_Message: { fields: ["userId", "message"], required: ["userId", "message"] } } },
  events: {},
}
const ids: Ids = { action: (app, key) => ({ actionId: `row-${app}-${key}`, authId: "auth-1" }), aiActionId: "row-ai", builtin: () => ({ actionId: "row-pause", fields: ["x"] }), tz: "Asia/Kolkata" }
async function run(p: Plan, actions: Record<string, (x: { inputData: Record<string, unknown> }) => unknown>) {
  const res: Record<string, unknown> = {}
  const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor
  for (const s of compile(p, ids)) {
    const names = s.service_action_functions.map(f => f.name)
    const fn = new AsyncFunction("context", ...names, s.code)
    try { res[s.stepname] = await fn({ req: { body: {} }, res }, ...names.map(n => actions[n])) } catch (e) { res[s.stepname] = { error: String((e as Error).message) } }
  }
  return res
}
const c03 = (values: string[], op = "less_than"): Plan => ({
  starts: [{ type: "schedule", say: "Every Monday" }], title: { fixed: "Invoices" },
  steps: [
    { name: "invoices", type: "action", say: "Read the invoices", app: "google-sheets", action: "Fetch_Rows", fields: { spreadsheet_id: { fixed: "s1" } } },
    { name: "cutoff", type: "set", say: "Work out the 30-day cutoff", values: { iso: { fixed: "2026-11-09T19:31:25.000Z" } } },
    { name: "tell", type: "action", say: "Tell you on Slack", app: "slack", action: "Send_Direct_Message", each: { over: "invoices", max: 25 },
      when: { all: [{ path: "item.Status", op: "equals", values: ["unpaid"] }, { path: "item.Date", op: op as never, values }] },
      fields: { userId: { fixed: "U1" }, message: { text: "{item.Invoice} is over 30 days old" } } },
  ],
} as Plan)
test("C03: less_than \"{cutoff.iso}\" compares each invoice's date with the cutoff, not with its words", async () => {
  assert.deepEqual(check(c03(["{cutoff.iso}"]), known), [])
  // the compiled steps name their app functions themselves: the read answers the rows, the Slack one records each message
  const names = compile(c03(["{cutoff.iso}"]), ids).flatMap(s => s.service_action_functions.map(f => f.name))
  const sent: string[] = []
  const acts = Object.fromEntries(names.map(n => [n, /invoices/i.test(n) ? () => invoices : ({ inputData }: { inputData: Record<string, unknown> }) => { sent.push(String(inputData.message)); return { ok: true } }]))
  await run(c03(["{cutoff.iso}"]), acts)
  assert.deepEqual(sent, ["TEST-1001 is over 30 days old"], "1 Nov is before the 9 Nov cutoff; 5 Dec is not")
  // before: the words "{cutoff.iso}" sort after any date, so nothing was ever over 30 days
  const before = c03(["{cutoff.iso}"])
  assert.ok(!JSON.stringify(compile(before, ids)).includes('"{cutoff.iso}"'), "never compiled as the words")
})
test("C03: the check holds such a value: a path the run has, and only for greater_than or less_than", () => {
  assert.match(check(c03(["{cutoff.nope}"]), known).join("\n"), /step "cutoff" answers only iso/)
  assert.match(check(c03(["{cutoff.iso}"], "equals"), known).join("\n"), /only greater_than or less_than compare with/)
  assert.deepEqual(check(c03(["2026-11-09"]), known), [], "fixed words as before")
  assert.ok(pathsOf)
})

// ---- C05: viaSocket's template comment in a show-rule ----
test("C05: a show-rule's comment is no part of it: Calendly's group shows only for scope group", () => {
  const when = "// eg:- context.inputData.name === 'john' \n  context.inputData.scope === 'group'"
  assert.equal(uncomment(when), "context.inputData.scope === 'group'")
  assert.deepEqual(whenKeys(when), ["scope"], "never the example's name")
  assert.equal(readable(when), true)
  assert.equal(shows(when, { scope: "user" }), false)
  assert.equal(shows(when, { scope: "group" }), true)
  assert.equal(uncomment("// eg:- context.inputData.name === 'john'"), "", "a comment alone is no condition")
  assert.equal(shows("/* note */ context.inputData.scope === 'group'", { scope: "user" }), false)
})
