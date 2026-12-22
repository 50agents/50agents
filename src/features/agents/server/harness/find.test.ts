// find_action's ranking (H3): words in the key and name count most; the app's order breaks ties.
import { test } from "node:test"
import assert from "node:assert/strict"
import { rank, words, shortDescription, cut, compactInputs, tipsFor, answerOf } from "./find"
import { STATE_TIP } from "@/features/tasks/tips"

const A = [
  { key: "List_all_Mails", name: "List All Mails", description: "List emails newest first" },
  { key: "Create_Email_Draft", name: "Create Email Draft", description: "Save an email as a Gmail draft" },
  { key: "Search_Email_Messages", name: "Search_Email_Messages", description: "Search Gmail by filters" },
  { key: "Add_Row", name: "Add Row", description: "Add a row to a sheet" },
]
test("words: plain, singular, with the same meaning folded", () => {
  assert.deepEqual(words("Find my unread Emails"), ["search", "search", "email"])
  assert.deepEqual(words("read mail"), ["search", "email"])
  assert.deepEqual(words("Create_Email_Draft"), ["create", "email", "draft"])
})
test("rank picks by meaning, not order", () => {
  assert.equal(rank(A, "search unread email")[0].key, "Search_Email_Messages")
  assert.equal(rank(A, "save a draft reply")[0].key, "Create_Email_Draft")
  assert.equal(rank(A, "add a row to the sheet")[0].key, "Add_Row")
  assert.equal(rank(A, "")[0].key, "List_all_Mails") // nothing asked: the app's own order
})

test("rank: a read of unread mail is the search, not getting one message by id (live, 20 Nov)", () => {
  const G = [
    { key: "Get_Gmail_Message_by_ID", name: "Get Gmail Message by ID", description: "Get one Gmail message by Message ID" },
    { key: "List_all_Mails", name: "List All Mails", description: "List emails from the connected Gmail account" },
    { key: "Search_Email_Messages", name: "Search_Email_Messages", description: "Search Gmail by filters or an AI-written query; returns matching emails" },
    { key: "Send_Email", name: "Send Email", description: "Send an email" },
  ]
  assert.equal(rank(G, "search/read unread email messages without modifying them")[0].key, "Search_Email_Messages")
  assert.equal(rank(G, "send an email summary")[0].key, "Send_Email")
  assert.equal(rank(G, "get one message by its id")[0].key, "Get_Gmail_Message_by_ID")
})


test("shortDescription: the label goes, the from-clause and the id note stay", () => {
  const s = shortDescription("Spreadsheet — The spreadsheet to add rows to. from List Spreadsheets: the spreadsheet's id — An id from the user's account, not a display name.")
  assert.ok(s.includes("The spreadsheet to add rows to"), s)
  assert.ok(s.includes("from List Spreadsheets"), s)
  assert.ok(s.includes("an id, not a name"), s)
  assert.ok(!s.includes("Spreadsheet —"), s)
  assert.ok(!s.includes("An id from the user's account"), s)
})

test("shortDescription: an Only when part stays verbatim, one example only", () => {
  const only = shortDescription("Label — Only when: x === true")
  assert.ok(only.includes("Only when: x === true"), only)
  const ex = shortDescription("Label — Max rows — Example: 3 — Example: 3")
  assert.equal(ex.split("Example: 3").length - 1, 1, ex)
})

test("shortDescription: no example when the text already says e.g.", () => {
  const s = shortDescription("Label — Pick a color, e.g. red — Example: blue")
  assert.ok(!s.includes("Example:"), s)
})

test("shortDescription: a long description is cut to 161 chars or less at a sentence end or with an ellipsis", () => {
  const long = "Lorem ipsum dolor sit amet consectetur adipiscing elit. ".repeat(8).trim()
  const s = shortDescription(long)
  assert.ok(s.length <= 161, `length ${s.length}`)
  assert.ok(s.endsWith(".") || s.endsWith("…"), s)
  assert.equal(cut("short text", 160), "short text")
})

test("compactInputs: one line per field, nested objects and lists", () => {
  const schema = {
    type: "object", required: ["a"],
    properties: {
      a: { type: "string", description: "A — the a" },
      b: { enum: ["x", "y z"], description: "B — pick" },
      c: { type: "array", items: { enum: ["from", "subject"] }, description: "C — fields" },
      d: { type: "object", properties: { e: { type: "number", description: "E — n" } }, description: "D — group" },
    },
  } as const
  const out = compactInputs(schema) as Record<string, any>
  assert.equal(out.a, "string*: the a")
  assert.ok(String(out.b).startsWith('one of x | "y z"'), out.b)
  assert.ok(String(out.c).includes("array of (one of from | subject)"), out.c)
  assert.equal(typeof out.d, "object")
  assert.ok(String(out.d._).startsWith("object"), out.d._)
  assert.ok(String(out.d.e).startsWith("number"), out.d.e)
})

test("compactInputs: undefined stays undefined; a schema without properties is returned as is", () => {
  assert.equal(compactInputs(undefined), undefined)
  const noProps = { type: "string" }
  assert.equal(compactInputs(noProps), noProps)
})

test("tipsFor: a read keeps the state tip and the search tip, drops the mark-read tip", () => {
  const all = [{ key: "Search_Email_Messages" }, { key: "Modify_Email_Labels" }, { key: "Add_Multiple_Rows" }]
  const tips = [STATE_TIP, "General tip.", "To mark read use Modify_Email_Labels.", "A search brings Modify_Email_Labels ids."]
  const r = tipsFor(tips, all, all[0])
  assert.ok(r.includes(STATE_TIP))
  assert.ok(r.includes("General tip."))
  assert.ok(r.includes("A search brings Modify_Email_Labels ids."))
  assert.ok(!r.includes("To mark read use Modify_Email_Labels."))
})

test("tipsFor: a write drops the state tip and keeps the general tip", () => {
  const all = [{ key: "Search_Email_Messages" }, { key: "Modify_Email_Labels" }, { key: "Add_Multiple_Rows" }]
  const tips = [STATE_TIP, "General tip.", "To mark read use Modify_Email_Labels.", "A search brings Modify_Email_Labels ids."]
  const r = tipsFor(tips, all, all[2])
  assert.ok(!r.includes(STATE_TIP))
  assert.ok(r.includes("General tip."))
})

test("answerOf: others as keys, inputs compacted, next names the chosen key", () => {
  const chosen = { key: "Add_Multiple_Rows", name: "Add Multiple Rows" }
  const others = [{ key: "Add_Row" }, { key: "Get_Row" }]
  const inputs = { inputs: { type: "object", required: ["a"], properties: { a: { type: "string", description: "A — the a" } } }, tips: [] }
  const r = answerOf("sheets", { actions: [chosen, ...others], tips: [] }, chosen, inputs, others) as any
  assert.deepEqual(r.others, ["Add_Row", "Get_Row"])
  assert.equal(r.inputs.a, "string*: the a")
  assert.equal(r.ok, true)
  assert.ok(String(r.next).includes("Add_Multiple_Rows"))
})

test("a source inside brackets stays whole; one that ends the text moves to the end", () => {
  const d = shortDescription("Spreadsheet — The spreadsheet to write to: enter its ID (from List Spreadsheets: the id, or from Create a Spreadsheet: spreadsheetId). Required.")
  assert.match(d, /from Create a Spreadsheet: spreadsheetId\)/)
  assert.doesNotMatch(d, /, or\. from/)
  assert.match(shortDescription("Sheet — The tab to use. from List Spreadsheet Tabs: the sheetId"), /The tab to use\. from List Spreadsheet Tabs$/)
})

// P155 (1 Dec): viaSocket shipped Sheets "Add Chart" and Docs "Insert Image"; the real entries, as the person's listing gives them.
const SHEETS = [
  { key: "Add_New_Row_to_Sheet", name: "Add New Row to Sheet", description: "Adds a new row to the bottom of a sheet" },
  { key: "Update_Multiple_Rows", name: "Update Multiple Rows", description: "Updates several rows of a sheet at once" },
  { key: "Permanently_Delete_Spreadsheet", name: "Permanently Delete Spreadsheet", description: "Deletes a spreadsheet for good" },
  { key: "Add_Chart", name: "Add Chart", description: "Adds a chart to a Google Sheets tab from a range of cells: the first column of the range gives the labels and each next column one data series" },
]
const DOCS = [
  { key: "Create_Tab_in_Document", name: "Create Tab in Document", description: "Creates a tab in a Google Doc" },
  { key: "Add_or_Replace_Text_In_Tab", name: "Add or Replace Text In Tab", description: "Adds or replaces text in a tab of a Google Doc" },
  { key: "Insert_an_Image_to_a_Specific_Location", name: "Insert an Image to a Specific Location", description: "Insert an image from a public URL into a Google Doc at the end or at a set index" },
]
test("rank: a chart in a sheet is Add Chart, whichever word the person uses (P155)", () => {
  for (const ask of ["add a chart of column B to my sheet", "plot column B"]) assert.equal(rank(SHEETS, ask)[0].key, "Add_Chart", ask)
  // "sheet" also stands for row, so a longer ask can tie with a row action; find_action shows the closest others too, so it stays in view
  for (const ask of ["make a pie chart from my sales sheet", "graph the totals in my spreadsheet"]) assert.ok(rank(SHEETS, ask).slice(0, 3).some(a => a.key === "Add_Chart"), ask)
})
test("rank: an image in a doc is Insert Image (P155)", () => {
  for (const ask of ["put this image in my doc", "insert a picture into the document"]) assert.equal(rank(DOCS, ask)[0].key, "Insert_an_Image_to_a_Specific_Location", ask)
  // "add" is also Add or Replace Text's verb, which counts most, so this one is not first; it stays in the closest others
  for (const ask of ["add a logo from this link to my doc", "add the photo at the end of the doc"]) assert.ok(rank(DOCS, ask).slice(0, 3).some(a => a.key === "Insert_an_Image_to_a_Specific_Location"), ask)
})
test("rank: a chart in a doc matches no Docs action, so Captain is not led to a wrong one by the image action (P155)", () => {
  assert.notEqual(rank(DOCS, "add a chart to my doc")[0].key, "Insert_an_Image_to_a_Specific_Location")
})
