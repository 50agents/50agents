// Systems steps 1, 2 and 3: the record and its helpers; Captain splits, the record links, the second waits.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { it } from "node:test"
import assert from "node:assert/strict"
import type { Plan } from "./plan"
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "system-"))
process.env.WORKSPACE_ID ??= "ws-test-system"
const { migrate } = await import("@/server/db")
const S = await import("./store")
migrate("automations", S.MIGRATIONS)
const Y = await import("./system")
/** Runs `fn` (sync or async) with `name` unset, whatever .env or the shell set (a test run loads .env), then puts it back. */
const unset = <T>(name: string, fn: () => T): T => {
  const was = process.env[name], back = () => { if (was !== undefined) process.env[name] = was }
  delete process.env[name]
  try { const r = fn(); if (r instanceof Promise) return r.finally(back) as T; back(); return r } catch (e) { back(); throw e }
}

it("is dark while AUTOMATIONS_SYSTEMS is unset (cleared here, whatever .env says)", () => unset("AUTOMATIONS_SYSTEMS", () => assert.equal(Y.systemsOn(), false)))

it("turns on per workspace, the way AUTOMATIONS_V2 does: every workspace with 1 or all, else only the ids listed", () => {
  unset("AUTOMATIONS_SYSTEMS", () => assert.equal(Y.systemsOn("w-10001", undefined), false, "unset: off"))
  assert.equal(Y.systemsOn("w-10001", "0"), false, "0: off")
  assert.equal(Y.systemsOn("w-1", "1"), true, "1: every workspace, as before")
  assert.equal(Y.systemsOn("w-1", "all"), true)
  assert.equal(Y.systemsOn("w-10001", "w-10001"), true, "new space only")
  assert.equal(Y.systemsOn("w-91341", "w-10001"), false, "another workspace stays off")
  assert.equal(Y.systemsOn("w-2", " w-10001 , w-2 "), true, "a list, spaces trimmed")
  assert.equal(Y.systemsOn(undefined, "w-10001"), false, "no workspace in the call: off unless every workspace")
})

it("makes a system and adds parts numbered from 1, in order", () => {
  const id = Y.makeSystem("Leads")
  assert.match(id, /^sys-/)
  assert.equal(Y.addPart(id, { kind: "automation", draft: "draft-a", say: "collect" }), 1)
  assert.equal(Y.addPart(id, { kind: "automation", draft: "draft-b", after: 1 }), 2)
  const s = Y.systemOf(id)!
  assert.equal(s.name, "Leads")
  assert.deepEqual(s.shared, [])
  assert.deepEqual(s.parts.map(p => [p.n, p.after, p.say]), [[1, null, "collect"], [2, 1, ""]])
  assert.equal(Y.systemOf("sys-none"), null)
})

it("refuses an after that is not an existing earlier part", () => {
  const id = Y.makeSystem("Refuse")
  assert.throws(() => Y.addPart(id, { kind: "automation", after: 1 }))
  Y.addPart(id, { kind: "automation" })
  assert.throws(() => Y.addPart(id, { kind: "automation", after: 2 }))
  assert.throws(() => Y.addPart(id, { kind: "automation", after: 9 }))
  assert.throws(() => Y.addPart("sys-none", { kind: "automation" }))
  assert.equal(Y.systemOf(id)!.parts.length, 1)
})

it("finds a system by draft or agent, and setPartAgent moves a part to its automation", () => {
  const id = Y.makeSystem("Find")
  Y.addPart(id, { kind: "automation", draft: "draft-find-1" })
  Y.addPart(id, { kind: "automation", draft: "draft-find-2", after: 1 })
  assert.equal(Y.systemOfDraft("draft-find-2")!.id, id)
  assert.equal(Y.systemOfDraft("draft-nope"), null)
  assert.equal(Y.systemOfAgent("agent-find"), null)
  assert.equal(Y.setPartAgent(id, 2, "agent-find"), true)
  assert.equal(Y.setPartAgent(id, 7, "agent-x"), false)
  const s = Y.systemOfAgent("agent-find")!
  assert.equal(s.id, id)
  assert.deepEqual(s.parts.map(p => p.agent), [null, "agent-find"])
})

it("setShared replaces and validates where each entry comes from", () => {
  const id = Y.makeSystem("Shared")
  Y.addPart(id, { kind: "automation" })
  const a = { app: "googlesheets", key: "sheet", field: "spreadsheet", value: "abc", label: "Leads", from: 1 }
  Y.setShared(id, [a])
  assert.deepEqual(Y.systemOf(id)!.shared, [a])
  assert.throws(() => Y.setShared(id, [{ ...a, from: 3 }]))
  assert.deepEqual(Y.systemOf(id)!.shared, [a])
  Y.setShared(id, [])
  assert.deepEqual(Y.systemOf(id)!.shared, [])
  assert.throws(() => Y.setShared("sys-none", []))
})

it("waitsOn gives the part it waits on", () => {
  const id = Y.makeSystem("Wait")
  Y.addPart(id, { kind: "automation" })
  Y.addPart(id, { kind: "automation", after: 1 })
  assert.equal(Y.waitsOn(id, 1), null)
  assert.equal(Y.waitsOn(id, 2)!.n, 1)
  assert.equal(Y.waitsOn(id, 5), null)
})

it("dropPart clears later parts' after and deletes an empty system", () => {
  const id = Y.makeSystem("Drop")
  Y.addPart(id, { kind: "automation", draft: "draft-drop-1" })
  Y.addPart(id, { kind: "automation", draft: "draft-drop-2", after: 1 })
  Y.dropPart(id, 1)
  const s = Y.systemOf(id)!
  assert.deepEqual(s.parts.map(p => [p.n, p.after]), [[2, null]])
  Y.dropPart(id, 2)
  assert.equal(Y.systemOf(id), null)
  assert.equal(Y.systemOfDraft("draft-drop-2"), null)
})

it("orderOk wants every after to point at an earlier existing part", () => {
  assert.equal(Y.orderOk([]), true)
  assert.equal(Y.orderOk([{ n: 1, after: null }, { n: 2, after: 1 }, { n: 3, after: 2 }]), true)
  assert.equal(Y.orderOk([{ n: 1, after: 2 }, { n: 2, after: 1 }]), false) // a cycle
  assert.equal(Y.orderOk([{ n: 1, after: 1 }]), false)
  assert.equal(Y.orderOk([{ n: 1, after: null }, { n: 2, after: 5 }]), false)
  assert.equal(Y.orderOk([{ n: 2, after: 1 }]), false) // part 1 is gone
})

it("sharedFor leaves out what part n made itself", () => {
  const e = (from: number, field: string) => ({ app: "a", key: "k", field, value: 1, from })
  const sys = { shared: [e(1, "x"), e(2, "y"), e(1, "z")] }
  assert.deepEqual(Y.sharedFor(sys, 1).map(s => s.field), ["y"])
  assert.deepEqual(Y.sharedFor(sys, 2).map(s => s.field), ["x", "z"])
  assert.deepEqual(Y.sharedFor(sys, 3).length, 3)
})

// ---------- step 2 ----------
const plan: Plan = {
  starts: [{ type: "event", app: "google-sheets", event: "new_row", inputs: { spreadsheet_Id: "SHEET1", worksheet_id: "Leave" }, say: "A new row" }],
  title: { fixed: "Leave requests" },
  steps: [{ name: "log", type: "action", say: "Add a row", app: "google-sheets", action: "add_row", fields: { spreadsheet_Id: { fixed: "SHEET1" }, message: { fixed: "hello" } }, labels: { spreadsheet_Id: "Leave sheet" } }],
}

it("afterOf: takes the draft id out of the words, any case; no phrase or a bad id leaves it null", () => {
  const a = Y.afterOf("Email the employee. Builds after draft-abc123def.")
  assert.equal(a.follows, "draft-abc123def")
  assert.equal(a.words, "Email the employee.")
  assert.ok(!a.words.includes("draft-"))
  const b = Y.afterOf("Email the employee. builds AFTER draft-abc123def.")
  assert.equal(b.follows, "draft-abc123def")
  assert.equal(b.words, "Email the employee.")
  assert.deepEqual(Y.afterOf("Email the employee."), { follows: null, together: null, words: "Email the employee." })
  assert.equal(Y.afterOf("Email the employee. Builds after draft-AB!").follows, null)
})

it("firstState: dropped, built, missing, ready, failed and working builds", () => {
  const cfg = { plan }
  assert.equal(Y.firstState({ status: null, config: cfg }, null).state, "gone")
  assert.equal(Y.firstState({ status: "dropped", config: cfg }, null).state, "gone")
  const built = Y.firstState({ status: "draft", config: cfg }, null)
  assert.equal(built.state, "ready")
  assert.equal(built.state === "ready" && built.plan, plan)
  assert.equal(Y.firstState({ status: "draft", config: {} }, null).state, "gone")
  const r = Y.firstState({ status: "draft", config: {} }, { state: "ready", result: { config: { plan } } })
  assert.equal(r.state === "ready" && r.plan, plan)
  assert.equal(Y.firstState({ status: "draft", config: {} }, { state: "ready", result: { config: {} } }).state, "gone")
  assert.equal(Y.firstState({ status: "draft", config: null }, { state: "ready", result: null }).state, "gone")
  assert.equal(Y.firstState({ status: "draft", config: {} }, { state: "failed", result: null }).state, "gone")
  assert.deepEqual(Y.firstState({ status: "draft", config: {} }, { state: "working", result: null }), { state: "waiting" })
  assert.deepEqual(Y.firstState({ status: "draft", config: {} }, { state: "asking", result: null }), { state: "waiting" })
})

it("WAIT_LINE and GONE_QUESTION read as agreed and hold no em dash", () => {
  assert.equal(Y.WAIT_LINE("Leave requests"), 'Builds after "Leave requests" is ready')
  const q = Y.GONE_QUESTION("Leave requests", "has no build")
  assert.ok(q.includes("Leave requests") && q.includes("has no build"))
  assert.ok(!Y.WAIT_LINE("x").includes("—") && !q.includes("—") && !Y.SPLIT_LINE.includes("—"))
})

it("the split line: absent when off (the prompt is as before), one whole line when on", () => unset("AUTOMATIONS_SYSTEMS", async () => {
  assert.equal(Y.splitLine(false), "")
  assert.equal(Y.splitLine(), "") // the env is unset here (cleared, whatever .env says)
  assert.ok(Y.splitLine(true).startsWith("- A request someone decides later") && Y.splitLine(true).endsWith("\n") && Y.splitLine(true).includes("Builds after"))
  const feature = (await import("../server")).default as { prompt: () => string }
  const tasks = (await import("@/features/tasks/server")).default as { migrations?: string[] }
  migrate("tasks", tasks.migrations ?? []) // the prompt reads recent tasks
  const off = feature.prompt()
  assert.ok(!off.includes("Builds after") && !off.includes("work together"))
  assert.ok(off.includes("- After draft_agent"))
  // with the flag on the prompt is the off prompt plus exactly the line, just before "After draft_agent"
  const on = off.replace("- After draft_agent", Y.splitLine(true) + "- After draft_agent")
  assert.equal(on.length, off.length + Y.SPLIT_LINE.length)
  assert.ok(on.length < 1800, `Captain's automations prompt is ${on.length} with the line, limit 1,800`)
  console.log(`automations prompt: ${off.length} off, ${on.length} on`)
}))

it("linkSecond: a new system named for the first, first as part 1, this one part 2 after 1", () => {
  const r = Y.linkSecond("draft-link-1", "draft-link-2", "Notify employee", "Leave requests")
  assert.equal(r.n, 2)
  const s = Y.systemOf(r.id)!
  assert.equal(s.name, "Leave requests")
  assert.deepEqual(s.parts.map(p => [p.n, p.draft, p.kind, p.after, p.say]), [[1, "draft-link-1", "automation", null, "Leave requests"], [2, "draft-link-2", "automation", 1, "Notify employee"]])
  assert.equal(Y.waitsOn(r.id, 2)!.draft, "draft-link-1")
})

it("linkSecond: joins the first's existing system, and falls back to this name when the first has none", () => {
  const sys = Y.makeSystem("Existing")
  Y.addPart(sys, { kind: "automation", draft: "draft-ex-1" })
  const r = Y.linkSecond("draft-ex-1", "draft-ex-2", "Second")
  assert.deepEqual(r, { id: sys, n: 2 })
  assert.equal(Y.systemOf(sys)!.parts.length, 2)
  const r2 = Y.linkSecond("draft-nm-1", "draft-nm-2", "Fallback name")
  assert.equal(Y.systemOf(r2.id)!.name, "Fallback name")
})

it("waitForFirst: a part whose after was dropped is gone: asks the question, never builds alone", async () => {
  const B = await import("./builder")
  const r = Y.linkSecond("draft-w-1", "draft-w-2", "Second", "First")
  Y.dropPart(r.id, 1) // step 1's dropPart sets part 2's after to NULL
  assert.equal(Y.waitsOn(r.id, r.n), null)
  S.newBuild("build-w-2", { name: "Second", system: r })
  const out = await B.waitForFirst("build-w-2", r, { id: "draft-w-2" } as never, 0, 5, 1000)
  assert.equal(out, false)
  const b = S.getBuild("build-w-2")!
  assert.equal(b.state, "asking")
  assert.ok(String(b.question).includes("did not start"))
  // a system that no longer exists reads the same way
  S.newBuild("build-w-3", { name: "Third" })
  assert.equal(await B.waitForFirst("build-w-3", { id: "sys-none", n: 2 }, { id: "draft-w-3" } as never, 0, 5, 1000), false)
  assert.equal(S.getBuild("build-w-3")!.state, "asking")
})

it("linkSecond twice for one plan keeps one part (review, 28 Nov)", async () => {
  const { linkSecond, systemOf } = await import("./system")
  const a = linkSecond("draft-firstaaa1", "draft-secondbb1", "Decide", "Request")
  const b = linkSecond("draft-firstaaa1", "draft-secondbb1", "Decide", "Request")
  assert.deepEqual(a, b)
  assert.equal(systemOf(a.id)!.parts.length, 2)
})

it("a part drafted again follows its new draft, and the part waiting on it still finds it (local proof, 28 Nov)", async () => {
  const { linkSecond, followReplacement, waitsOn, systemOfDraft } = await import("./system")
  const sys = linkSecond("draft-reqaaaaa1", "draft-decbbbbb1", "Decide", "Request")
  assert.deepEqual(followReplacement("draft-reqaaaaa1", "draft-reqaaaaa2"), { id: sys.id, n: 1 })
  assert.equal(waitsOn(sys.id, sys.n)!.draft, "draft-reqaaaaa2")
  assert.equal(systemOfDraft("draft-reqaaaaa1"), null)
  assert.equal(followReplacement("draft-nosystem1", "draft-nosystem2"), null)
})

// ---------- step 3: what the first picked is fixed ----------
const first: Plan = {
  starts: [{ type: "event", app: "google-sheets", event: "Row_Added_Or_Updated", inputs: { spreadSheet_id: "SHEET1", sheet_name: "Leave", Trigger_Behavior: "first" }, say: "A new row" }],
  title: { fixed: "Leave requests" },
  steps: [
    { name: "log", type: "action", say: "Add a row", app: "google-sheets", action: "Add_New_Row_to_Sheet", fields: { spreadSheet_Id: { fixed: "SHEET1" }, sheet_id: { fixed: "PICK" }, message: { fixed: "hello" }, column: { fixed: "" }, tab: { from: "event.tab" } as never }, labels: { spreadSheet_Id: "Leave sheet" } },
    { name: "tell", type: "action", say: "Tell", app: "slack", action: "Send", fields: { channel_id: { fixed: "C1" }, text: { fixed: "hi" } } },
  ],
} as unknown as Plan

it("sharedFrom: account things only, the label seen, no empty, PICK or read values, one per app field value", () => {
  const got = Y.sharedFrom(first, 1)
  assert.deepEqual(got.map(e => [e.app, e.key, e.field, e.value, e.label ?? null, e.from]), [
    ["google-sheets", "Row_Added_Or_Updated", "spreadSheet_id", "SHEET1", "Leave sheet", 1], // the write step's label joins the same sheet
    ["google-sheets", "Row_Added_Or_Updated", "sheet_name", "Leave", null, 1],
    ["slack", "Send", "channel_id", "C1", null, 1],
  ])
  assert.deepEqual(Y.sharedFrom({ starts: [{ type: "schedule", say: "Daily" }], title: { fixed: "x" }, steps: [] } as unknown as Plan, 2), [])
})

it("handoff: lists each as app field = value (label), says fixed, never new, never on cards; ends with a blank line", () => {
  const t = Y.handoff("Leave requests", Y.sharedFrom(first, 1))
  assert.ok(t.includes('"Leave requests"') && t.includes('google-sheets spreadSheet_id = SHEET1 ("Leave sheet")') && t.includes("slack channel_id = C1"))
  assert.ok(!t.includes("hello") && /already chosen and fixed/.test(t) && /never make new ones/.test(t) && /never put them on setup cards/.test(t) && t.endsWith("\n\n"))
  assert.ok(Y.handoff("Empty one", []).endsWith("\n\n"))
})

const field = (key: string, label: string, kind = "pick") => ({ key, label, kind, required: true, fromAccount: true, needs: [] }) as never
const card = (app: string, key: string, fields: unknown[], account: string | null = "Acct", kindOf: "event" | "action" = "event") => ({ step: key === "Row_Added_Or_Updated" ? "start" : key, app, appName: app, key, kind: kindOf, say: "", account, fields }) as never as import("./setup").SetupCard

it("fixShared: a field of the same app answered by key (any case) or by label, off the card; an emptied card goes", () => {
  const shared = Y.sharedFrom(first, 1)
  const cards = [
    card("google-sheets", "Row_Added_Or_Updated", [field("spreadSheet_id", "Spreadsheet"), field("worksheet", "Leave", "pick"), field("Trigger_Behavior", "Behavior")]),
    card("google-sheets", "Add_New_Row_to_Sheet", [field("spreadsheet_Id", "Spreadsheet"), field("Sheet_Name", "sheet_name")], "Acct", "action"),
    card("gmail", "Send", [field("channel_id", "Channel")], "Acct", "action"), // another app: untouched
  ]
  const r = Y.fixShared(cards, shared)
  assert.deepEqual(r.cards.map(c => [c.app, c.key, c.fields.map(f => f.key)]), [["google-sheets", "Row_Added_Or_Updated", ["worksheet", "Trigger_Behavior"]], ["gmail", "Send", ["channel_id"]]])
  // the label "Leave" is not the shared tab's label (none), so worksheet stays; the second card's tab matched by key in another case
  assert.deepEqual(r.fixed.map(f => [f.step, f.key, f.answers]), [
    ["start", "Row_Added_Or_Updated", { spreadSheet_id: { value: "SHEET1", label: "Leave sheet" } }],
    ["Add_New_Row_to_Sheet", "Add_New_Row_to_Sheet", { spreadsheet_Id: { value: "SHEET1", label: "Leave sheet" }, Sheet_Name: { value: "Leave", label: "Leave" } }],
  ])
  // by label when the key differs
  const byLabel = Y.fixShared([card("slack", "Send", [field("room", "Channel")], "Acct", "action")], [{ app: "slack", key: "Send", field: "channel_id", value: "C1", label: "channel", from: 1 }])
  assert.deepEqual(byLabel.cards, [])
  assert.deepEqual(byLabel.fixed[0].answers, { room: { value: "C1", label: "channel" } })
  // an app not connected keeps its card (it must be connected); a card with nothing shared and no fields stays as it was; no shared, no change
  assert.equal(Y.fixShared([card("slack", "Send", [field("channel_id", "Channel")], null, "action")], shared).cards.length, 1)
  assert.deepEqual(Y.fixShared(cards, []).cards, cards)
  assert.equal(Y.fixShared(cards, []).fixed.length, 0)
})

it("withFixed puts the fixed answers in (a dropped card comes back hidden), once answers exist and only once; shownOnly undoes it", () => {
  const shared = Y.sharedFrom(first, 1)
  const cards = [card("google-sheets", "Add_New_Row_to_Sheet", [field("spreadsheet_Id", "Spreadsheet")], "Acct", "action"), card("google-sheets", "Row_Added_Or_Updated", [field("spreadSheet_id", "Spreadsheet"), field("worksheet", "Tab")])]
  const { cards: shown, fixed } = Y.fixShared(cards, shared)
  assert.equal(shown.length, 1)
  const waiting = { cards: shown, answers: null, fixed }
  assert.equal(Y.withFixed(waiting), waiting) // not answered yet: as it was
  const answered = { cards: shown, answers: { "0": { worksheet: { value: "Leave", label: "Leave" } } }, fixed }
  const eff = Y.withFixed(answered)
  assert.deepEqual(eff.cards.map(c => [c.key, !!c.hidden]), [["Row_Added_Or_Updated", false], ["Add_New_Row_to_Sheet", true]])
  assert.deepEqual(eff.answers, { "0": { worksheet: { value: "Leave", label: "Leave" }, spreadSheet_id: { value: "SHEET1", label: "Leave sheet" } }, "1": { spreadsheet_Id: { value: "SHEET1", label: "Leave sheet" } } })
  assert.deepEqual(Y.withFixed(eff), eff) // again changes nothing
  const back = Y.shownOnly(eff)
  assert.deepEqual(back.cards.map(c => c.key), ["Row_Added_Or_Updated"])
  assert.deepEqual(Object.keys(back.answers!), ["0"])
  assert.equal(back.fixed, fixed)
})

it("withFixed answers count as chosen for unanswered and applyAnswers", async () => {
  const { unanswered, applyAnswers } = await import("./setup")
  const shared = Y.sharedFrom(first, 1)
  const cards = [card("google-sheets", "Add_New_Row_to_Sheet", [field("spreadSheet_Id", "Spreadsheet")], "Acct", "action")]
  const { cards: shown, fixed } = Y.fixShared(cards, shared)
  assert.equal(shown.length, 0)
  const setup = Y.withFixed({ cards: shown, answers: {}, fixed })
  const second = { starts: [{ type: "schedule", say: "x" }], title: { fixed: "t" }, steps: [{ name: "w", type: "action", app: "google-sheets", action: "Add_New_Row_to_Sheet", fields: { spreadSheet_Id: { fixed: "SHEET1" } } }] } as never
  const fields = (app: string, key: string) => (app === "google-sheets" && key === "Add_New_Row_to_Sheet" ? [{ key: "spreadSheet_Id", label: "Spreadsheet", required: true, fromAccount: true, needs: [] }] as never : undefined)
  assert.equal(unanswered(second, fields, undefined).length, 1)
  assert.deepEqual(unanswered(second, fields, setup), [])
  const plan2 = structuredClone(second) as { steps: { fields: Record<string, unknown>; labels?: Record<string, string> }[] }
  plan2.steps[0].fields.spreadSheet_Id = { fixed: "OTHER" }
  applyAnswers(plan2 as never, setup)
  assert.deepEqual(plan2.steps[0].fields.spreadSheet_Id, { fixed: "SHEET1" })
  assert.equal(plan2.steps[0].labels!.spreadSheet_Id, "Leave sheet")
})

it("sharedConflicts: another value for a shared field of the same app, any key case; the same, other apps and other fields pass", () => {
  const shared = Y.sharedFrom(first, 1)
  const parts = [{ n: 1, say: "Leave requests" }]
  const mk = (fields: Record<string, unknown>, inputs: Record<string, unknown> = {}, app = "google-sheets") => ({ starts: [{ type: "event", app, event: "Row_Added_Or_Updated", inputs }], title: { fixed: "t" }, steps: [{ name: "w", type: "action", app, action: "Add_New_Row_to_Sheet", fields }] }) as unknown as Plan
  assert.deepEqual(Y.sharedConflicts(mk({ spreadsheet_Id: { fixed: "SHEET1" } }, { spreadSheet_id: "SHEET1" }), shared, parts), [])
  assert.deepEqual(Y.sharedConflicts(mk({ message: { fixed: "x" } }, { Trigger_Behavior: "all" }), shared, parts), [])
  assert.deepEqual(Y.sharedConflicts(mk({ spreadsheet_Id: { fixed: "SHEET1" } }, {}, "gmail"), shared, parts), [])
  assert.deepEqual(Y.sharedConflicts(mk({ spreadsheet_Id: { fixed: "OTHER" } }, { spreadSheet_id: "OTHER" }), shared, parts), [
    'google-sheets spreadSheet_id is shared with "Leave requests": use SHEET1 ("Leave sheet")',
  ])
  assert.deepEqual(Y.sharedConflicts(mk({}, { sheet_name: "Other tab" }), shared, parts), ['google-sheets sheet_name is shared with "Leave requests": use Leave'])
  assert.deepEqual(Y.sharedConflicts(mk({ spreadsheet_Id: { fixed: "OTHER" } }), shared), ['google-sheets spreadSheet_id is shared with "the other automation": use SHEET1 ("Leave sheet")'])
})

it("waitForFirst ready: writes what the first picked to the record and answers the structured hand-off", async () => {
  const B = await import("./builder")
  migrate("agents", (await import("@/features/agents/server/store")).MIGRATIONS)
  const { db } = await import("@/server/db")
  db.prepare("INSERT INTO agents_draft (id, kind, spec, chat, status, agent, created_at) VALUES (?, 'automation', ?, NULL, 'open', NULL, ?)").run("draft-ready-aaa1", JSON.stringify({ name: "Leave requests", config: { plan: first } }), new Date().toISOString())
  const r = Y.linkSecond("draft-ready-aaa1", "draft-ready-bbb1", "Decide", "Leave requests")
  S.newBuild("build-ready-2", { name: "Decide", system: r })
  const out = await B.waitForFirst("build-ready-2", r, { id: "draft-ready-bbb1" } as never, 0, 5, 1000)
  assert.equal(typeof out, "string")
  assert.ok(String(out).includes('google-sheets spreadSheet_id = SHEET1 ("Leave sheet")') && String(out).includes("slack channel_id = C1") && String(out).endsWith("\n\n"))
  const sys = Y.systemOf(r.id)!
  assert.deepEqual(sys.shared.map(e => [e.field, e.value, e.from]), [["spreadSheet_id", "SHEET1", 1], ["sheet_name", "Leave", 1], ["channel_id", "C1", 1]])
  assert.deepEqual(Y.sharedFor(sys, 1), [])
  // asked again (a restart): the same entries once, and an entry another part made stays
  Y.setShared(r.id, [...sys.shared, { app: "gmail", key: "k", field: "label_id", value: "L", from: 2 }])
  await B.waitForFirst("build-ready-2", r, { id: "draft-ready-bbb1" } as never, 0, 5, 1000)
  assert.deepEqual(Y.systemOf(r.id)!.shared.map(e => `${e.from}:${e.field}`), ["2:label_id", "1:spreadSheet_id", "1:sheet_name", "1:channel_id"])
})

it("only what holds the data is shared, a tab under another key is suggested, columns never conflict (proof, 28 Nov)", () => {
  const plan = { starts: [], title: { text: "t" }, steps: [
    { name: "log", type: "action", app: "google-sheets", action: "Add_New_Row_to_Sheet", say: "", fields: { spreadSheet_Id: { fixed: "SS1" }, grid_Id: { fixed: "0" }, column_selected: { fixed: "[\"Name\",\"Status\"]" }, column_key: { fixed: "k" } } },
    { name: "dm", type: "action", app: "slack", action: "Send_DM", say: "", fields: { userId: { fixed: "U1" } } },
  ] } as unknown as Plan
  const shared = Y.sharedFrom(plan, 1)
  assert.deepEqual(shared.map(e => e.field).sort(), ["grid_Id", "spreadSheet_Id"])
  const card = { step: "start", app: "google-sheets", appName: "Google Sheets", key: "Row_Added_Or_Updated", kind: "event", say: "", account: "a", fields: [
    { key: "spreadSheet_id", label: "Which spreadsheet?", kind: "pick" }, { key: "sheet_id", label: "Which tab?", kind: "pick" }, { key: "column_selected", label: "Which column?", kind: "pick" } ] } as never
  const { cards, fixed } = Y.fixShared([card], shared)
  assert.deepEqual(Object.keys(fixed[0].answers), ["spreadSheet_id"])
  const left = (cards[0] as { fields: { key: string; suggest?: { value: unknown } }[] }).fields
  assert.deepEqual(left.map(f => f.key), ["sheet_id", "column_selected"])
  assert.equal(left[0].suggest?.value, "0")
  const later = { starts: [{ type: "event", app: "google-sheets", event: "Row_Added_Or_Updated", inputs: { spreadSheet_id: "SS1", sheet_id: "Leave" } }], title: { text: "t" }, steps: [
    { name: "mark", type: "action", app: "google-sheets", action: "Update_Spreadsheet_Row", say: "", fields: { spreadSheet_Id: { fixed: "SS1" }, column_selected: { fixed: "[\"Notified\"]" } } } ] } as unknown as Plan
  assert.deepEqual(Y.sharedConflicts(later, shared), [])
  const wrong = structuredClone(later) as unknown as { starts: { inputs: Record<string, string> }[] }
  wrong.starts[0].inputs.spreadSheet_id = "SS2"
  assert.equal(Y.sharedConflicts(wrong as unknown as Plan, shared).length, 1)
})

// ---------- step 4: the joined test ----------
const cols = ["Name", "Email", "Leave from", "Leave to", "Reason", "Status"]
const firstLeave = { starts: [{ type: "call", say: "a request" }], title: { text: "t" }, steps: [
  { name: "log", type: "action", app: "google-sheets", action: "Add_New_Row_to_Sheet", say: "Log it", labels: { spreadSheet_Id: "Leave sheet" }, fields: { spreadSheet_Id: { fixed: "SS1" }, grid_Id: { fixed: "0" }, column_selected: { fixed: JSON.stringify(cols), json: true }, ...Object.fromEntries(cols.map(c => [`column_name.${c}`, { from: `event.${c}` }])) } },
  { name: "tell", type: "action", app: "slack", action: "Send_DM", say: "Tell", fields: { text: { text: "x" } } },
] } as unknown as Plan
const laterLeave = (extra: unknown[] = []) => ({ starts: [{ type: "event", app: "google-sheets", event: "Row_Added_Or_Updated", inputs: { spreadSheet_id: "SS1", sheet_id: "Leave" }, say: "" }], title: { text: "t" }, steps: [
  { name: "decided", type: "filter", say: "", cond: { path: "event.Status", op: "equals", values: ["Approved", "Rejected"] } },
  { name: "mark", type: "action", app: "google-sheets", action: "Update_Spreadsheet_Row", say: "Mark", fields: { spreadSheet_Id: { fixed: "SS1" }, "column_name.Notified": { fixed: "yes" } } },
  ...extra,
] }) as unknown as Plan
const heldRow = [{ label: "name", value: "Asha" }, { label: "email", value: "a@x.in" }, { label: "leave from", value: "2026-12-01" }, { label: "status", value: "Pending" }]

it("joinedWiring: the P135 shape asks for the one column the first does not write", () => {
  const out = Y.joinedWiring(firstLeave, heldRow, laterLeave(), "Leave requests")
  assert.deepEqual(out, ['"Notified" is not a column "Leave requests" writes to Leave sheet: add it there first, or use one of: Name, Email, Leave from, Leave to, Reason'])
})
it("P172b: a Sheets row event's own keys (_rowNumber, _sheet_id, _spreadsheet_id) are never columns the first must write", () => {
  const later = laterLeave([{ name: "t", type: "action", app: "slack", action: "Send_DM", say: "", fields: { text: { text: "Row {event._rowNumber} in {event._sheet_id} of {event._spreadsheet_id}" } } }]) as unknown as { steps: { fields?: Record<string, unknown> }[] }
  ;(later.steps[1].fields as Record<string, unknown>).record = { from: "event._rowNumber" }
  delete later.steps[1].fields!["column_name.Notified"]
  ;(later.steps[1].fields as Record<string, unknown>)["column_name.status"] = { fixed: "x" }
  assert.deepEqual(Y.joinedWiring(firstLeave, heldRow, later as unknown as Plan, "Leave requests"), [])
  assert.ok(!Y.eventColumnsRead(later as unknown as Plan).some(c => c.startsWith("_")))
})
it("joinedWiring: a column the first does write, in any case or punctuation, is fine; event reads count too", () => {
  const ok = laterLeave([{ name: "t", type: "action", app: "slack", action: "Send_DM", say: "", fields: { text: { text: "Hi {event.name}, {event.data.leave_from}" } } }]) as unknown as { steps: { fields?: Record<string, unknown> }[] }
  delete ok.steps[1].fields!["column_name.Notified"]
  ;(ok.steps[1].fields as Record<string, unknown>)["column_name.status"] = { fixed: "x" }
  assert.deepEqual(Y.joinedWiring(firstLeave, undefined, ok as unknown as Plan, "L"), [])
  const bad = laterLeave([{ name: "t", type: "action", app: "slack", action: "Send_DM", say: "", fields: { text: { text: "Hi {event.data.Manager}" } } }])
  assert.equal(Y.joinedWiring(firstLeave, undefined, bad, "L").filter(l => l.startsWith('"Manager"')).length, 1)
})
it("joinedWiring: a column only the first's held row has counts; ids and row keys are never asked for; unknown never blocks", () => {
  const later = laterLeave() as unknown as { steps: { cond?: { path: string }; fields?: Record<string, unknown> }[] }
  later.steps[1].fields!["column_name.Notified"] = { fixed: "x" }
  assert.equal(Y.joinedWiring(firstLeave, [{ label: "notified", value: "" }], later as unknown as Plan, "L").length, 0)
  later.steps[0].cond!.path = "event.spreadSheet_id"
  later.steps[1].fields = { spreadSheet_Id: { fixed: "SS1" }, "column_name.Status": { fixed: "x" } }
  assert.deepEqual(Y.joinedWiring(firstLeave, undefined, later as unknown as Plan), [])
  // the first writes nothing recognisable: never block
  const none = { starts: [], title: { text: "t" }, steps: [{ name: "n", type: "action", app: "slack", action: "Send_DM", say: "", fields: {} }] } as unknown as Plan
  assert.deepEqual(Y.joinedWiring(none, heldRow, laterLeave()), [])
  // a later part on another file or another app is not this check's business
  const other = laterLeave() as unknown as { starts: { inputs: Record<string, string> }[]; steps: { fields?: Record<string, unknown> }[] }
  other.starts[0].inputs.spreadSheet_id = "SS9"; other.steps[1].fields!.spreadSheet_Id = { fixed: "SS9" }
  assert.deepEqual(Y.joinedWiring(firstLeave, undefined, other as unknown as Plan), [])
  assert.deepEqual(Y.joinedWiring(firstLeave, undefined, { starts: [{ type: "schedule", say: "" }], title: { text: "t" }, steps: [] } as unknown as Plan), [])
})
it("joinedWiring: a fixed JSON object of row values names columns too", () => {
  const f = { starts: [], title: { text: "t" }, steps: [{ name: "w", type: "action", app: "google-sheets", action: "Add_Row", say: "", fields: { spreadSheet_Id: { fixed: "SS1" }, values: { fixed: '{"Name":"a","Status":"b"}', json: true } } }] } as unknown as Plan
  assert.deepEqual(Y.columnsOfStep(f.steps[0]), ["Name", "Status"])
  assert.equal(Y.joinedWiring(f, undefined, laterLeave(), "F").length, 1)
})
it("heldRowOf reads only the steps that write columns, from the kept track", () => {
  const track = { stations: [{ key: "log", test: { held: { inputs: [{ label: "name", value: "Asha" }] } } }, { key: "tell", test: { held: { inputs: [{ label: "message", value: "hi" }] } } }] }
  assert.deepEqual(Y.heldRowOf(track, firstLeave), { name: "Asha" })
  assert.equal(Y.heldRowOf(null, firstLeave), undefined)
})
it("entryFromHeld maps columns onto the event's keys, or its row object, case-insensitively", () => {
  assert.deepEqual(Y.entryFromHeld(heldRow, { spreadSheet_id: "SS1", Name: "old", Status: "Old", Notified: "" }), { spreadSheet_id: "SS1", Name: "Asha", Status: "Pending", Notified: "", email: "a@x.in", "leave from": "2026-12-01" })
  assert.deepEqual(Y.entryFromHeld({ Name: "A", Status: "P" }, { sheet_id: "L", data: { name: "x", Status: "y" } }), { sheet_id: "L", data: { name: "A", Status: "P" } })
  assert.deepEqual(Y.entryFromHeld({ Name: "A" }, undefined), { Name: "A" })
  assert.equal(Y.entryFromHeld(undefined, { a: 1 }), null)
  assert.equal(Y.entryFromHeld([], {}), null)
})
it("joinedTest: skipped without a row, a filter stopping is fine, a failed step is a fix naming the first", async () => {
  const tr = (did: string, error?: string) => ({ step: "mark", say: "Mark it", did, error }) as never
  const res = (o: Partial<import("./testrun").TestResult>) => ({ made: true, trace: [], held: [], reachedEnd: true, ...o }) as import("./testrun").TestResult
  const seen: unknown[] = []
  assert.deepEqual(await Y.joinedTest({ first: "Leave", held: undefined, shape: {}, run: async e => { seen.push(e); return res({}) } }), { line: "Joined test skipped: Leave has no test row" })
  assert.equal(seen.length, 0)
  assert.deepEqual(await Y.joinedTest({ first: "Leave", held: heldRow, shape: { Status: "" }, run: async e => { seen.push(e); return res({}) } }), { line: "Tested with what Leave adds" })
  assert.equal((seen[0] as { Status: string }).Status, "Pending")
  assert.deepEqual(await Y.joinedTest({ first: "Leave", held: heldRow, shape: {}, run: async () => res({ reachedEnd: false, filtered: true, stoppedAt: "a filter stopped the run", trace: [tr("not reached")] }) }), { line: "Tested with what Leave adds" })
  assert.deepEqual(await Y.joinedTest({ first: "Leave", held: heldRow, shape: {}, run: async () => res({ reachedEnd: false, trace: [tr("failed", "no such column")] }) }), { fix: ['With what Leave adds, "Mark it" failed: no such column'], line: "" })
  assert.deepEqual((await Y.joinedTest({ first: "Leave", held: heldRow, shape: {}, run: async () => res({ reachedEnd: false, stoppedAt: '"x" not reached' }) })).fix, ['With what Leave adds, "x" not reached'])
})
it("firstPlanOf: the ready first's plan, name and track; null with no system or a first not ready", async () => {
  const B = await import("./builder")
  const { db } = await import("@/server/db")
  assert.equal(B.firstPlanOf({}), null)
  db.prepare("INSERT INTO agents_draft (id, kind, spec, chat, status, agent, created_at) VALUES (?, 'automation', ?, NULL, 'open', NULL, ?)").run("draft-fp-aaa1", JSON.stringify({ name: "Leave requests", config: { plan: firstLeave } }), new Date().toISOString())
  db.prepare("INSERT INTO agents_draft (id, kind, spec, chat, status, agent, created_at) VALUES (?, 'automation', ?, NULL, 'open', NULL, ?)").run("draft-fp-bbb1", JSON.stringify({ name: "Decide", config: {} }), new Date().toISOString())
  const r = Y.linkSecond("draft-fp-aaa1", "draft-fp-bbb1", "Decide", "Leave requests")
  const got = B.firstPlanOf({ system: r })
  assert.equal(got?.plan.steps[0].name, "log")
  assert.equal(B.firstPlanOf({ system: { id: r.id, n: 1 } }), null) // part 1 waits on nothing
})

it("earlierPicks: a later step of the same app starts with the earlier pick; never another app, never a column (P135)", () => {
  const answered = { cards: [{ step: "log", app: "google-sheets", key: "Add_New_Row_to_Sheet", fields: [] }, { step: "dm", app: "slack", key: "Send_DM", fields: [] }] as never,
    answers: { "0": { spreadsheet_Id: { value: "SS1", label: "Leave log" }, grid_Id: { value: "0", label: "Leave" }, column_selected: { value: ["Name"], label: "Name" } }, "1": { userId: { value: "U1", label: "Asha" } } } }
  const later = [{ step: "check", app: "google-sheets", key: "Get_Rows_From_Range", fields: [{ key: "spreadsheet_Id", label: "Which spreadsheet?", kind: "pick" }, { key: "sheet_id", label: "Which tab?", kind: "pick" }, { key: "column_selected", label: "Which column?", kind: "multi" }] },
    { step: "post", app: "slack", key: "Send_Channel", fields: [{ key: "channel", label: "Which channel?", kind: "pick" }] }] as never
  const out = Y.earlierPicks(later, answered) as unknown as { fields: { key: string; suggest?: { value: unknown } }[] }[]
  assert.equal(out[0].fields[0].suggest?.value, "SS1")
  assert.equal(out[0].fields[1].suggest?.value, "0")
  assert.equal(out[0].fields[2].suggest, undefined)
  assert.equal(out[1].fields[0].suggest, undefined)
  assert.equal(Y.earlierPicks(later, null), later)
})

it("live test, 29 Nov: the first part drafted again keeps its place but never waits; the second drafted again waits again", async () => {
  const { linkSecond, systemAfterReplace, systemOfDraft, waitsOn } = await import("./system")
  const sys = linkSecond("draft-lt-first1", "draft-lt-secnd1", "Decide", "Log")
  assert.equal(systemAfterReplace("draft-lt-first1", "draft-lt-first2"), null, "part 1 has no Words.system")
  assert.equal(systemOfDraft("draft-lt-first2")?.id, sys.id, "but the part moved to the new draft")
  assert.equal(waitsOn(sys.id, sys.n)?.draft, "draft-lt-first2", "so part 2 still waits on it")
  assert.deepEqual(systemAfterReplace("draft-lt-secnd1", "draft-lt-secnd2"), { id: sys.id, n: 2 })
  assert.equal(systemAfterReplace("draft-not-in-one", "draft-not-in-two"), null)
})
