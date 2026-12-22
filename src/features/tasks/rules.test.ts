import { test } from "node:test"
import assert from "node:assert/strict"
import { agentWritesAlone, approveLabel, asksFirst, changeOf, forAi, linkIn, whyAsks } from "./rules"

test("reading runs, everything else asks first", () => {
  for (const k of ["List_all_Mails", "Search_Email_Messages", "Get_Gmail_Message_by_ID", "getRows", "Find_Row"]) assert.equal(asksFirst(k), false, k)
  for (const k of ["Send_Email", "Create_Email_Draft", "Modify_Email_Labels", "Reply_To_Thread", "Delete_Row", "Listen_Up", "Gettysburg"]) assert.equal(asksFirst(k), true, k)
  // P17 (14 Nov): a read verb with a write after it is a change, and asks
  for (const k of ["Find_Or_Create_Record", "Find_or_Create_Data_Source_Item", "findOrCreateContact", "Search_And_Update_Row", "Get_And_Delete_Message", "Lookup_Or_Add_Customer", "Get_Transfer_Funds", "Query_Pause_Subscription", "Find_Enroll_Contact", "Check_Off_Checklist_Item", "List_Sync_Status", "Get_Or_Import_Contacts", "Read_Ack_Messages", "Lookup_Or_Toggle_Flag", "Retrieve_Or_Generate_Invoice_PDF"]) assert.equal(asksFirst(k), true, k)
  assert.equal(changeOf("Find_Or_Create_Record"), "change")
  for (const k of ["Get_Thread_Replies", "List_all_Private_Channels", "Search_Email_Messages", "Find_Public_channel"]) assert.equal(asksFirst(k), false, k)
})

test("a link only when the app gives one", () => {
  assert.equal(linkIn({ id: "1", threadId: "1" }), undefined)
  assert.equal(linkIn({ data: { permalink: "https://x.slack.com/p1" } }), "https://x.slack.com/p1")
  assert.equal(linkIn({ emails: [{ emailUrl: "https://mail.google.com/a" }] }), undefined)
  assert.equal(linkIn({ url: "javascript:alert(1)" }), undefined)
  // Google Sheets: the sheet the action ran on, when the answer has no link of its own
  const id = "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcd"
  assert.equal(linkIn({ updatedCells: 4 }, { spreadsheet: id, sheet: "0" }), `https://docs.google.com/spreadsheets/d/${id}/edit`)
  assert.equal(linkIn({ updatedCells: 4 }, { spreadsheet: "short" }), undefined)
})

test("answers for the AI drop html and stay short", () => {
  assert.equal(forAi({ body: { plain: "hi", html: "<p>hi</p>" } }), '{"body":{"plain":"hi"}}')
  assert.ok(forAi({ s: "x".repeat(20000) }).length < 12100)
})

test("a card says why it asks and what Approve does", () => {
  assert.equal(changeOf("Send_Email"), "reach")
  assert.equal(changeOf("Reply_To_Thread"), "reach")
  assert.equal(changeOf("Delete_Row"), "delete")
  assert.equal(changeOf("Modify_Email_Labels"), "change")
  assert.equal(changeOf("Search_Email_Messages"), "read")
  assert.equal(approveLabel("Send_Email"), "Send")
  assert.equal(approveLabel("Create_Email_Draft"), "Approve")
  assert.match(whyAsks("Send_Email", "Gmail"), /sends from your Gmail/)
})

test("an AI agent's draft or label stays in the person's app; sends and deletes do not", async () => {
  const { staysInApp } = await import("./rules")
  for (const k of ["Create_Email_Draft", "Create_Draft_Reply", "Modify_Email_Labels", "Mark_As_Read", "Add_Label_To_Email", "Star_Email"]) assert.equal(staysInApp(k), true, k)
  for (const k of ["Send_Email", "Reply_To_Thread", "Send_Draft", "Delete_Draft", "Trash_Email", "Create_Row", "Update_Deal"]) assert.equal(staysInApp(k), false, k)
})

test("D268: an AI agent's change in the person's own apps and a send to their own address run alone; the rest asks", () => {
  assert.equal(agentWritesAlone("change"), true)
  assert.equal(agentWritesAlone("to_you"), true)
  for (const k of ["outside", "delete", "money", "access", "unsure", undefined]) assert.equal(agentWritesAlone(k), false)
})

test("D300: what the person asked an OK before is never done alone, and only that", () => {
  assert.equal(agentWritesAlone("to_you", ["sends"]), false, "they asked an OK before sends: an email to them asks")
  assert.equal(agentWritesAlone("change", ["sends"]), true, "a draft or label still goes on its own")
  assert.equal(agentWritesAlone("change", ["changes"]), false)
  assert.equal(agentWritesAlone("to_you", ["changes"]), true)
  for (const k of ["change", "to_you"]) assert.equal(agentWritesAlone(k, ["sends", "changes"]), false, k)
  assert.equal(agentWritesAlone("outside", []), false, "an outside send always asks")
})

test("stage 8 A: a send is shown as its message, ids and modes off the card", async () => {
  const { messageOf, plainText } = await import("./rules")
  const reply = messageOf("Reply_To_Thread", [{ key: "threadId", value: "18c2" }, { key: "replyMode", value: "reply" }, { key: "html", value: "<p>Hi Ana,</p><p>Paid &amp; done.<br>Thanks</p>" }], "ana@example.com")
  assert.deepEqual(reply, { to: "ana@example.com", text: "Hi Ana,\nPaid & done.\nThanks", parts: ["html"], hidden: ["threadId", "replyMode"] })
  const send = messageOf("Send_Email", [{ key: "to", value: "a@b.co" }, { key: "subject", value: "Invoice" }, { key: "messageBody", value: "See attached." }, { key: "cc", value: "c@d.co" }])
  assert.deepEqual(send, { to: "a@b.co", subject: "Invoice", text: "See attached.", parts: ["to", "subject", "messageBody"], hidden: [] })
  assert.equal(messageOf("Send_Message", [{ key: "channel", value: "C1" }, { key: "text", value: "Hello" }])!.to, "C1")
  assert.equal(messageOf("Create_Row", [{ key: "text", value: "x" }]), null) // not a send
  assert.equal(messageOf("Send_Email", [{ key: "to", value: "a@b.co" }]), null) // no text
  assert.equal(plainText("<style>p{}</style><div>a</div><div>b</div>"), "a\nb")
  // the manager's hold (22 Nov): the card equals the send
  assert.equal(messageOf("Send_Email", [{ key: "to", value: "a@b.co" }, { key: "messageBody", value: "y".repeat(5000) }])!.text.length, 5000) // whole, never cut
  const dm = messageOf("Send_Direct_Message", [{ key: "slack_user_id", value: "U123" }, { key: "text", value: "Hi" }, { key: "recipient_id", value: "R9" }, { key: "thread_ts_id", value: "1.2" }])!
  assert.equal(dm.to, "U123") // a recipient id is the To
  assert.deepEqual(dm.hidden, ["thread_ts_id"]) // recipient_id is never hidden
  assert.equal(messageOf("Send_Message", [{ key: "user_id", value: "U9" }, { key: "message", value: "Yo" }])!.to, "U9")
})

test("P87: 'to the person' is decided from every recipient field of the action's own inputs, never from a separate to", async () => {
  const { recipientsOf, onlyTo } = await import("./rules")
  const own = new Set(["me@acme.com"])
  assert.equal(onlyTo(recipientsOf({ to: "me@acme.com", subject: "Brief", html: "<p>x</p>" }), own), true, "a send to the person alone")
  assert.equal(onlyTo(recipientsOf({ to: "Me <me@acme.com>" }), own), true)
  // the review's attack: the model writes to: <own> beside the inputs, while the inputs reach someone else
  assert.equal(onlyTo(recipientsOf({ to: "x@evil.example" }), own), false)
  assert.equal(onlyTo(recipientsOf({ to: "me@acme.com", cc: "x@evil.example" }), own), false, "cc to a third party asks")
  assert.equal(onlyTo(recipientsOf({ to: "me@acme.com", bcc: ["x@evil.example"] }), own), false, "bcc too")
  assert.equal(onlyTo(recipientsOf({ message: { recipients: [{ email: "x@evil.example" }] }, to: "me@acme.com" }), own), false, "nested recipients")
  assert.equal(onlyTo(recipientsOf({ to: "me@acme.com, x@evil.example" }), own), false, "a list with someone else")
  assert.equal(onlyTo(recipientsOf({ channel: "C0123" }), own), false, "a channel is never the person")
  assert.equal(onlyTo(recipientsOf({ phone: "+15550100" }), own), false)
  assert.equal(onlyTo(recipientsOf({ subject: "no recipient at all" }), own), false, "no recipient: unsure, so it asks")
})
