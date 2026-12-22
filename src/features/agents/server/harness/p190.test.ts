// P190 (9 Dec, the P189 walk on live new space): an AI agent asked find_action for "Read all customer rows", got
// Find_Subsheet, then called Lookup_Spreadsheet_Rows with no value, read its empty answer as "done" and said the 3-row sheet
// was empty. SHEETS is Google Sheets' catalog as viaSocket listed it for new space on 9 Dec (key, name, description, in its
// own order, triggers left out), so the ranking here is the ranking the run saw. On a throwaway database for the proxy part.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { rank, intentOf, isWriteAction, filterWithoutValue, emptyAnswer } from "./find"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "agents-p190-"))

const SHEETS = [
  {"key":"Permanently_Delete_Spreadsheet","name":"Permanently Delete Spreadsheet","description":"Permanently deletes a spreadsheet by ID, skipping Trash. Errors if it is not found or not permitted."},
  {"key":"Update_Multiple_Rows","name":"Update Multiple Rows","description":"Update cells in several rows of one sheet tab by row number, with one comma-separated list of values per column (the Nth value goes to the Nth row). Returns the number of cells and rows updated and any row numbers skipped.\nNote: An empty value in a list keeps that cell unchanged, so a cell cannot be cleared with this action; row numbers outside the sheet are skipped and listed in skippedRows."},
  {"key":"Update_Sheet_Name","name":"Update Sheet Name","description":"Renames one sheet (tab) of a Google Spreadsheet, picked by its numeric sheet ID, to the new name you give. Fails if another sheet in the spreadsheet already has that name. Returns the spreadsheet_id, sheet_id and new_sheet_name that were sent."},
  {"key":"add_conditional_formatting_rule","name":"Add Conditional Formatting Rule","description":"Adds a condition or color-scale formatting rule to a sheet range, keeping existing rules; each run adds one more rule."},
  {"key":"Format_Spreadsheet_Row","name":"Format Spreadsheet Row","description":"Formats one row, or a column range of it, in a sheet tab: style, font, fill, alignment, wrap, number format, borders. Cell values are not changed; returns a confirmation, not the cells."},
  {"key":"Batch_Update_Cell_Values","name":"Batch Update Cell Values","description":"Write values into one or more cell ranges of a sheet (tab) in a single request, replacing what is in them. Returns Google's batch result: totalUpdatedRows, totalUpdatedColumns, totalUpdatedCells, totalUpdatedSheets and responses (one entry per range with updatedRange and updatedCells; with Include Updated Values also updatedData).\nNote: Existing values in the ranges are overwritten and an empty value clears its cell; a range that names a tab (Sheet2!A1) writes to that tab instead of the chosen Sheet."},
  {"key":"List_Spreadsheet_Tabs","name":"List Spreadsheet Tabs","description":"Lists every tab (sheet) of one spreadsheet, found by its spreadsheet id. Returns one object with spreadsheetId, totalSheets and sheets, where each tab has properties (sheetId, title, index, sheetType, gridProperties); hidden tabs are included. An id that does not exist fails with the error \"enter valid spreadsheet id\"."},
  {"key":"List_Spreadsheets","name":"List Spreadsheets","description":"Lists Google Sheets spreadsheets in Google Drive, filtered by name, modified date, owner, shared or starred. Returns one page (default 50) plus a nextPageToken for more.\nNote: when nothing matches it returns hasfound false and a message, with no spreadsheets key."},
  {"key":"Create_Spreadsheet_From_Template","name":"Create Spreadsheet From Template","description":"Copies a template spreadsheet from Google Drive into a new spreadsheet with the name you give (in the chosen folder, or My Drive if none), replaces {{tag}} placeholders on every tab with the values you enter, and can share the copy. Returns newSpreadsheetId, webViewLink and downloadLinks (export URLs keyed by file format); each run creates a new file."},
  {"key":"Clear_Spreadsheet_Row","name":"Clear Spreadsheet Row","description":"Clears the values in the chosen rows of one sheet (tab) of a Google Spreadsheet, in one request. Rows are given by 1-based sheet row number counting the header row, as one row, a comma list or a range. The rows stay in place, so row numbers do not shift, and formatting is kept. Returns spreadsheetId, sheetId, sheetName, clearedRows, totalRowsCleared and clearedRanges. A sheet ID that is not in the spreadsheet, or a row list that cannot be read, fails with an error.\nNote: Row 1 is the header row, so entering 1 clears the headers. Cleared values cannot be restored by this action."},
  {"key":"Get_Row_Details","name":"Get Row Details","description":"Reads one row of a sheet (tab) by its 1-based row number, where row 1 is the header row. Returns the row as an object keyed by column name (or by column letter when the first row is not a header), with the row number in _rowNumber and _spreadsheetId, _sheetId and _sheetName added. A row that is empty or past the end returns a message and the sheet name instead of row data."},
  {"key":"Find_Subsheet","name":"Find Subsheet","description":"Finds one subsheet (tab) of a spreadsheet by its name and returns the tab's name, its sheet_id (the gid), the column titles from row 1 and the number of data rows below the header. Exact Match needs the whole name, Fuzzy Match takes the first tab whose name contains the text, upper and lower case are ignored, and no match fails with an error.\nNote: Only columns A to Z are read, so headers and total_rows cover those columns; a tab with no data returns success with a message, its name and sheet_id, empty headers and total_rows 0."},
  {"key":"Create_a_Spreadsheet","name":"Create a Spreadsheet","description":"Creates a new empty spreadsheet with the given title in the account's Google Drive and returns its id and URL.\nNote: Each run creates a new spreadsheet, even when one with the same title exists."},
  {"key":"Get_Rows_From_Range","name":"Get Rows From Range","description":"Reads the rows of one A1 range (for example A2:D5) from one sheet (tab) of a Google Spreadsheet and returns them as objects in data, with success true. Each row is keyed by the header in row 1 of the same column (the column letter when that header is blank) and carries its sheet row number in Row Number. An empty range, an unknown sheet or an invalid range fails with an error.\nNote: Headers always come from row 1, so a range that starts at row 1 returns the header row as its first data row."},
  {"key":"Create_Sheet_Column","name":"Create Sheet Column","description":"Insert a new empty column into a sheet (tab) at a 0-based position, shifting existing columns to the right, and write its header in row 1. Returns success, a message, and details with the column index, column letter and the sheet's column count after the insert.\nNote: An empty Insert Column Index adds the column after the last one."},
  {"key":"Create_Subsheet","name":"Create Subsheet","description":"Add a subsheet (tab) to a spreadsheet, optionally at a set position with headers in row 1. Fails if the name exists."},
  {"key":"Add_Multiple_Rows","name":"Add Multiple Rows","description":"Adds one or more rows to the end of a sheet (tab) in a Google Spreadsheet, below the existing data. Row 1 is the header row: values are matched to columns by header name (case-insensitive, punctuation ignored), unmatched columns stay blank, and if row 1 is empty the headers are created from the first JSON object's keys. Give values per column (comma-separated lists, one value per new row) or as a JSON array of objects or arrays. Values are written as plain text or numbers and formulas are not evaluated. Returns success, message, appendedRows (number of rows added) and data (Google's append result, including updatedRange)."},
  {"key":"Copy_Sheet_To_Spreadsheet","name":"Copy Sheet To Spreadsheet","description":"Copy one sheet (tab) of a spreadsheet into another spreadsheet, or into the same one. The copy is added as a new tab named Copy of <original name> at the end of the destination, and the source tab is unchanged. Running it again adds another copy. Returns the new tab: sheetId, title, index, sheetType and gridProperties."},
  {"key":"Lookup_Spreadsheet_Rows","name":"Lookup Spreadsheet Rows","description":"Find rows in one sheet (tab) of a Google Spreadsheet that match a column value exactly (Basic filter) or a condition across several columns (Advance filter). Returns the matching rows as objects keyed by column name (or by column letter when there is no header row), each with its sheet row number in _rowNumber, from the top down or, with Search from last row, from the bottom up. Returns up to Row Count rows (all matches if empty). No match returns success true, a message and an empty data list; an empty tab, an unknown sheet or a Lookup Column that is not in the sheet returns success false, a message and an empty data list.\nNote: The Basic match is case-sensitive and compares the whole cell text, as shown in the sheet, with surrounding spaces ignored."},
  {"key":"Add_New_Row_to_Sheet","name":"Add New Row to Sheet","description":"Add one row at the end of a sheet tab, writing values into the columns you select. Returns the values written and the new row's number in _rowNumber.\nNote: Values are entered as if typed: numeric values are saved as numbers (leading zeros are lost), dates are recognised, and text starting with = becomes a formula. Unselected columns stay empty. A selected column name not found in row 1 is not written, but its value is still echoed in the response."},
  {"key":"Delete_Rows","name":"Delete Rows","description":"Permanently delete rows from one sheet (tab) of a Google Spreadsheet, either one consecutive Row Range or a list of Specific Rows, by 1-based row number counting the header row. Rows below the deleted ones move up, so row numbers change afterwards. Returns success, the spreadsheet id, the sheet id and the mode (not the deleted rows); a row number past the end of the sheet or an invalid input fails with an error."},
  {"key":"List_Rows_in_Sheet","name":"List Rows in Sheet","description":"Read rows from one tab of a Google Sheet as objects keyed by column name (or by column letter when there is no header row), each with its sheet row number in _rowNumber. Returns up to Row Count rows from Offset Row (all remaining rows if no count), or the last rows first when List From Last Row is Yes. When more rows remain, the response offset is the row number to pass as Offset Row for the next page. An empty tab, or a tab with only a header row, returns success false, a message and an empty data list."},
  {"key":"Update_Spreadsheet_Row","name":"Update Spreadsheet Row","description":"Update one row in a sheet tab by row number, writing only the selected columns. Returns the row after the update.\nNote: An empty value is skipped, so a cell cannot be cleared with this action. Numeric text is saved as a number."},
]
const top = (what: string, n = 1) => rank(SHEETS, what).slice(0, n).map(a => a.key)

test("P190: the catalog ranking the run saw: before the fix a filter, a tab finder and a clear came before the list", () => {
  // what the walk's run got (reproduced on 9 Dec from the same catalog): Find_Subsheet, Clear_Spreadsheet_Row, Lookup_Spreadsheet_Rows, List_Rows_in_Sheet
  assert.deepEqual(top("Read all customer rows"), ["List_Rows_in_Sheet"])
  const ranked = rank(SHEETS, "Read all customer rows").map(a => a.key)
  assert.ok(ranked.indexOf("List_Rows_in_Sheet") < ranked.indexOf("Lookup_Spreadsheet_Rows"), ranked.join())
  assert.ok(ranked.indexOf("List_Rows_in_Sheet") < ranked.indexOf("Find_Subsheet"), ranked.join())
})

test("P190: an ask that only reads never ranks a change above a read", () => {
  for (const what of ["Read all customer rows", "read row 3", "get the customer rows", "find the row where email is ravi@example.com", "list the tabs"]) {
    const ranked = rank(SHEETS, what), firstWrite = ranked.findIndex(a => isWriteAction(a.key))
    const lastRead = ranked.map(a => !isWriteAction(a.key)).lastIndexOf(true)
    assert.ok(firstWrite > lastRead, `${what}: ${ranked.map(a => a.key).join(", ")}`)
  }
  assert.ok(isWriteAction("Clear_Spreadsheet_Row") && isWriteAction("Permanently_Delete_Spreadsheet") && isWriteAction("Batch_Update_Cell_Values") && isWriteAction("Find_Or_Create_Record"))
  assert.ok(!isWriteAction("List_Rows_in_Sheet") && !isWriteAction("Lookup_Spreadsheet_Rows") && !isWriteAction("Get_Row_Details"))
})

test("P190: all of something prefers the list, a condition prefers the filter, one row prefers the row", () => {
  assert.deepEqual(top("read all rows from the Customers sheet"), ["List_Rows_in_Sheet"])
  assert.deepEqual(top("get the customer rows"), ["List_Rows_in_Sheet"]) // rows, no number: all of them
  assert.deepEqual(top("find all customer rows"), ["List_Rows_in_Sheet"])
  assert.deepEqual(top("find the row where email is ravi@example.com"), ["Lookup_Spreadsheet_Rows"])
  assert.deepEqual(top("read the rows where status is unpaid"), ["Lookup_Spreadsheet_Rows"])
  assert.deepEqual(top("read row 3"), ["Get_Row_Details"])
  // changes are found as before
  assert.deepEqual(top("add a row to the sheet"), ["Add_Multiple_Rows"])
  assert.deepEqual(top("delete row 5"), ["Delete_Rows"])
  assert.deepEqual(top("update the status column for row 4", 2).sort(), ["Update_Multiple_Rows", "Update_Spreadsheet_Row"])
  // a job that reads and then writes elsewhere still starts from the list
  assert.deepEqual(top("Read all customer rows and draft an outreach email to each"), ["List_Rows_in_Sheet"])
  assert.deepEqual(intentOf("Read all customer rows"), { reads: true, read: true, narrow: false, all: true })
  assert.equal(intentOf("read all rows where status is paid").all, false)
})

test("P190: a lookup with no value to match is refused before it is sent; one with a value or with no filter part is not", () => {
  const call = (inputs: unknown) => JSON.stringify({ app: "google-sheets", action: "Lookup_Spreadsheet_Rows", inputs })
  const ids = { spreadsheet_Id: "1abc", sheet_Id: "0" }
  const none = filterWithoutValue(call({ ...ids, search_filter: { column_key: true, type_search_filter: "Basic", lookupColumn: "Email" }, sorting: { is_last_row: false } }))
  assert.match(none!, /^Not made: Lookup_Spreadsheet_Rows finds only what matches a value/)
  assert.match(none!, /list all rows/)
  assert.ok(filterWithoutValue(call(JSON.stringify({ ...ids, search_filter: { type_search_filter: "Basic", lookupColumn: "Email", lookupValue: "  " } })))) // empty, as a JSON string
  assert.equal(filterWithoutValue(call({ ...ids, search_filter: { type_search_filter: "Basic", lookupColumn: "Email", lookupValue: "ravi@example.com" } })), null)
  assert.equal(filterWithoutValue(call({ ...ids, search_filter: { type_search_filter: "Advance", ai_search: "status is unpaid" } })), null)
  assert.equal(filterWithoutValue(JSON.stringify({ app: "crm", action: "Lookup_Contact", inputs: { email: "ravi@example.com" } })), null) // no filter part: left to the app
  assert.equal(filterWithoutValue(JSON.stringify({ app: "google-sheets", action: "List_Rows_in_Sheet", inputs: ids })), null) // not a filter
})

test("P190: an empty answer is seen through Tasks' result string", () => {
  assert.equal(emptyAnswer({ status: "done", result: "[]" }), true)
  assert.equal(emptyAnswer({ status: "done", result: JSON.stringify({ success: true, message: "No match", data: [] }) }), true)
  assert.equal(emptyAnswer({ status: "done", result: JSON.stringify([{ _rowNumber: 2, Name: "Ravi" }]) }), false)
  assert.equal(emptyAnswer({ status: "done", result: "Done." }), false)
})

// Gmail's whole catalog and five of Slack's, as listed for new space on 9 Dec: the ranking change keeps what worked (40 of 49
// asks over six apps kept their first pick; the 9 that moved are better) and these are the guards.
const GMAIL = [
  {"key":"Send_Bulk_Emails","name":"Send Bulk Emails","description":"Send up to 25 separate personalised emails in one run and get one result per email, in order.\nNote: Each item has to, subject, messageBody (HTML or plain text) and optional cc; all share one From address and sender name. Results come back in input order as {index, to, id, threadId} or {index, to, error}, so only failed items need resending. One run sends at most 25 emails and stops starting new sends after about 9 seconds; any left return a Not sent error. Gmail also caps daily sending (about 500 for personal Gmail, 2,000 for Google Workspace). For a single email with attachments, BCC, reply-to or labels, use Send Email."},
  {"key":"Get_Profile","name":"Get Profile","description":"Returns the connected Gmail account's own email address, plus total message and conversation counts, as one object."},
  {"key":"Get_Label","name":"Get Label","description":"Gets one Gmail label by ID with its total and unread message and conversation counts, such as unread emails in INBOX. Returns one object. Note: A label that does not exist returns found false, a message and null counts instead of an error; found is true otherwise."},
  {"key":"Get_Gmail_Message_by_ID","name":"Get Gmail Message by ID","description":"Get one Gmail message by Message ID, with sender, recipients, subject, plain text and HTML body, labels, attachment list and thread details. Note: Returns a single object; attachmentDetails lists each attachment's id, name, type and size without downloading it, or is the text 'No attachment found in this mail' when there are none. Note: A Message ID that does not exist, or a failed Gmail call, ends in an error; numOfMessagesInThread, latestReplyDate and originalSentDate describe the whole thread the message belongs to."},
  {"key":"List_all_Mails","name":"List All Mails","description":"List emails from the connected Gmail account, newest first, with sender, recipients, subject, text and HTML body, attachments and thread size, optionally filtered by subject, sender, label or system label. Returns { emails, nextPageToken }.\nNote: With no Max Records Gmail returns up to 100 emails (at most 500); pass nextPageToken back as Page Token for the next page, and no nextPageToken means the last page.\nNote: When nothing matches it returns { message } instead of an emails list.\nNote: Every email is fetched in full, so large pages are slow; an email whose details cannot be read is left out of emails without an error.\nNote: Search By filters all have to match; with Label any one selected label matches, with System Labels every selected one must be on the email."},
  {"key":"Create_Email_Draft","name":"Create Email Draft","description":"Save an email as a Gmail draft (nothing is sent) with To, Subject, a plain text or HTML body and optional attachments from file URLs or Google Drive links. Returns draftId, threadId and the created draft in data. Note: Thread ID or Reply To Message ID saves the draft as a reply in that thread; Gmail only threads it when the Subject matches the original. Note: If any attachment cannot be fetched the action fails and no draft is created. Note: Google Docs, Sheets and Slides links are exported (PDF, xlsx, pptx by default; add ?exportFormat=docx, csv and so on to the link)."},
  {"key":"Get_Email_Attachment","name":"Get Email Attachment","description":"Get the attachments of one Gmail message by Message ID, returned as filename, MIME type, size and a download URL. Note: Each attachment is downloaded from Gmail and uploaded to viaSocket storage; url is the link to that copy, or the text \"Unable to generate URL, Please contact support\" when the upload fails. Note: A message without attachments returns attachmentCount 0 and the text \"No attachment found in this mail\" instead of a list. Note: A Message ID that is not found returns { message } instead of an error; an attachment that cannot be fetched is listed with an error text and no url or size."},
  {"key":"Search_Email_Messages","name":"Search_Email_Messages","description":"Search Gmail by filters or an AI-written query; returns matching emails with bodies, attachments and a next-page token. Note: With Include Replies off, only the first matching message of each conversation is returned. Note: When nothing matches it returns { message } instead of an emails list; pass nextPageToken back as Next Page Token to get the next page."},
  {"key":"Get_Thread_Replies","name":"Get Thread Replies","description":"Get a Gmail thread's first message and all later replies by thread ID, with bodies and attachments. Note: Returns originalMessage (first message) and replies (the rest, oldest first), not filtered by sender. Attachments are uploaded and returned as URLs; a message without any has the text \"No attachment found in this mail\" instead of a list."},
  {"key":"Reply_To_Thread","name":"Reply To Thread","description":"Reply to an existing Gmail thread, to the sender, to everyone, or to chosen recipients, with a text or HTML body, attachment URLs and labels. Returns the sent Gmail message (id, threadId, labelIds). Note: Recipients, subject and reply headers come from the first message of the thread; with Reply to all, the original To and Cc (except your own address) go in Cc. Note: An attachment URL that cannot be downloaded is skipped without an error."},
  {"key":"Modify_Email_Labels","name":"Modify Email Labels","description":"Add or remove Gmail labels on messages or threads, found by Message ID, Thread ID or a search. Note: Message ID mode changes only the listed messages and returns the Gmail message (one ID) or a summary object (several IDs). Thread ID and Search modes change every message in each thread and return the thread (a list of threads when Match Handling is All). Note: Search with no match returns { success: false, message, query } instead of an error."},
  {"key":"Send_Email","name":"Send Email","description":"Send an email from the connected Gmail account to one or more recipients, with optional CC, BCC, From address, reply-to, attachments from file or Drive links, and labels. Returns the sent Gmail message (id, threadId, labelIds). Note: The body is sent as HTML when it contains HTML tags, otherwise as plain text; all attachments together are limited to 25 MB."},
]
const SLACK = [
  {"key":"List_all_Public_Channels","name":"List all Public Channels","description":"Returns public Slack channels of the connected workspace, fetching pages until Maximum Results (default 100) is reached, as { success, total_channels, channels }. Archived channels are included unless Exclude Archived Channels is Yes; no public channels gives an empty list with total_channels 0. A Slack failure such as missing_scope is thrown as an error. Note: private channels are not returned; use List all Private Channels."},
  {"key":"Get_Messages_from_Slack","name":"Get Messages from Slack","description":"Retrieves messages from a Slack channel posted within a recent time range (default last 60 minutes), optionally with their thread replies, or only the replies of one selected thread. Returns messages with the channel and time range; when nothing is found it returns a message instead, and Slack errors are thrown."},
  {"key":"Find_Public_channel","name":"Find Public channel","description":"Finds one public Slack channel by exact name or exact channel ID and returns it as a one-item channels list (id, name, topic, purpose, num_members, is_archived, created). The name match is case-sensitive and without the leading #; archived channels can match. When nothing matches it returns success true, a message and an empty channels list. Note: only public channels are searched; private channels are never found."},
  {"key":"Message_Private_Channel","name":"Message Private Channel","description":"Posts a plain-text message to one private Slack channel as the connected account. Needs the channel's Slack ID, and the connected account must be a member of the channel. Returns Slack's response (ok, channel id, message ts, message); a Slack error such as channel_not_found or not_in_channel is thrown as an error. Note: for several channels, direct messages, threads, blocks or scheduled sends use Send Message."},
  {"key":"Send_Message","name":"Send Message","description":"Posts a message to one or more channels, sends it as a direct message to one or more users, or replies inside a thread, now or at a scheduled time. Channel names and IDs both work. Returns Slack's response: one object for a single target, an array for several; a scheduled send returns a scheduled_message_id. A failure such as an unknown channel or missing access throws Slack's error code."},
]
test("P190: Gmail and Slack keep their picks, and a Slack post is a change", () => {
  const g = (what: string) => rank(GMAIL, what)[0].key, s = (what: string) => rank(SLACK, what)[0].key
  assert.equal(g("search unread email"), "Search_Email_Messages")
  assert.equal(g("read the latest emails"), "Search_Email_Messages")
  assert.equal(g("read all emails from this week"), "Search_Email_Messages") // a time window is a search, not the whole list
  assert.equal(g("get one message by its id"), "Get_Gmail_Message_by_ID")
  assert.equal(g("reply to the thread"), "Reply_To_Thread")
  assert.equal(g("save a draft reply"), "Create_Email_Draft")
  assert.equal(s("read the latest messages in #sales"), "Get_Messages_from_Slack")
  assert.ok(isWriteAction("Message_Private_Channel"))
  // unchanged from before and left as they are: "send an email" ranks Send_Bulk_Emails first, Send_Email second
})

let H: typeof import("./steps"), db: typeof import("@/server/db").db
before(async () => {
  const D = await import("@/server/db"); db = D.db
  D.migrate("agents", (await import("../store")).MIGRATIONS)
  H = await import("./steps")
})
const newRun = () => Number(db.prepare("INSERT INTO agents_run (agent, status, why, started_at) VALUES ('agent-x', 'running', 'schedule', ?)").run(new Date().toISOString()).lastInsertRowid)

test("P190, the step proxy: the empty lookup is not sent and is no failure; a lookup that matched nothing says how to read all", async () => {
  const run = newRun(), sent: string[] = []
  const pass: import("./steps").Pass = async (_p, _h, body) => { sent.push(body); return { status: 200, text: JSON.stringify({ status: "done", result: "[]" }) } }
  const empty = JSON.stringify({ app: "google-sheets", action: "Lookup_Spreadsheet_Rows", inputs: { spreadsheet_Id: "1abc", sheet_Id: "0", search_filter: { type_search_filter: "Basic", lookupColumn: "Email" } } })
  const refused = await H.step("tasks/a/agent-x/run_action", run, {}, empty, pass) as { ok: boolean; error: string }
  assert.equal(refused.ok, false)
  assert.match(refused.error, /list all rows/)
  assert.equal(sent.length, 0)
  const valued = JSON.stringify({ app: "google-sheets", action: "Lookup_Spreadsheet_Rows", inputs: { spreadsheet_Id: "1abc", sheet_Id: "0", search_filter: { type_search_filter: "Basic", lookupColumn: "Email", lookupValue: "nobody@example.com" } } })
  const nothing = await H.step("tasks/a/agent-x/run_action", run, {}, valued, pass) as { status: string; found_nothing?: string }
  assert.equal(sent.length, 1)
  assert.match(nothing.found_nothing!, /never report the place as empty/)
  const trace = H.traceOf(run)
  assert.deepEqual(trace.map(s => [s.ok, s.note]), [[false, "not made: a filter with no value"], [true, "matched nothing"]])
  assert.deepEqual(H.failedOf(run), []) // the guard's refusal is not a failure
  assert.deepEqual(H.unrecoveredOf(run), [])
})
