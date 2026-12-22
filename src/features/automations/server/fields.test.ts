// Builder v2 S1 (8 Dec): fields that resolve. The case is build-3d767696cdc0 (Testing 16, expense audit): the real Google
// Forms answer keyed its questions as viaSocket documents (every character other than a letter, digit or "_" becomes "_"),
// the builder wrote the question titles, and the check said only "use a path the real event has".
import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { canon, nearPaths, resolveEventPaths, topKeys } from "./fields"
import { check, eventPathSets, pathsOf, type Known, type Plan } from "./plan"

const answer = { responseId: "ACYDB", createTime: "2026-12-08T06:13:05.916Z", lastSubmittedTime: "2026-12-08T06:13:05.916606Z",
  __Expense_ID__: "Walk-123", __Expense_Amount__: "5000", Employee_Name_: "Sujal", __Expense_Date__: "2026-12-08", "Total (₹)?": "5000" }
const known: Known = {
  actions: { "google-sheets": { Add_New_Row_to_Sheet: { fields: ["spreadsheet_Id", "grid_Id", "column_selected"], required: ["spreadsheet_Id"] } } },
  events: { "google-forms:New_Form_Response": pathsOf(answer) },
}
const plan = (): Plan => ({
  starts: [{ type: "event", app: "google-forms", event: "New_Form_Response", inputs: { id: { fixed: "form1" } } as never, say: "A new expense comes in" }],
  title: { text: "Expense {event.Expense ID}" },
  steps: [
    { name: "audit", type: "ai", say: "Check the expense", ask: "Audit it", from: ["event.Expense ID", "event.Expense Amount"], out: ["status"] },
    { name: "save", type: "action", say: "Save it", app: "google-sheets", action: "Add_New_Row_to_Sheet", when: { path: "event.employee name", op: "not_empty" },
      fields: { spreadsheet_Id: { fixed: "sheet1" }, column_selected: { text: "{event.Expense ID} by {event.Employee Name} on {event.Expense Date}" } } },
  ],
} as unknown as Plan)

describe("fields that resolve", () => {
  it("matches a person's name for a field with the app's key", () => {
    assert.equal(canon("Expense ID"), canon("__Expense_ID__"))
    assert.deepEqual(nearPaths("Expense ID", pathsOf(answer)), ["__Expense_ID__"])
    assert.deepEqual(nearPaths("employee name", pathsOf(answer)), ["Employee_Name_"])
    assert.deepEqual(nearPaths("Receipt", pathsOf(answer)), [])
  })

  it("corrects every place a plan reads the field, and says so", () => {
    const p = plan()
    const notes = resolveEventPaths(p, eventPathSets(p, known))
    assert.equal(notes.length, 5, "Expense ID, Expense Amount, employee name, Employee Name, Expense Date")
    assert.match(notes.join("\n"), /event\.Expense ID is event\.__Expense_ID__ in the real event/)
    const s = JSON.stringify(p)
    assert.doesNotMatch(s, /event\.Expense ID|event\.Employee Name|event\.employee name|event\.Expense Amount|event\.Expense Date/)
    assert.match(s, /\{event\.__Expense_ID__\} by \{event\.Employee_Name_\} on \{event\.__Expense_Date__\}/)
    assert.deepEqual((p.steps[0] as unknown as { from: string[] }).from, ["event.__Expense_ID__", "event.__Expense_Amount__"])
    assert.equal((p.steps[1] as unknown as { when: { path: string } }).when.path, "event.Employee_Name_")
    assert.equal((p.title as { text: string }).text, "Expense {event.__Expense_ID__}")
    assert.deepEqual(check(p, known), [], "the corrected plan checks clean")
  })

  it("leaves a path that is already right, and one with two matches, alone", () => {
    const two = { ...answer, Expense_ID: "x" }
    const k: Known = { ...known, events: { "google-forms:New_Form_Response": pathsOf(two) } }
    const p = plan()
    const notes = resolveEventPaths(p, eventPathSets(p, k))
    assert.ok(!notes.some(n => n.startsWith("event.Expense ID ")), "two real fields match Expense ID: not guessed")
    assert.match(check(p, k).join("\n"), /"event\.Expense ID" is not in a real event; the event has event\.(__Expense_ID__|Expense_ID), event\.(__Expense_ID__|Expense_ID)/)
  })

  it("names what the event has when nothing matches, never a bare no", () => {
    const p = plan()
    ;(p.steps[0] as unknown as { from: string[] }).from = ["event.Receipt"]
    resolveEventPaths(p, eventPathSets(p, known))
    const errs = check(p, known).join("\n")
    assert.match(errs, /"event\.Receipt" is not in a real event; the event has event\.responseId, event\.createTime/)
    assert.match(errs, /event\.__Expense_ID__/)
    assert.doesNotMatch(errs, /use a path the real event has/)
  })

  it("accepts a real key with punctuation, accents or a long title", () => {
    const p = plan()
    ;(p.steps[0] as unknown as { from: string[] }).from = ["event.Total (₹)?"]
    resolveEventPaths(p, eventPathSets(p, known))
    assert.deepEqual(check(p, known), [])
  })

  it("lists at most 30 top-level names", () => {
    const many = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`q${i}`, "x"]))
    const keys = topKeys(pathsOf(many))
    assert.equal(keys.length, 31)
    assert.equal(keys.at(-1), "and 10 more")
  })

  it("never corrects when there is nothing real to match against", () => {
    const p = { ...plan(), starts: [{ type: "schedule", say: "Every morning" }] } as unknown as Plan
    assert.deepEqual(resolveEventPaths(p, []), [])
  })
})
