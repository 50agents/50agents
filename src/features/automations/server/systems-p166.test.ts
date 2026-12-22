// P166 (rerun 5, 1 Dec): a replay of part 2's cards. Part 1 (log leave requests) chose the sheet, the tab and the first-row switch and
// wrote five columns; part 2's two Sheets cards still asked "does your first row contain column name?" (twice), "which column has
// a unique value for each leave request?" and "which column should be marked after the email is sent?".
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { it } from "node:test"
import assert from "node:assert/strict"
import type { Plan } from "./plan"
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "system-p166-"))
process.env.WORKSPACE_ID ??= "ws-test-p166"
const { migrate } = await import("@/server/db")
const S = await import("./store")
migrate("automations", S.MIGRATIONS)
const Y = await import("./system")

const f = (key: string, label: string, o: Record<string, unknown> = {}) => ({ key, label, kind: "pick", required: true, fromAccount: true, needs: [], ...o }) as never
const card = (key: string, kind: "event" | "action", fields: unknown[]) => ({ step: key, app: "google-sheets", appName: "Google Sheets", key, kind, say: "", account: "Acct", fields }) as never as import("./setup").SetupCard
const COLS = ["Employee name", "Start date", "End date", "Status", "Notified"]
const part1 = { title: "Log", starts: [{ type: "event", app: "typeform", event: "When_a_form_is_submitted", inputs: { form_id: "cgOb5r0i" }, say: "" }], steps: [
  { name: "log", type: "action", say: "Add the request", app: "google-sheets", action: "Add_New_Row_to_Sheet", fields: { spreadsheet_Id: { fixed: "s1" }, grid_Id: { fixed: "0" }, column_key: { fixed: "true", json: true }, column_selected: { fixed: JSON.stringify(COLS), json: true } } }] } as unknown as Plan
const shared = Y.sharedFrom(part1, 1)

const part2Cards = () => [
  card("Row_Added_Or_Updated", "event", [f("spreadSheet_id", "Spreadsheet"), f("sheet_id", "Sheet", { needs: ["spreadSheet_id"] }), f("column_key", "Does your first row contain column name?", { kind: "choice", fromAccount: false, options: [{ label: "Yes", value: true }, { label: "No", value: false }] }), f("unique_field", "Which column has a unique value for each leave request?", { required: false })]),
  card("Update_Spreadsheet_Row", "action", [f("spreadsheet_Id", "Spreadsheet"), f("grid_Id", "Sheet"), f("column_key", "Does the first row contain column names?", { kind: "choice", fromAccount: false, options: [{ label: "Yes", value: true }, { label: "No", value: false }] }), f("column_selected", "Which column should be marked after the email is sent?", { kind: "multi" })]),
]

it("part 1 shares the sheet, the tab and the first-row switch, and its columns are read from its plan", () => {
  assert.deepEqual(shared.filter(s => s.app === "google-sheets").map(s => s.field).sort(), ["column_key", "grid_Id", "spreadsheet_Id"])
  assert.deepEqual(Y.writtenColumns(part1), COLS)
})

it("P166: part 2's two Sheets cards ask nothing: the switch is part 1's, the unique list is left empty, Notified is the column it marks", async () => {
  const first = Y.fixShared(part2Cards(), shared, COLS)
  // the start's tab is `sheet_id` where part 1 said `grid_Id`: suggested, then fixed once the real list for the fixed file has it (P142)
  assert.deepEqual(first.cards.flatMap(c => c.fields.map(x => x.key)), ["sheet_id"])
  const { cards, fixed } = await Y.confirmSharedTabs(first.cards, first.fixed, async () => ({ options: [{ value: "0" }] }))
  assert.deepEqual(cards.flatMap(c => c.fields.map(x => x.key)), [])
  const upd = fixed.find(x => x.key === "Update_Spreadsheet_Row")!
  assert.deepEqual(upd.answers.column_selected, { value: ["Notified"], label: "Notified" })
  assert.deepEqual(upd.answers.column_key, { value: true, label: "Yes" })
  assert.deepEqual(fixed.find(x => x.key === "Row_Added_Or_Updated")!.answers.column_key, { value: true, label: "Yes" })
})

it("without a Notified column in part 1's list, the update still asks which column; a first row that is not names is carried as No", async () => {
  const first = Y.fixShared(part2Cards(), shared, ["Employee name", "Status"])
  const { cards } = await Y.confirmSharedTabs(first.cards, first.fixed, async () => ({ options: [{ value: "0" }] }))
  assert.deepEqual(cards.flatMap(c => c.fields.map(x => x.key)), ["column_selected"])
  const no = Y.sharedFrom({ ...part1, steps: [{ ...(part1.steps[0] as object), fields: { ...(part1.steps[0] as { fields: object }).fields, column_key: { fixed: "false", json: true } } }] } as unknown as Plan, 1)
  assert.deepEqual(Y.fixShared(part2Cards(), no, COLS).fixed.find(x => x.key === "Row_Added_Or_Updated")!.answers.column_key, { value: false, label: "No" })
})

it("the handoff and the conflict check do not carry the columns, only what is shared", () => {
  assert.doesNotMatch(Y.handoff("Log", shared), /Employee name/)
})
