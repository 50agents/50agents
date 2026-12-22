// What kind of change an app action makes (P17, 14 Nov): giving access and moving money never pass as "change things",
// anything not clearly placed always asks, and 382 real actions of 17 apps (server/real-actions.json, from viaSocket's
// listActions) land where a business owner would expect.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { actKindOf } from "./rules"

const real = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "server/real-actions.json"), "utf8")) as { apps: Record<string, string[]> }
const all = Object.entries(real.apps).flatMap(([app, keys]) => keys.map(key => ({ app, key })))

test("the five P17 found: access and money, never change", () => {
  assert.equal(actKindOf("Add_Member"), "access")
  assert.equal(actKindOf("Add_User_To_Channel"), "access")
  assert.equal(actKindOf("Make_Public"), "access")
  assert.equal(actKindOf("Create_Payment_Intent"), "money")
  assert.equal(actKindOf("Transfer_Ownership"), "access", "who owns it is access, though it says transfer")
})

test("real access and money actions from viaSocket's catalogs", () => {
  for (const k of ["Invite_User_To_Organization", "remove_member_from_organization", "Add_File_Permission", "Share_File_With_Anyone", "Share_a_File",
    "Make_Slack_File_Public", "Add_Users_to_Channel", "Add_Calendar_Access_Rule", "Remove_Calendar_Access_Rule", "Add_Member_to_Card"]) assert.equal(actKindOf(k), "access", k)
  for (const k of ["Create_Payment", "Create_Invoice", "Capture_a_Payment", "Refund_a_Payment", "Request_Instant_Settlement", "Create_Subscription",
    "Cancel_Subscription", "Create_Payment_Link", "Collect_Payment", "Create_Price", "create_order", "Cancel_Order", "Add_Discount_Code_to_Draft_Order"]) assert.equal(actKindOf(k), "money", k)
})

test("sends, deletes, changes and reads land right", () => {
  for (const k of ["Send_Email", "Reply_To_Thread", "Send_Message", "Send_Direct_Message", "Edit_Channel_Message", "Add_Comment_to_Issue", "Send_Campaign", "Create_Calendar_Event", "Update_Event_Attendees"])
    assert.equal(actKindOf(k), "outside", k)
  assert.equal(actKindOf("Send_Email", { toSelf: true }), "to_you")
  for (const k of ["Delete_Record", "Archive_Page", "Archieve_Card", "Permanently_Delete_Spreadsheet", "Clear_Spreadsheet_Row", "Close_Board"]) assert.equal(actKindOf(k), "delete", k)
  for (const k of ["Create_Email_Draft", "Modify_Email_Labels", "Add_Tags_to_Audience_Member", "Update_Spreadsheet_Row", "Create_Trello_Card", "Find_Or_Create_Record"])
    assert.equal(actKindOf(k), "change", k)
  for (const k of ["List_all_Mails", "Find_Payment_Intents", "Get_all_Channel_Members", "Search_Invoices", "Get_File_Permissions"]) assert.equal(actKindOf(k), "read", k)
})

test("not clearly placed: unsure, which always asks", () => {
  assert.equal(actKindOf("View_open_BlockKit_Modal_using_JSON"), "unsure")
  assert.equal(actKindOf("Execute_Workflow"), "unsure")
  assert.equal(actKindOf(""), "unsure")
})

test("across 382 real actions: none with a money or access word passes as change, delete or a send", () => {
  const strong = /pay|refund|invoice|subscription|settlement|order|price|discount|share|permission|invite|public|access|member|ownership/i
  const loose = all.filter(({ key }) => strong.test(key) && ["change", "delete", "outside", "to_you"].includes(actKindOf(key))
    && !/tags?_|label|note|draft_orders|^find|^get|^list|^search/i.test(key))
  assert.deepEqual(loose.map(l => `${l.app}:${l.key}=${actKindOf(l.key)}`), [])
  assert.ok(all.length >= 380)
})
