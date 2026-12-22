import test from "node:test"
import assert from "node:assert/strict"
import { columnNeed, columnQuestion, headerFor, COL_YES, COL_OTHER, COL_SKIP } from "./column-need"
import type { Step } from "./plan"

const log = (say: string, fields: Record<string, unknown> = {}) => ({ name: "log", type: "action", app: "google-sheets", action: "Add_New_Row_to_Sheet", say, fields } as unknown as Step)
const LEAVE = ["Employee name", "Start date", "End date", "Status", "Notified"]

test("P164: a log step that says email, in a tab with no email column, needs one, named after the tab's own style", () => {
  const n = columnNeed(log("Log the email and other details with the employee name"), LEAVE)
  assert.deepEqual(n, { step: "log", header: "Employee email", kind: "email" })
})
test("no need when the tab has one, when the step already fills one, or when its words do not say email", () => {
  assert.equal(columnNeed(log("Log the email"), [...LEAVE, "Employee email"]), null)
  assert.equal(columnNeed(log("Log the email", { "column_name.Contact email": { from: "x" } }), [...LEAVE, "Contact email"]), null) // fills one the tab has
  assert.equal(columnNeed(log("Add the request to the sheet"), LEAVE), null)
})
test("only a row-adding step in a Sheets tab is read; a step that sends an email is not logging one", () => {
  assert.equal(columnNeed({ name: "s", type: "action", app: "gmail", action: "Send_Email", say: "Email the employee", fields: {} } as unknown as Step, LEAVE), null)
  assert.equal(columnNeed({ name: "s", type: "ai", say: "Pick out the email" } as unknown as Step, LEAVE), null)
})
test("the header follows the sheet's naming, else Email", () => {
  assert.equal(headerFor(LEAVE), "Employee email")
  assert.equal(headerFor(["Name", "Phone"]), "Email")
  assert.equal(headerFor(["Customer Name", "Total"]), "Customer Email")
  assert.equal(headerFor([]), "Email")
})
test("the question says the tab, the column and the three taps", () => {
  assert.equal(columnQuestion("Leave", "Employee email"), `"Leave" has no email column. Add an "Employee email" column to it?\n- ${COL_YES}\n- ${COL_OTHER}\n- ${COL_SKIP}`)
})

test("P164: the answer to the question adds the column once, puts it among the chosen ones, or does what the other taps say", async () => {
  const { answerColumn } = await import("./builder")
  const colAsk = { step: "log", header: "Employee email", app: "google-sheets", action: "Add_New_Row_to_Sheet", spreadsheet: "s1", sheet: "0", tab: "Leave", count: 5 }
  const setup = { cards: [], answers: { "1": { grid_Id: { value: "0", label: "Leave" }, column_selected: { value: ["Employee name", "Status"], label: "Employee name, Status" } } } } as never
  let made: Record<string, unknown> | null = null
  const yes = await answerColumn({ colAsk, setup }, COL_YES, async i => { made = i })
  assert.deepEqual(made, { spreadsheetId: "s1", sheetId: "0", insertIndex: 5, columnHeader: "Employee email" })
  assert.match(yes!.how, /column_name\.Employee email/)
  assert.equal(yes!.patch.colAsk, undefined)
  assert.deepEqual((yes!.patch.setup as { answers: Record<string, Record<string, { value: unknown }>> }).answers["1"].column_selected.value, ["Employee name", "Status", "Employee email"])
  const failed = await answerColumn({ colAsk, setup }, COL_YES, async () => { throw new Error("no access") })
  assert.match(failed!.how, /failed \(no access\): log without the email/)
  assert.match((await answerColumn({ colAsk, setup }, COL_SKIP, async () => { throw new Error("must not make") }))!.how, /Log without the email/)
  assert.match((await answerColumn({ colAsk, setup }, COL_OTHER, async () => { throw new Error("must not make") }))!.how, /another tab/)
  assert.equal(await answerColumn({ colAsk, setup }, "Something else", async () => ({})), null)
  assert.equal(await answerColumn({ setup }, COL_YES, async () => ({})), null)
})

test("rerun 4: a step that already fills a column the tab lacks is the need, named as the plan named it", () => {
  const filled = log("Add the request and email to the leave log", { "column_name.Employee name": { from: "x" }, "column_name.Employee email": { from: "y" } })
  assert.deepEqual(columnNeed(filled, LEAVE), { step: "log", header: "Employee email", kind: "email" })
  assert.equal(columnNeed(filled, [...LEAVE, "Employee email"]), null)
  assert.equal(columnNeed(filled, [...LEAVE, "employee EMAIL"]), null)
})
