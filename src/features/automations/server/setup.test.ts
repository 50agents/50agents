// Set up (20 Nov): which fields go on a person's card, what they wait on, their answers into the plan, and the
// no-assumptions check. Shapes from viaSocket's real Google Sheets, Slack and Gmail fields (read 20 Nov).
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "automations-setup-"))
const { migrate } = await import("@/server/db")
const { MIGRATIONS } = await import("./store")
migrate("automations", MIGRATIONS)
const { personFields, fieldsFor, applyAnswers, unanswered, missing, answersWords, accountWords } = await import("./setup")
const { needsOf } = await import("./design")
const { nested } = await import("./options")
const { isBuild } = await import("@/features/agents/build")
type F = import("./design").Field

// Google Sheets' Add New Row, as fieldsOf gives it
const SHEET: F[] = [
  { key: "spreadsheet_Id", label: "Spreadsheet", type: "dropdown", required: true, fromAccount: true, searchable: true },
  { key: "grid_Id", label: "Sheet", type: "dropdown", required: true, fromAccount: true, needs: ["spreadsheet_Id"] },
  { key: "column_key", label: "Does your first row contain column name?", type: "boolean", required: false, options: [{ label: "Yes", value: "true" }, { label: "No", value: "false" }], preset: { label: "Yes", value: true }, when: "context?.inputData?.spreadsheet_Id && context?.inputData?.grid_Id", shownWhen: "spreadsheet_Id && grid_Id", requiredIfShown: false },
  { key: "column_selected", label: "Columns", type: "multiselect", required: true, fromAccount: true, needs: ["spreadsheet_Id", "grid_Id", "column_key"] },
  { key: "column_name", label: "Column Values", type: "input groups", required: true },
]

test("a card asks what comes from the account (and what those lists wait on), never the modes or content the builder fills", () => {
  assert.deepEqual(personFields(SHEET).map(f => f.key), ["spreadsheet_Id", "grid_Id", "column_key", "column_selected"])
  // Gmail's Send Email: nothing from the account is required, so nothing is asked unless the builder adds it
  const send: F[] = [{ key: "to", type: "string", required: true }, { key: "subject", type: "string", required: true }, { key: "messageBody", type: "html", required: true }, { key: "from", type: "dropdown", fromAccount: true }]
  assert.deepEqual(personFields(send).map(f => f.key), [])
  assert.deepEqual(personFields(send, ["to"]).map(f => f.key), ["to"])
  // a field shown only in one mode stays off
  assert.deepEqual(personFields([{ key: "delay_value", type: "number", required: true, shownWhen: "schedule_type === 'delay'" }]), [])
  // a step's own mode is the builder's (Gmail search, 20 Nov); a start's required choice is the person's
  const mode: F[] = [{ key: "search_mode", type: "dropdown", required: true, options: [{ label: "AI", value: "ai" }, { label: "Manual", value: "manual" }] }]
  assert.deepEqual(personFields(mode).map(f => f.key), [])
  assert.deepEqual(personFields(mode, [], true).map(f => f.key), ["search_mode"])
})

test("each field gets its kind, what it waits on, and a suggestion with the person's own words for it", () => {
  const known = { choices: { "google-sheets:spreadsheet_Id": [{ label: "Orders", value: "abc" }] } }
  const fs = fieldsFor("google-sheets", SHEET, [], { spreadsheet_Id: "abc", column_selected: ["Date", "From"] }, known)
  assert.deepEqual(fs.map(f => [f.key, f.kind]), [["spreadsheet_Id", "pick"], ["grid_Id", "pick"], ["column_key", "choice"], ["column_selected", "multi"]])
  assert.deepEqual(fs[0].suggest, { value: "abc", label: "Orders" })
  assert.deepEqual(fs[1].needs, ["spreadsheet_Id"])
  assert.equal(fs[2].when, "context?.inputData?.spreadsheet_Id && context?.inputData?.grid_Id", "shown once the sheet and tab are chosen")
  assert.deepEqual(fs[2].suggest, { value: true, label: "Yes" }, "viaSocket's preset fills a choice")
  assert.deepEqual(fs[3].suggest, { value: ["Date", "From"], label: "Date, From" })
  assert.equal(fs[1].suggest, undefined, "no guess where nothing points at one")
})

test("viaSocket's option code says what a field waits on", () => {
  assert.deepEqual(needsOf("const spreadsheet_Id = context?.inputData?.spreadsheet_Id;\nconst g = context.inputData.grid_Id", "column_selected"), ["spreadsheet_Id", "grid_Id"])
  assert.deepEqual(needsOf("return await get_all_channel()", "channel_id"), [])
  assert.deepEqual(needsOf(undefined, "x"), [])
})

const card = { step: "log", app: "google-sheets", appName: "Google Sheets", key: "Add_New_Row_to_Sheet", kind: "action" as const, say: "Add a row", account: "me@x.com", fields: fieldsFor("google-sheets", SHEET, [], {}, { choices: {} }) }
const answers = { "0": { spreadsheet_Id: { value: "abc", label: "Orders" }, grid_Id: { value: "0", label: "Sheet1" }, column_key: { value: true, label: "Yes" }, column_selected: { value: ["Date", "From"], label: "Date, From" } } }

test("missing says what is left; complete answers leave nothing", () => {
  assert.deepEqual(missing({ cards: [card], answers: null }, {}), ["Google Sheets: Spreadsheet", "Google Sheets: Sheet", "Google Sheets: Columns"])
  assert.deepEqual(missing({ cards: [card], answers: null }, answers), [])
  assert.deepEqual(missing({ cards: [{ ...card, account: null }], answers: null }, answers), ["connect Google Sheets"])
})

test("the person's answers go into the plan over the builder's, lists and yes or no as JSON", () => {
  const plan = { starts: [{ type: "event", app: "gmail", event: "New_Email_Arrives", inputs: {} }], steps: [{ type: "action", name: "log", app: "google-sheets", action: "Add_New_Row_to_Sheet", fields: { spreadsheet_Id: { fixed: "guessed" } } as Record<string, unknown> }] }
  applyAnswers(plan, { cards: [card], answers })
  assert.deepEqual(plan.steps[0].fields, { spreadsheet_Id: { fixed: "abc" }, grid_Id: { fixed: "0" }, column_key: { fixed: "true", json: true }, column_selected: { fixed: '["Date","From"]', json: true } })
  assert.match(answersWords({ cards: [card], answers }), /spreadsheet_Id = Orders \(value "abc"\)/)
})

test("no assumptions: a plan that uses an account field the person has not chosen is sent back", () => {
  const plan = { starts: [], steps: [{ type: "action", name: "log", app: "google-sheets", action: "Add_New_Row_to_Sheet", fields: {} }] }
  const fields = () => SHEET
  assert.equal(unanswered(plan, fields, undefined).length, 3)
  assert.deepEqual(unanswered(plan, fields, { cards: [card], answers }), [])
  // a value read from what came in is not a guess
  const fromData = { starts: [], steps: [{ type: "action", name: "log", app: "google-sheets", action: "Add_New_Row_to_Sheet", fields: { spreadsheet_Id: { from: "event.sheet" }, grid_Id: { text: "{event.tab}" }, column_selected: { from: "event.cols" } } }] }
  assert.deepEqual(unanswered(fromData, fields, undefined), [])
})

test("an answer counts only for the step its card was for: a second step of the same action needs its own (D406, P189)", () => {
  const two = (b: Record<string, unknown>) => ({ starts: [], steps: [
    { type: "action", name: "log", app: "google-sheets", action: "Add_New_Row_to_Sheet", fields: {} },
    { type: "action", name: "log_big", app: "google-sheets", action: "Add_New_Row_to_Sheet", fields: b } ] })
  const fields = () => SHEET
  // the card was for "log": "log_big" holds the builder's own pick of a sheet, so it is sent back
  const left = unanswered(two({ spreadsheet_Id: { fixed: "picked-by-builder" }, grid_Id: { fixed: "0" }, column_selected: { fixed: "[]", json: true } }), fields, { cards: [card], answers })
  assert.equal(left.length, 3)
  assert.ok(left.every(l => l.startsWith("step log_big (google-sheets Add_New_Row_to_Sheet)")), left.join(" | "))
  // a card for a step the plan does not name goes to every step of that action (as applyAnswers puts it), so both are answered
  assert.deepEqual(unanswered(two({}), fields, { cards: [{ ...card, step: "Log it" }], answers }), [])
  // a card for each step answers each
  assert.deepEqual(unanswered(two({}), fields, { cards: [card, { ...card, step: "log_big" }], answers: { ...answers, "1": answers["0"] } }), [])
  // the start's card still counts for the start
  const start = { starts: [{ type: "event", app: "google-sheets", event: "Add_New_Row_to_Sheet", inputs: {} }], steps: [] }
  assert.deepEqual(unanswered(start, fields, { cards: [{ ...card, kind: "event" as const, step: "start" }], answers }), [])
})

test("lists and accounts in plain words; dotted fields nested as viaSocket reads them", () => {
  assert.equal(accountWords('{"Email":"me@x.com"}'), "me@x.com")
  assert.equal(accountWords({ Name: "Acme" }), "Acme")
  assert.deepEqual(nested({ "destination.channel_id": "C1", spreadsheet_Id: "a" }), { destination: { channel_id: "C1" }, spreadsheet_Id: "a" })
})

test("C10: a plan whose planning failed is not a build in progress", () => {
  assert.equal(isBuild({ status: "open", agent: null, planning: { state: "failed" } }), false)
  assert.equal(isBuild({ status: "open", agent: null, planning: { state: "asking" } }), true)
})

test("viaSocket's show-when conditions are read without running them", async () => {
  const { shows, whenKeys } = await import("../when")
  const w = "context?.inputData?.spreadsheet_Id && context?.inputData?.grid_Id"
  assert.deepEqual(whenKeys(w), ["spreadsheet_Id", "grid_Id"])
  assert.equal(shows(w, { spreadsheet_Id: "a" }), false)
  assert.equal(shows(w, { spreadsheet_Id: "a", grid_Id: "0" }), true)
  assert.equal(shows("context.inputData.replyMode === 'specific'", { replyMode: "sender" }), false)
  assert.equal(shows("context.inputData.replyMode === 'specific' || context.inputData.replyMode === 'all'", { replyMode: "all" }), true)
  assert.equal(shows("someFunction(context)", {}), true, "unreadable: shown")
})

test("a choice that shows an account list goes on the card with it (Slack: message to a channel, then its channels)", () => {
  // Slack's Send_Message as fieldsOf flattens it (read 20 Nov)
  const send: F[] = [
    { key: "destination.messageto", label: "Send to", type: "dropdown", required: false, options: [{ label: "Channel", value: "channel" }, { label: "User (direct message)", value: "user" }] },
    { key: "destination.channel_id", label: "Channel", type: "multiselect", required: false, fromAccount: true, when: "context?.inputData?.destination?.messageto === 'channel'", requiredIfShown: true },
    { key: "destination.userId", label: "User", type: "multiselect", required: false, fromAccount: true, when: "context?.inputData?.destination?.messageto === 'user'", requiredIfShown: true },
    { key: "markdown_content", label: "With message", type: "markdown", required: false, when: "context?.inputData?.destination?.channel_id", requiredIfShown: true },
  ]
  assert.deepEqual(personFields(send).map(f => f.key), ["destination.messageto", "destination.channel_id", "destination.userId"])
})

test("conditions on a dotted field read the whole path", async () => {
  const { shows, whenKeys } = await import("../when")
  const w = "context?.inputData?.destination?.messageto === 'channel'"
  assert.deepEqual(whenKeys(w), ["destination.messageto"])
  assert.equal(shows(w, { "destination.messageto": "channel" }), true)
  assert.equal(shows(w, { "destination.messageto": "user" }), false)
})

test("a choice the words name outright is suggested over viaSocket's preset", () => {
  const deal: F[] = [{ key: "trigger_type", label: "Deal Event", type: "dropdown", required: true, options: [{ label: "New Deal", value: "new" }, { label: "Updated Deal", value: "updated" }, { label: "New or Updated Deal", value: "both" }], preset: { label: "New or Updated Deal", value: "both" } }]
  const fs = fieldsFor("hubspot", deal, [], {}, { choices: {} }, true, "when a new deal is created in HubSpot, post its name")
  assert.deepEqual(fs[0].suggest, { value: "new", label: "New Deal" })
  assert.equal(fs[0].label, "Deal Event")
})

test("yesterday is one whole earlier day in the workspace's zone, with its end", async () => {
  const { windowAt } = await import("./plan")
  const now = Date.parse("2026-11-20T06:00:00Z") // 11:30 in Asia/Kolkata
  const y = windowAt({ hours: 24, since: "00:00", days_back: 1 }, now, "Asia/Kolkata")
  assert.equal(y.after_iso, "2026-11-18T18:30:00.000Z")
  assert.equal(y.before_iso, "2026-11-19T18:30:00.000Z")
  assert.equal(y.hours, "24")
  // without days_back nothing changes: since midnight today, ending now
  const t = windowAt({ hours: 24, since: "00:00" }, now, "Asia/Kolkata")
  assert.equal(t.after_iso, "2026-11-19T18:30:00.000Z")
  assert.equal(t.before_iso, "2026-11-20T06:00:00.000Z")
  // today, whole (round, 21 Nov: "today's meetings" at 8am must see the evening's): midnight to midnight, local
  const d = windowAt({ hours: 24, since: "00:00", days_back: 0 }, Date.parse("2026-11-20T02:30:00Z"), "Asia/Kolkata") // 08:00 IST
  assert.equal(d.after_local, "2026-11-20 00:00")
  assert.equal(d.before_local, "2026-11-21 00:00")
  assert.equal(d.hours, "24")
  // tomorrow, whole
  const m = windowAt({ hours: 24, since: "00:00", days_back: -1 }, Date.parse("2026-11-20T02:30:00Z"), "Asia/Kolkata")
  assert.equal(m.after_local, "2026-11-21 00:00")
  assert.equal(m.before_local, "2026-11-22 00:00")
})

test("no assumptions also covers a field the plan's own values show (a Slack DM's user)", () => {
  const slack: F[] = [
    { key: "destination.messageto", type: "dropdown", options: [{ label: "Channel", value: "channel" }, { label: "User", value: "user" }] },
    { key: "destination.userId", label: "User", type: "multiselect", fromAccount: true, when: "context?.inputData?.destination?.messageto === 'user'", requiredIfShown: true },
    { key: "destination.channel_id", label: "Channel", type: "multiselect", fromAccount: true, when: "context?.inputData?.destination?.messageto === 'channel'", requiredIfShown: true },
  ]
  const plan = { starts: [], steps: [{ type: "action", name: "dm", app: "slack", action: "Send_Message", fields: { "destination.messageto": { fixed: "user" }, "destination.userId": { fixed: '["U1"]', json: true } } }] }
  assert.deepEqual(unanswered(plan, () => slack, undefined), ["step dm (slack Send_Message): User"])
})

test("names on the track read plainly: no unix, ids or json; what was picked shows by its name", async () => {
  const { words, trackOf } = await import("./track")
  assert.equal(words("bounds.yesterday_unix"), "yesterday")
  assert.equal(words("totalResults"), "how many in all")
  assert.equal(words("ai_query"), "search words")
  assert.equal(words("userId"), "user")
  const plan = { starts: [{ type: "schedule", say: "Every day at 9:00" }], title: { fixed: "x" }, steps: [
    { name: "send", type: "action", say: "Send it to you on Slack", app: "slack", action: "Send_Direct_Message",
      fields: { userId: { fixed: "U0CJSABDQR4" }, content: { fixed: "hi" }, isScheduledMessage: { fixed: "no" }, "bot_details.customIcon": { fixed: "false" } }, labels: { userId: "Sam Arora" } },
  ] } as unknown as import("./plan").Plan
  const st = trackOf(plan).stations.find(s => s.key === "send")!
  assert.deepEqual(st.settings, [{ label: "user", value: "Sam Arora" }, { label: "content", value: "hi" }])
})

test("in a change, only a new or different pick is asked; what the plan already had stays the person's", () => {
  const slack: F[] = [{ key: "channel_id", label: "Channel", type: "dropdown", required: true, fromAccount: true }]
  const old = { starts: [], steps: [{ type: "action", name: "post", app: "slack", action: "Send_Block", fields: { channel_id: { fixed: "C1" } } }] }
  const same = { starts: [], steps: [{ type: "action", name: "post", app: "slack", action: "Send_Block", fields: { channel_id: { fixed: "C1" } } }] }
  const other = { starts: [], steps: [{ type: "action", name: "post", app: "slack", action: "Send_Block", fields: { channel_id: { fixed: "C9" } } }] }
  assert.deepEqual(unanswered(same, () => slack, undefined, old), [])
  assert.deepEqual(unanswered(other, () => slack, undefined, old), ["step post (slack Send_Block): Channel"])
})

test("a change card reads only what the change brings in, so the old pick is not suggested again", async () => {
  const { cardWords } = await import("./builder")
  const w = { name: "x", job: "Post new deals", steps: [], instructions: "", apps: [], schedule: null,
    from: { plan: { starts: [], title: { fixed: "x" }, steps: [] }, samples: {}, change: "Its words were: Post each new deal in my Slack new-channel channel.\nNow they are: Post each new deal in my Slack social channel." } }
  const said = cardWords(w as never)
  const { named } = await import("./setup")
  const opts = [{ label: "new-channel", value: "C1" }, { label: "social", value: "C2" }, { label: "all-viasocket", value: "C3" }]
  assert.deepEqual(named(opts, said), { label: "social", value: "C2" })
})

test("+ Make a new one: what waits on it is not asked, its name shows, and the builder is told to make it", async () => {
  const { newAsks } = await import("./setup")
  const fresh = { "0": { spreadsheet_Id: { value: { new: "Mail log" }, label: "New: Mail log" } } }
  assert.deepEqual(missing({ cards: [card], answers: null }, fresh), [], "tab and columns are made with it")
  assert.deepEqual(newAsks({ cards: [card], answers: fresh }), [{ step: "log", app: "google-sheets", key: "Add_New_Row_to_Sheet", field: "spreadsheet_Id", label: "Spreadsheet", thing: "spreadsheet", name: "Mail log", starts: false }])
  const plan = { starts: [], steps: [{ type: "action", name: "log", app: "google-sheets", action: "Add_New_Row_to_Sheet", fields: { spreadsheet_Id: { fixed: "made-id" }, grid_Id: { fixed: "7" }, column_selected: { fixed: '["Date"]', json: true } } as Record<string, unknown> }] }
  applyAnswers(plan, { cards: [card], answers: fresh })
  assert.deepEqual(plan.steps[0].fields.spreadsheet_Id, { fixed: "made-id" }, "the builder's made id stays")
  assert.equal((plan.steps[0] as { labels?: Record<string, string> }).labels?.spreadsheet_Id, "Mail log")
  assert.deepEqual(unanswered(plan, () => SHEET, { cards: [card], answers: fresh }), [])
})

test("Gmail's label filter shows only when Search By includes label, and a rule we cannot read never forces a field", async () => {
  const { shows, readable } = await import("../when")
  const w = "[].concat(context.inputData?.query ?? []).flatMap(v => String(v?.value ?? v).replace(/[\\[\\]\"']/g, '').split(',')).map(v => v.trim()).includes('label')"
  assert.equal(shows(w, {}), false)
  assert.equal(shows(w, { query: ["label"] }), true)
  assert.equal(shows(w, { query: ["from"] }), false)
  assert.equal(readable(w), true)
  assert.equal(readable("someFunction(context)"), false)
  const f = fieldsFor("x", [{ key: "a", label: "A", type: "dropdown", fromAccount: true, when: "someFunction(context)", requiredIfShown: true }], ["a"], {}, { choices: {} })
  assert.equal(f[0].required, true, "asked by the builder: required")
  const g = fieldsFor("x", [{ key: "q", type: "multiselect", options: [{ label: "Label", value: "label" }] }, { key: "lbl", label: "Label", type: "multiselect", fromAccount: true, when: "weird(context)", requiredIfShown: true }], [], {}, { choices: {} }, true)
  assert.ok(!g.find(x => x.key === "lbl")?.required)
})

test("a suggestion under a loose key lands on its field, and puts that field on the card", () => {
  const slackStart: F[] = [{ key: "channel_id", label: "Channel", type: "multiselect", fromAccount: true }]
  const f = fieldsFor("slack", slackStart, [], { channel: "#social" }, { choices: {} }, true)
  assert.deepEqual(f.map(x => [x.key, x.suggest?.value]), [["channel_id", ["#social"]]])
})

test("while Run now waits for its run, the sync leaves that run to it (job 1's misses, 20 Nov)", async () => {
  const { forSync } = await import("./run")
  const made = "2026-11-20T11:30:00.000Z", pressed = "2026-11-20T11:35:20.000Z"
  assert.equal(forSync({ createdAt: "2026-11-20T11:35:25.530Z" }, made, pressed), false, "Run now's own run")
  assert.equal(forSync({ createdAt: "2026-11-20T11:33:00.000Z" }, made, pressed), true, "an earlier run")
  assert.equal(forSync({ createdAt: "2026-11-20T11:35:25.530Z" }, made), true, "no Run now waiting")
})

test("a change to an AI step's instructions is said in the version's words", async () => {
  const { stepsChanged } = await import("./chat")
  const step = (ask: string) => ({ name: "summary", type: "ai", say: "Summarise the emails", ask, from: [], out: [{ key: "text", say: "summary" }] })
  const cfg = (ask: string) => ({ plan: { starts: [], title: { fixed: "x" }, steps: [step(ask)] }, steps: [], when: "", asksFirst: [], sample: "" }) as never
  assert.match(stepsChanged(cfg("Summarise each email."), cfg("Summarise each email and put its sender next to its line.")), /Summarise the emails: now asks "Summarise each email and put its sender/)
})

test("a draft written while the person chose goes straight to its test when its choices fit it", async () => {
  const { sameAsDraft } = await import("./builder")
  const draft = {
    starts: [{ type: "event", app: "gmail", event: "New_Email_Arrives", say: "x", inputs: { thread: "first_email_only", "searchFields.label": ["Label_1"] } }],
    title: { fixed: "x" },
    steps: [
      { name: "log", type: "action", app: "google-sheets", action: "Add_New_Row_to_Sheet", say: "x", fields: { spreadsheet_Id: { fixed: "sheet1" }, grid_Id: { fixed: "0" }, column_selected: { fixed: "[\"Date\",\"From\"]", json: true } } },
      { name: "dm", type: "action", app: "slack", action: "Send_Direct_Message", say: "x", fields: { userId: { fixed: "PICK" } } },
    ],
  } as never
  const f = (key: string, kind: string, needs: string[] = []) => ({ key, label: key, kind, required: true, fromAccount: true, needs })
  const cards = [
    { step: "start", app: "gmail", appName: "Gmail", key: "New_Email_Arrives", kind: "event", say: "x", account: "me", fields: [f("thread", "choice"), f("searchFields.label", "multi")] },
    { step: "log", app: "google-sheets", appName: "Sheets", key: "Add_New_Row_to_Sheet", kind: "action", say: "x", account: "me", fields: [f("spreadsheet_Id", "pick"), f("grid_Id", "pick", ["spreadsheet_Id"]), f("column_selected", "multi", ["grid_Id"])] },
    { step: "dm", app: "slack", appName: "Slack", key: "Send_Direct_Message", kind: "action", say: "x", account: "me", fields: [f("userId", "pick")] },
  ]
  const ans = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).map(([k, value]) => [k, { value, label: "l" }]))
  const fits = (a0: Record<string, unknown>, a1: Record<string, unknown>, a2: Record<string, unknown>) => sameAsDraft(draft, { cards, answers: { 0: ans(a0), 1: ans(a1), 2: ans(a2) } } as never)
  const start = { thread: "first_email_only", "searchFields.label": ["Label_1"] }, sheet = { spreadsheet_Id: "sheet1", grid_Id: "0", column_selected: ["Date", "From"] }
  // the same choices, or a pick nothing waits on (the Slack user): straight to the test
  assert.equal(fits(start, sheet, { userId: "U1" }), true)
  // another sheet (its tab and columns wait on it), other columns, another label, a new sheet: the builder looks again
  assert.equal(fits(start, { ...sheet, spreadsheet_Id: "sheet2" }, { userId: "U1" }), false)
  assert.equal(fits(start, { ...sheet, column_selected: ["Date"] }, { userId: "U1" }), false)
  assert.equal(fits({ ...start, "searchFields.label": ["Label_2"] }, sheet, { userId: "U1" }), false)
  assert.equal(fits(start, { ...sheet, spreadsheet_Id: { new: "Mail log" } }, { userId: "U1" }), false)
})

test("what the cards ask, in words (bench 2, 21 Nov): each app's choices, for Captain and the Build it answer", async () => {
  const { setupWords } = await import("./setup")
  {
    const f = (label: string, o: object = {}) => ({ key: label, label, kind: "pick", required: true, fromAccount: true, needs: [], ...o }) as never
    const s = { answers: null, cards: [
      { step: "post", app: "slack", appName: "Slack", key: "Send", kind: "action", say: "Post", account: "x", fields: [f("Channel")] },
      { step: "row", app: "google-sheets", appName: "Google Sheets", key: "Add", kind: "action", say: "Add", account: "x", fields: [f("Spreadsheet"), f("Tab"), f("Note", { required: false, fromAccount: false })] },
    ] } as never
    assert.equal(setupWords(s), "Slack: channel; Google Sheets: spreadsheet, tab")
  }
})

test("every turn carries what the build knows (D292: viaSocket keeps only ~7 exchanges of a thread)", async () => {
  const { factsOf } = await import("./builder")
  const setup = { cards: [{ step: "post", app: "slack", appName: "Slack", key: "Send", kind: "action", say: "Post", account: "x", fields: [{ key: "channel", label: "Channel", kind: "pick", required: true, fromAccount: true, needs: [] }] }], answers: { "0": { channel: { value: "C1", label: "#sales" } } } } as never
  const f = factsOf({ setup, made: [], events: { "gmail:New": { real: true, sample: { subject: "Hi", From: { email: "a@b.c" } } } }, fields: { "slack:Send": [{ key: "channel", required: true }, { key: "text" }] as never }, plan: null, last: '{"ok":false}' })
  assert.match(f, /set-up choices .*#sales/)
  assert.match(f, /Event gmail:New \(a real one\), its paths: subject, From, From\.email/)
  assert.match(f, /Fields of slack:Send: required channel; all channel, text/)
  assert.match(f, /write_plan last answered: \{"ok":false\}/)
  assert.equal(factsOf({ events: {}, fields: {}, plan: null }), "")
})

test("task 1: the designer's choice is held by our code (real keys, required account fields, what a field waits on)", async () => {
  const { guardedFields, blockOf } = await import("./setup")
  const F = (key: string, o: object = {}) => ({ key, label: key, type: "string", ...o }) as never
  const fields = [F("spreadsheet", { required: true, fromAccount: true }), F("tab", { required: true, fromAccount: true, needs: ["spreadsheet"] }), F("thread_ts", { fromAccount: true }),
    F("channel", { fromAccount: true, when: "messageto == 'channel'" }), F("keyword"), F("mode", { options: [{ label: "A", value: "a" }, { label: "B", value: "b" }] })]
  // chose only the tab and a keyword: the spreadsheet comes with it (required, and the tab waits on it); the thread and the mode-gated channel stay off
  assert.deepEqual(guardedFields(fields, [{ key: "tab" }, { key: "keyword" }, { key: "nope" }]).map((f: { key: string }) => f.key), ["spreadsheet", "tab", "keyword"])
  // blocks: a list stays a list, a free value becomes a box, a fixed choice can be buttons
  assert.equal(blockOf(fields[0], "text"), "pick")
  assert.equal(blockOf(fields[4], "text"), "text")
  assert.equal(blockOf(fields[5], "choice"), "choice")
  assert.equal(blockOf(fields[0], "multi"), "multi")
})

test("live test 21 Nov: a chosen field shown only by a mode that is not on the card always shows, and must be filled", async () => {
  const { fieldsFor } = await import("./setup")
  const fields = [{ key: "query", label: "Search By", type: "multiselect", options: [{ label: "Sender Email", value: "senderEmail" }, { label: "Subject", value: "subject" }] },
    { key: "searchFields.senderEmail", label: "Sender Email", type: "string", when: "context?.inputData?.query?.includes('senderEmail')", requiredIfShown: true }] as never
  const out = fieldsFor("gmail", fields, [], {}, { choices: {} }, true, "", [{ key: "searchFields.senderEmail", block: "text", label: "What are your clients' email addresses?" }])
  assert.deepEqual(out.map(f => f.key), ["searchFields.senderEmail"])
  assert.equal(out[0].when, undefined, "its mode is not on the card, so the box always shows")
  assert.equal(out[0].required, true)
  assert.equal(out[0].kind, "text")
  assert.equal(out[0].thing, "sender email")
})

test("task 3: viaSocket's samples are never taken as real events (any app)", async () => {
  const { isSampleEvent } = await import("./shape")
  assert.equal(isSampleEvent({ viasocketHelp: "This data is only sample", payload: { name: "x" } }), true)
  assert.equal(isSampleEvent({ properties: { firstname: "Brian Halligan (Sample Contact)", email: "bh@hubspot.com" } }), true)
  assert.equal(isSampleEvent({ note: "This is a sample payload", card: { name: "Urgent" } }), true)
  assert.equal(isSampleEvent({ subject: "Invoice 42", From: { email: "raj@shop.in" } }), false)
  assert.equal(isSampleEvent(null), false)
})

test("a new one that starts the automation needs what each entry will have (round, 21 Nov: it went round 6 minutes)", async () => {
  const { newAsks } = await import("./setup")
  const start = { ...card, kind: "event" as const }
  const made = (holds?: string) => ({ "0": { spreadsheet_Id: { value: { new: "Leads", ...(holds !== undefined ? { holds } : {}) }, label: "New: Leads" } } })
  assert.deepEqual(missing({ cards: [start], answers: null }, made()), ['Google Sheets: what each new entry in "Leads" will have'])
  assert.deepEqual(missing({ cards: [start], answers: null }, made("  ")), ['Google Sheets: what each new entry in "Leads" will have'])
  assert.deepEqual(missing({ cards: [start], answers: null }, made("Name, Email")), [])
  // a new sheet a step writes to: the builder picks its columns from the job, as before
  assert.deepEqual(missing({ cards: [card], answers: null }, made()), [])
  assert.deepEqual(newAsks({ cards: [start], answers: made("Name, Email") }).map(x => [x.name, x.starts, x.holds]), [["Leads", true, "Name, Email"]])
  assert.deepEqual(newAsks({ cards: [card], answers: made() }).map(x => [x.starts, "holds" in x]), [[false, false]])
})

test("a thing the words name outright is found by its name only (round, 21 Nov: 'Test automations sheet' for '... called Test automations contacts')", async () => {
  const { calledIn } = await import("./setup")
  const things = ["spreadsheet", "Google Sheets"]
  assert.equal(calledIn("when a new contact is added in HubSpot, add their name and email to a Google Sheet called Test automations contacts", things), "Test automations contacts")
  assert.equal(calledIn('log it to the sheet named "Mail log" every day', things), "Mail log")
  assert.equal(calledIn("when a new row is added to my Google Sheet called Leads, send me a Slack DM", things), "Leads")
  // named for another app's thing: not this field's
  assert.equal(calledIn("post to the channel called ops with the new row", things), null)
  assert.equal(calledIn("add each new email to my orders sheet", things), null)
})

test("Make a new one is offered only where the app can make that thing (Asha's live test, 22 Nov: a new folder on a Google Docs card)", async () => {
  const { canMake } = await import("./setup")
  const docs = [{ key: "Create_Document_From_Text", name: "Create Document From Text" }, { key: "Add_or_Replace_Text_In_Tab", name: "Add or Replace Text In Tab" }, { key: "Create_Tab_in_Document", name: "Create Tab in Document" }, { key: "List_Documents", name: "List Documents" }]
  assert.equal(canMake("folder", docs), false)
  assert.equal(canMake("document", docs), true)
  assert.equal(canMake("tab", docs), true)
  const sheets = [{ key: "Create_a_Spreadsheet", name: "Create a Spreadsheet" }, { key: "Create_Subsheet", name: "Create Subsheet" }, { key: "Add_New_Row_to_Sheet", name: "Add New Row" }]
  assert.equal(canMake("spreadsheet", sheets), true)
  assert.equal(canMake("Sheets", sheets), true)
  assert.equal(canMake("channel", [{ key: "Send_Message", name: "Send Message" }, { key: "New_Message", name: "New Message", type: "trigger" }]), false)
})

test("a new one of something the app cannot make is refused with what to do (Asha's live retry, 22 Nov: New: yeppa folder)", async () => {
  const docs = { step: "log", app: "google-docs", appName: "Google Docs", key: "Add_or_Replace_Text_In_Tab", kind: "action" as const, say: "Add a line", account: "me@x.com",
    fields: [{ key: "folder_id", label: "Folder", thing: "folder", kind: "pick" as const, required: false, fromAccount: true, needs: [], makes: false }, { key: "document_id", label: "Document", thing: "document", kind: "pick" as const, required: true, fromAccount: true, needs: ["folder_id"], makes: true }] }
  const left = missing({ cards: [docs], answers: null }, { "0": { folder_id: { value: { new: "yeppa" }, label: "New: yeppa" } } })
  assert.ok(left.some(x => /Google Docs: Folder \(Google Docs cannot make a new folder, so pick one you have\)/.test(x)), left.join("; "))
  assert.deepEqual(missing({ cards: [docs], answers: null }, { "0": { folder_id: { value: "f1", label: "My Drive" }, document_id: { value: { new: "Test log" }, label: "New: Test log" } } }), [])
})

test("a part of something made (a new document's tab, not on the card) is never the person's to choose (confirming round, 22 Nov)", () => {
  const F = [{ key: "folder_id", label: "Folder", type: "dropdown", fromAccount: true, required: true }, { key: "document_id", label: "Document", type: "dropdown", fromAccount: true, required: true, needs: ["folder_id"] }, { key: "tab_id", label: "Tab", type: "dropdown", fromAccount: true, required: true, needs: ["document_id"] }] as F[]
  const card = { step: "log", app: "google-docs", appName: "Google Docs", key: "Add_or_Replace_Text_In_Tab", kind: "action" as const, say: "Add a line", account: "me@x.com", fields: fieldsFor("google-docs", F.slice(0, 2), ["folder_id", "document_id"], {}, { choices: {} }) }
  const plan = { starts: [], steps: [{ type: "action", name: "log", app: "google-docs", action: "Add_or_Replace_Text_In_Tab", fields: { folder_id: { fixed: "root" }, document_id: { fixed: "doc-new" }, tab_id: { fixed: "t.0" } } }] } as never
  const madeNew = { cards: [card], answers: { "0": { folder_id: { value: "root", label: "Base Folder" }, document_id: { value: { new: "Log" }, label: "New: Log" } } } }
  assert.deepEqual(unanswered(plan, () => F, madeNew), [])
  // a document they picked: its tab is still theirs
  const picked = { cards: [card], answers: { "0": { folder_id: { value: "root", label: "Base Folder" }, document_id: { value: "doc-1", label: "Log" } } } }
  assert.deepEqual(unanswered(plan, () => F, picked), ["step log (google-docs Add_or_Replace_Text_In_Tab): Tab"])
})

test("a placeholder shows only when it says what to type, never viaSocket's sample value (walkthrough, 23 Nov)", async () => {
  const { hint } = await import("./setup")
  assert.equal(hint("Application for job interview"), false)
  assert.equal(hint("Enter keywords"), true)
  assert.equal(hint("e.g. orders, invoices"), true)
})

test("a text the words already give comes filled in on the card (walkthrough, 23 Nov)", () => {
  const f = [{ key: "searchFields.subject", label: "Subject", type: "string", required: false }] as Parameters<typeof fieldsFor>[1]
  const got = fieldsFor("gmail", f, ["searchFields.subject"], {}, { choices: {} }, true, "order emails", [{ key: "searchFields.subject", block: "text", value: "order" }])
  assert.deepEqual(got[0]?.suggest, { value: "order", label: "order" })
})

test("a writing step's own content is never a question on its card; a read's filter words still are (manager, 23 Nov)", async () => {
  const { isContent, isReadKey } = await import("./setup")
  for (const k of ["subject", "messageBody", "body", "text", "message", "html", "content", "body_plain"]) assert.ok(isContent(k), k)
  for (const k of ["spreadsheet", "channel_id", "searchFields.from", "title", "to"]) assert.ok(!isContent(k), k)
  assert.ok(isContent("searchFields.subject"), "the last part decides; a read keeps it because the step is a read")
  assert.ok(isReadKey("Search_Email_Messages") && isReadKey("List_all_Mails") && !isReadKey("Send_Email") && !isReadKey("Add_Row"))
})

test("the account the person named in the chat is the one picked; none or two named picks nothing (live proofs, 25 Nov)", async () => {
  const { namedAccount } = await import("./setup")
  const list = [{ id: 7, account: "other@acme.com" }, { id: 3, account: "sam@acme.com" }]
  assert.equal(namedAccount(list, "Send it from sam@acme.com every Monday"), 3)
  assert.equal(namedAccount(list, "email me at sam@acme.com."), 3)
  assert.equal(namedAccount(list, "send a summary every Monday"), null)
  assert.equal(namedAccount(list, "from sam@acme.com or other@acme.com"), null)
  assert.equal(namedAccount(list, "from xsam@acme.com"), null, "a longer address is not this one")
  assert.equal(namedAccount(list, "from sam@acme.company"), null)
})

test("a send's card has no optional list from the account unless the builder asked for it (live proofs, 25 Nov)", () => {
  const f = [{ key: "to", label: "To", type: "string", required: true }, { key: "label", label: "Label", type: "dropdown", fromAccount: true, required: false }] as Parameters<typeof fieldsFor>[1]
  const chosen = [{ key: "label", block: "pick" as const, label: "Which label?" }]
  assert.deepEqual(fieldsFor("gmail", f, [], {}, { choices: {} }, false, "", chosen, true).map(x => x.key), [])
  assert.deepEqual(fieldsFor("gmail", f, ["label"], {}, { choices: {} }, false, "", chosen, true).map(x => x.key), ["label"], "asked by the builder")
  assert.deepEqual(fieldsFor("gmail", f, [], {}, { choices: {} }, false, "", chosen, false).map(x => x.key), ["label"], "a read keeps its filters")
})

test("givenAddress: a recipient box the person types when the words settle it", async () => {
  const { givenAddress } = await import("./setup")
  const ana = "send the report to ana@acme.com"
  for (const key of ["to", "cc", "bcc", "email", "emails", "recipient", "recipients", "to_email", "email_address", "send_to", "receiver"])
    assert.equal(givenAddress({ key, kind: "text" }, ana), true, key)
  for (const label of ["Email address", "Recipient", "Which Gmail user are you?"])
    assert.equal(givenAddress({ key: "x", label, kind: "text" }, ana), true, label)
  assert.equal(givenAddress({ key: "to", kind: "text" }, "email me the summary every morning"), true)
  assert.equal(givenAddress({ key: "to", kind: "text" }, "email the team the summary"), false)
  assert.equal(givenAddress({ key: "to", fromAccount: true, kind: "pick" }, ana), false)
  assert.equal(givenAddress({ key: "subject", kind: "text" }, ana), false)
  assert.equal(givenAddress({ key: "to", kind: "pick" }, ana), false)
})
