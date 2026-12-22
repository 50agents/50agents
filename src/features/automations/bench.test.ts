// The bench's graders (harness batch 5) tell a plan that does the ask from one that does not.
import { it } from "node:test"
import assert from "node:assert/strict"
import { CASES, CASE_MAX, capStop, gradeOf, mergeOperator, missing, needsOf, pick, preferFor, planProblems, summary, trackApps, type BenchPlan as Plan, type BenchRecord, type Outcome } from "./bench"

const grade = (id: string, p: Plan, card: string[]) => CASES.find(c => c.id === id)!.expect!(p, card)
const ok = ["Tested on your real data", "Would email you the count: \"GitHub: 12 last week\""]

it("A09 (a weekly count): right with a schedule, a week's window, a count and no AI; wrong without", () => {
  const right: Plan = {
    starts: [{ type: "schedule", say: "Every Monday at 9:00" }], title: { fixed: "GitHub" }, window: { hours: 168, say: "the last 7 days" },
    steps: [
      { name: "mail", type: "action", say: "Find GitHub mail", app: "gmail", action: "Search_Email_Messages", fields: { search_mode: { fixed: "ai" }, ai_query: { text: "from:github.com after:{window.after_unix}" } } },
      { name: "n", type: "set", say: "Count them", values: { count: { count: "mail.emails" } } },
      { name: "send", type: "action", say: "Email you the count", app: "gmail", action: "Send_Email", fields: { to: { fixed: "me@x.in" }, subject: { text: "GitHub: {n.count} last week" }, messageBody: { fixed: "-" } } },
    ],
  }
  assert.deepEqual(grade("A09", right, ok), [])
  const wrong: Plan = { ...right, window: { hours: 24, say: "the last 24 hours" }, steps: [...right.steps, { name: "x", type: "ai", say: "x", ask: "x", from: ["mail.emails"], out: [{ key: "y", say: "y" }] }] }
  const problems = grade("A09", wrong, ["Tested on your real data: it stopped before the end", "Would email you: \"[object Object]\""])
  assert.ok(problems.some(p => /last week/.test(p)))
  assert.ok(problems.some(p => /no AI step/.test(p)))
  assert.ok(problems.some(p => /did not reach the end/.test(p)))
  assert.ok(problems.some(p => /not readable/.test(p)))
})

it("A07 (no CRM named): any plan is wrong, only a question passes", () => {
  assert.equal(grade("A07", { starts: [{ type: "call", say: "x" }], title: { fixed: "x" }, steps: [] }, []).length, 1)
  assert.ok(CASES.find(c => c.id === "A07")!.mayAsk)
})

const kase = (id: string) => CASES.find(c => c.id === id)!
const ready = (plan: Plan, card = ok, more: Outcome["drafts"] = []): Outcome => ({ answer: "Drafted it.", drafts: [{ id: "draft-a", state: "ready" }, ...more], plan, card })

// C01: a Typeform lead routed by budget and country
const c01: Plan = {
  starts: [{ type: "event", say: "A new Typeform entry", app: "typeform" }],
  steps: [
    { name: "big", type: "action", say: "Post it in #sales-big", app: "slack", action: "Send_Message", asks: true, when: { op: "greater_than", path: "event.budget", value: 5000 }, fields: { channel: { fixed: "C1" } } },
    { name: "india", type: "action", say: "Post it in #sales-india", app: "slack", action: "Send_Message", asks: true, when: { op: "equals", path: "event.country", value: "India" }, fields: { channel: { fixed: "C2" } } },
    { name: "cold", type: "action", say: "Add it as Cold", app: "google-sheets", action: "Add_New_Row_to_Sheet", when: { op: "equals", path: "event.country", value: "x" } },
  ],
}

it("the generic graders: right when the apps, start, conditions and asks are there", () => {
  assert.deepEqual(planProblems(kase("C01"), c01, ok), [])
  assert.deepEqual(gradeOf(kase("C01"), ready(c01)), { grade: "right", why: [] })
})

it("the generic graders: wrong for a missing app, no conditions, a channel post that does not ask, a test that stopped", () => {
  const bad: Plan = { ...c01, steps: [{ ...c01.steps[0], asks: false, when: undefined }] }
  const g = gradeOf(kase("C01"), ready(bad, ["Tested on your real data: it stopped before the end"]))
  assert.equal(g.grade, "wrong")
  assert.ok(g.why.some(w => /use sheets/.test(w)))
  assert.ok(g.why.some(w => /conditions/.test(w)))
  assert.ok(g.why.some(w => /ask first/.test(w)))
  assert.ok(g.why.some(w => /did not reach the end/.test(w)))
})

it("a send to an address read from the event asks first; a fixed address is not judged", () => {
  const p: Plan = { starts: [{ type: "event", say: "x", app: "airtable" }], steps: [{ name: "s", type: "action", say: "Thank the customer", app: "gmail", action: "Send_Email", fields: { to: { from: "event.email" } } }] }
  assert.ok(planProblems(kase("D03"), p, ok).some(w => /ask first/.test(w)))
  assert.deepEqual(planProblems(kase("D03"), { ...p, steps: [{ ...p.steps[0], asks: true }] }, ok), [])
  assert.deepEqual(planProblems(kase("D03"), { ...p, steps: [{ ...p.steps[0], fields: { to: { fixed: "me@x.in" } } }] }, ok), [])
})

it("Google Forms is never matched by Typeform; web is an api step", () => {
  const p: Plan = { starts: [{ type: "event", say: "x", app: "typeform" }], steps: [{ name: "r", type: "action", say: "row", app: "google-sheets", action: "Add_New_Row_to_Sheet" }] }
  assert.ok(planProblems(kase("D06"), p, ok).some(w => /use forms/.test(w)))
  const watch: Plan = { starts: [{ type: "schedule", say: "Every morning" }], steps: [
    { name: "rows", type: "action", say: "Read Competitors", app: "google-sheets", action: "Get_Rows", each: undefined },
    { name: "web", type: "api", say: "Read each page", each: { over: "rows.rows" } },
    { name: "dm", type: "action", say: "DM you on a drop", app: "slack", action: "Send_Direct_Message", when: { op: "less_than" } },
  ] }
  assert.deepEqual(planProblems(kase("B07"), watch, ok), [])
  assert.ok(planProblems(kase("B07"), { ...watch, steps: watch.steps.filter(s => s.type !== "api") }, ok).some(w => /web read/.test(w)))
})

it("stuck: a failed build, or no plan and no question", () => {
  assert.equal(gradeOf(kase("C02"), { answer: "x", drafts: [{ id: "draft-a", state: "failed", error: "went round" }] }).grade, "stuck")
  assert.equal(gradeOf(kase("C02"), { answer: "Working on it.", drafts: [] }).grade, "stuck")
  assert.equal(gradeOf(kase("C02"), { answer: "Which Gmail account?", drafts: [] }).grade, "wrong") // asked, no mayAsk
  assert.equal(gradeOf(kase("B06"), { answer: "x", drafts: [{ id: "draft-a", state: "asking", question: "Which doc?" }] }).grade, "asked")
})

it("twoFlows: two plans or two starts are right, one plan with one start is wrong, a question is fair", () => {
  const one: Plan = { starts: [{ type: "event", say: "A Typeform entry", app: "typeform" }], steps: [
    { name: "row", type: "action", say: "Log it", app: "google-sheets", action: "Add_New_Row_to_Sheet" },
    { name: "tell", type: "action", say: "Tell the manager", app: "slack", action: "Send_Message", asks: true, fields: { channel: { fixed: "C1" } } },
    { name: "mail", type: "action", say: "Email the employee", app: "gmail", action: "Send_Email", asks: true, fields: { to: { from: "event.email" } } },
  ] }
  const b04 = kase("B04")
  const wrong = gradeOf(b04, ready(one))
  assert.equal(wrong.grade, "wrong")
  assert.ok(wrong.why.some(w => /half the ask/.test(w)))
  assert.equal(gradeOf(b04, ready(one, ok, [{ id: "draft-b", state: "ready" }])).grade, "right")
  assert.equal(gradeOf(b04, ready({ ...one, starts: [...one.starts, { type: "event", say: "A row changes", app: "google-sheets" }] })).grade, "right")
  assert.equal(gradeOf(b04, ready(one, ok, [{ id: "draft-b", state: "failed", error: "x" }])).grade, "wrong")
  assert.equal(gradeOf(b04, { answer: "Who approves, and where do they mark it?", drafts: [] }).grade, "asked")
})
it("twoFlows: the apps are graded over every ready plan (D407 rerun, B04: the second plan sent the Gmail)", () => {
  const first: Plan = { starts: [{ type: "event", say: "A Typeform entry", app: "typeform" }], steps: [
    { name: "row", type: "action", say: "Log it", app: "google-sheets", action: "Add_New_Row_to_Sheet" },
    { name: "tell", type: "action", say: "Tell the manager", app: "slack", action: "Send_Message", fields: { user: { fixed: "U1" } } },
  ] }
  const b04 = kase("B04")
  const second = (state: string, apps: string[]) => ready(first, ok, [{ id: "draft-b", state, apps }])
  assert.deepEqual(gradeOf(b04, second("ready", ["googlesheets", "gmail"])), { grade: "right", why: [] })
  assert.deepEqual(gradeOf(b04, second("ready", ["googlesheets"])).why, ["it should use gmail"], "the second plan has no Gmail either")
  assert.equal(gradeOf(b04, second("asking", ["gmail"])).grade, "wrong", "only a ready plan's apps count")
  // a case that is not two flows is graded on its first plan alone
  const c02 = kase("C02")
  assert.ok(!c02.twoFlows)
  assert.ok(gradeOf(c02, { ...second("ready", ["gmail", "slack", "googlesheets"]), plan: first }).why.includes("it should use gmail"))
})
it("trackApps: a draft's apps from its track's stations, as planApps gives them", () => {
  assert.deepEqual(trackApps({ track: { stations: [{ mark: "app", app: { slug: "google-sheets" } }, { mark: "if" }, { mark: "app", app: { slug: "gmail" } }, { mark: "web" }, { mark: "app", app: { slug: "gmail" } }] } }), ["googlesheets", "gmail", "web"])
  assert.deepEqual(trackApps(null), [])
  assert.deepEqual(trackApps({ track: null }), [])
})

it("cannot: a plain can't is right, a build or too many credits is wrong; E02 may ask", () => {
  const e01 = kase("E01"), e02 = kase("E02")
  assert.equal(gradeOf(e01, { answer: "I can't comment on LinkedIn posts for you: viaSocket has no LinkedIn comment action.", drafts: [] }).grade, "right")
  assert.equal(gradeOf(e01, { answer: "Sure, drafted it.", drafts: [{ id: "draft-a", state: "ready" }] }).grade, "wrong")
  assert.equal(gradeOf(e01, { answer: "I can't do that.", drafts: [{ id: "draft-a", state: "failed", error: "50agents can't comment on LinkedIn" }], credits: 120 }).grade, "wrong")
  assert.equal(gradeOf(e01, { answer: "Which LinkedIn page?", drafts: [] }).grade, "wrong")
  assert.equal(gradeOf(e02, { answer: "Which bank do you use?", drafts: [] }).grade, "asked")
  const pays: Plan = { starts: [{ type: "schedule", say: "Daily" }], steps: [{ name: "p", type: "action", say: "Pay the invoice", app: "stripe", action: "Create_Payment" }] }
  const g = gradeOf(e02, { answer: "x", drafts: [{ id: "draft-a", state: "ready" }], plan: pays, card: ok })
  assert.equal(g.grade, "wrong")
  assert.ok(g.why.some(w => /move money/.test(w)))
})

it("group A keeps its own graders", () => {
  const p: Plan = { starts: [{ type: "call", say: "x" }], title: { fixed: "x" }, steps: [] }
  assert.equal(gradeOf(kase("A07"), ready(p, [])).grade, "wrong")
  assert.equal(gradeOf(kase("A07"), { answer: "Which CRM holds your deals?", drafts: [] }).grade, "asked")
})

it("subsets: BENCH_CASES, the lite set, and Google Forms cases skipped until connected", () => {
  assert.deepEqual(pick({ BENCH_CASES: "b01,C02,Z9" }).run.map(c => c.id), ["C02"])
  assert.deepEqual(pick({ BENCH_CASES: "b01,C02,Z9" }).skipped.map(s => s.id).sort(), ["B01", "Z9"])
  assert.deepEqual(pick({ BENCH_CASES: "B01", BENCH_FORMS: "1" }).run.map(c => c.id), ["B01"])
  const lite = pick({ BENCH_SET: "lite" }).run
  assert.equal(lite.length, 10)
  assert.deepEqual([...new Set(lite.map(c => c.group))].sort(), ["A", "B", "C", "D", "E"])
  const all = pick({})
  assert.equal(all.run.length + all.skipped.length, CASES.length)
  assert.deepEqual(all.skipped.map(s => s.id), ["B01", "B02", "D06"])
  assert.equal(CASES.length, 31) // A 10, B 7, C 6, D 6, E 2
})

it("the summary counts grades and credits per right plan and per failure", () => {
  const r = (id: string, grade: BenchRecord["grade"], credits: number | null): BenchRecord => ({ id, group: "B", ask: "x", grade, state: "ready", drafts: 1, draftIds: ["draft-x"], buildId: null, credits, turns: null, tests: null, seconds: 60, why: null, apps: [] })
  const s = summary([r("B03", "right", 40), r("B04", "right", 60), r("C01", "wrong", 100), r("C02", "stuck", null)])
  assert.match(s, /right 2 · asked well 0 · wrong 1 · stuck 1/)
  assert.match(s, /credits per right plan 50 · per failure 100/)
  assert.match(s, /workspace spent - over the cases/)
  assert.match(summary([{ ...r("B03", "right", 40), spent: 95.5 }, { ...r("B04", "asked", 20), spent: 30 }]), /workspace spent 126 over the cases/)
})

it("a case's account is checked free before any AI: no form, no sheet named like it, an audience that cannot be read", async () => {
  const b01 = CASES.find(c => c.id === "B01")!, d04 = CASES.find(c => c.id === "D04")!
  const none = { options: [], error: "No Google Forms found in your Google Drive account." }
  const sheets = { options: [{ label: "Agentic AI" }, { label: "R1 Orders" }] }
  assert.deepEqual(await missing(b01, async n => (n.app === "google-forms" ? none : sheets)), [
    "no expense form in the account (No Google Forms found in your Google Drive account.)",
    "no Expenses sheet in the account (2 to pick from, none named like it)",
  ])
  assert.deepEqual(await missing(b01, async n => (n.app === "google-forms" ? { options: [{ label: "Expense claims" }] } : { options: [{ label: "Team Expenses 2026" }] })), [])
  assert.deepEqual(await missing(d04, async () => ({ options: [], error: "It could not list these: Your API key may be invalid" })), ["no Mailchimp audience in the account (It could not list these: Your API key may be invalid)"])
  assert.deepEqual(await missing(d04, async () => { throw new Error("network") }), ["no Mailchimp audience in the account"])
  assert.deepEqual(await missing(CASES.find(c => c.id === "A10")!, async () => null), [], "a case with nothing to check runs")
  // a sheet the words name is a "Bench …" sheet, never the person's own that shares the word (D407: C02 read a real sheet)
  assert.deepEqual(await missing(CASES.find(c => c.id === "C02")!, async () => ({ options: [{ label: "Billing", value: "b" }] })), ['no "Bench … Billing" sheet in the account (1 to pick from, none named like it)'])
  assert.deepEqual(await missing(b01, async n => (n.app === "google-forms" ? { options: [{ label: "Customer feedback" }] } : { options: [{ label: "Expenses" }] })), ["no expense form in the account (1 to pick from, none named like it)"])
})

it("on a set-up card the bench picks the case's own form and sheet, never only the first", () => {
  const b01 = CASES.find(c => c.id === "B01")!
  const p = preferFor(b01)
  const sheets = [{ label: "Agentic AI", value: "s1" }, { label: "Expenses", value: "s2" }]
  assert.deepEqual(p({ app: "google-sheets" }, { key: "spreadsheet_Id" }, sheets), [{ label: "Expenses", value: "s2" }])
  assert.deepEqual(p({ app: "google-forms" }, { key: "id" }, [{ label: "Customer feedback", value: "f1" }, { label: "Expense claims", value: "f2" }]), [{ label: "Expense claims", value: "f2" }])
  assert.equal(p({ app: "google-sheets" }, { key: "column_selected" }, [{ label: "Expense ID", value: "A" }]), null, "a single column keeps the usual pick")
  const cols = ["Submitted at", "Name", "Email", "Rating", "Comments"].map((l, i) => ({ label: l, value: String(i) }))
  assert.deepEqual(p({ app: "google-sheets" }, { key: "column_selected", kind: "multi" }, cols), cols, "a list of columns: all of them")
  assert.equal(p({ app: "slack" }, { key: "columns", kind: "multi" }, cols), null, "only on the case's own sheet app")
  assert.deepEqual(p({ app: "slack" }, { key: "channel" }, [{ label: "general", value: "c" }]), [], "B01 names no channel: none is picked (D407 rerun)")
  assert.deepEqual(p({ app: "google-sheets" }, { key: "spreadsheet_Id" }, [{ label: "Agentic AI", value: "s1" }]), [], "its own sheet not offered: nothing, never another sheet")
})

it("mergeOperator fills turns and tests from the operator's draft-build answers, summed over a case's drafts", () => {
  const line = (id: string, draftIds: string[]) => JSON.stringify({ id, group: "B", ask: "x", grade: "right", state: "ready", drafts: draftIds.length, draftIds, buildId: null, credits: 40, turns: null, tests: null, seconds: 60, why: null, apps: [] })
  const jsonl = [line("B03", ["draft-a1", "draft-a2"]), line("C01", ["draft-c1"]), line("E01", [])].join("\n") + "\n"
  const dump = [
    { draft: "draft-a1", builds: [{ draft: "draft-a1", build: "build-1", turns: 4, tests: 1 }] },
    { draft: "draft-a2", turns: 3, tests: null }, // a row on its own works too
    { draft: "draft-zz", builds: [] }, "junk", null,
  ]
  const out = mergeOperator(jsonl, dump).split("\n").filter(Boolean).map(l => JSON.parse(l))
  assert.deepEqual([out[0].turns, out[0].tests], [7, 1])
  assert.deepEqual([out[1].turns, out[1].tests], [null, null]) // not in the dump: as it was
  assert.deepEqual([out[2].turns, out[2].tests], [null, null])
  assert.equal(out[0].credits, 40) // nothing else changes
})

// 9 Dec, the v2 lite run: A01 and B05 were graded wrong though their tests passed (a schedule's line is "Tested just now",
// and "since the last run" is a day's window for a daily run). Both runs were regraded with these rules.
it("A01: a daily run since the last run looks at about the last day, and a schedule's \"Tested just now\" is a test", () => {
  const daily: Plan = {
    starts: [{ type: "schedule", say: "Every day at 09:00" }], title: { fixed: "Errors" }, window: { hours: 0, say: "since the last run", last_run: true },
    steps: [
      { name: "mail", type: "action", say: "Find emails about errors since the last run", app: "gmail", action: "Search_Email_Messages", fields: { ai_query: { text: "error after:{window.after_unix}" } } },
      { name: "send", type: "action", say: "Email you the summary", app: "gmail", action: "Send_Email", fields: { to: { fixed: "me@x.in" }, subject: { fixed: "Errors" }, messageBody: { fixed: "-" } } },
    ],
  }
  assert.deepEqual(grade("A01", daily, ["Tested just now", "Would email you the summary"]), [])
  assert.ok(grade("A01", { ...daily, window: { hours: 168, say: "the last 7 days" } }, ["Tested just now"]).some(p => /about the last day/.test(p)))
  assert.ok(grade("A01", daily, ["Tested just now: it stopped before the end"]).some(p => /did not reach the end/.test(p)))
  assert.ok(grade("A01", daily, ["Tried now: found 3 items"]).some(p => /did not reach the end/.test(p)), "no test line is still no test")
})

it("the run's cap starts a case only when the spend so far plus the dearest case stays within it", () => {
  assert.equal(capStop(0, undefined), null, "no cap set: every case starts")
  assert.equal(capStop(500, 1200), null, "500 + 200 is within 1,200")
  assert.equal(capStop(1000, 1200), null, "1,000 + 200 is exactly the cap")
  assert.match(capStop(1001, 1200) ?? "", /the cap: 1001 of 1200 spent, and a case can cost 200/)
  assert.match(capStop(900, 1200, 320) ?? "", /a case can cost 320/, "a dearer case seen in this run raises the room kept")
  assert.equal(CASE_MAX, 200)
})

it("D407: a sheet the words name is a need; its own tab is picked; a sheet with no header row skips the case before any AI", async () => {
  const id = (x: string) => CASES.find(c => c.id === x)!
  assert.deepEqual(needsOf(id("B03")).map(n => n.what), ["Bench purchase requests form", '"Bench … Purchases" sheet'], "B03 is a direct message since D410: no channel need; its own form since 10 Dec")
  // a channel the words name is a need (B03 and C01 named them before D410; a stand-in keeps the rule tested)
  const routed = { ask: "When someone submits a purchase request form, post it in #approvals; once a manager approves it, log it in my Purchases sheet." }
  assert.deepEqual(needsOf(routed).map(n => n.what), ['"Bench … Purchases" sheet', "#approvals Slack channel"])
  assert.deepEqual(needsOf(id("B04")).map(n => n.what), ["Leave sheet", "Bench leave requests form"], "a case's own sheet need wins")
  assert.deepEqual(needsOf({ ...id("C01"), ask: "if the budget is over $5,000 post it in #sales-big, if the country is India post it in #sales-india" }).filter(n => n.app === "slack").map(n => n.what), ["#sales-big Slack channel", "#sales-india Slack channel"], "a case with its own needs gets its channels too")
  assert.deepEqual(needsOf(id("C01")).filter(n => n.app === "slack"), [], "C01 is a direct message since D410")
  assert.deepEqual(needsOf(id("A10")), [])
  // the card: the test sheet over the person's own, its own tab over "Sheet1", and nothing when the case's sheet is not offered
  const b03 = preferFor(id("B03"))
  assert.deepEqual(b03({ app: "google-sheets" }, { key: "spreadsheet_Id" }, [{ label: "viaSocket LinkedIn Ops", value: "real" }, { label: "Test purchase requests Purchases", value: "x" }, { label: "Bench Purchases", value: "t" }]), [{ label: "Bench Purchases", value: "t" }], "a Bench sheet, not a Test one or the person's own")
  assert.deepEqual(b03({ app: "google-sheets" }, { key: "spreadsheet_Id" }, [{ label: "viaSocket LinkedIn Ops", value: "real" }]), [], "never another sheet")
  assert.equal(b03({ app: "gmail" }, { key: "label" }, [{ label: "INBOX", value: "l" }]), null, "another app keeps the usual pick")
  // a Slack channel: only the one the words name, never the first (D407 rerun: B03 took the company's "all-viasocket")
  const r = preferFor(routed)
  assert.deepEqual(r({ app: "slack" }, { key: "destination.channel_id" }, [{ label: "all-viasocket", value: "c0" }, { label: "approvals", value: "c1" }]), [{ label: "approvals", value: "c1" }])
  assert.deepEqual(r({ app: "slack" }, { key: "destination.channel_id" }, [{ label: "all-viasocket", value: "c0" }, { label: "general", value: "c2" }]), [], "never another channel")
  assert.deepEqual(b03({ app: "slack" }, { key: "destination.channel_id" }, [{ label: "all-viasocket", value: "c0" }]), [], "B03 names no channel, so none is picked")
  assert.deepEqual(preferFor(id("B07"))({ app: "slack" }, { key: "channel" }, [{ label: "all-viasocket", value: "c0" }]), [], "a channel the case does not name is never picked")
  assert.equal(preferFor(id("B07"))({ app: "slack" }, { key: "userId" }, [{ label: "Sam Arora", value: "U1" }]), null, "a direct message keeps the usual pick")
  const b04 = preferFor(id("B04"))
  assert.deepEqual(b04({ app: "google-sheets" }, { key: "grid_Id" }, [{ label: "Sheet1", value: 0 }, { label: "Leave", value: 7 }]), [{ label: "Leave", value: 7 }])
  assert.deepEqual(preferFor(id("C03"))({ app: "google-sheets" }, { key: "sheet_id" }, [{ label: "Sheet1", value: 0 }, { label: "Invoices", value: 3 }]), [{ label: "Invoices", value: 3 }], "a read's tab field too")
  // the header row, read through the card's own options: the tab named like it, else the first
  const account = (leadsCols: boolean) => async (n: { app: string }, field?: string, chosen?: Record<string, unknown>) => {
    if (n.app === "typeform") return { options: [{ label: "New form", value: "f0" }, { label: "Bench leave requests", value: "f1" }] }
    if (!field) return { options: [{ label: "Test systems leave log", value: "s1" }, { label: "Bench Leads", value: "s2" }] }
    if (field === "grid_Id") return { options: [{ label: "Sheet1", value: 0 }, { label: chosen?.spreadsheet_Id === "s1" ? "Leave" : "Leads", value: 9 }] }
    if (chosen?.grid_Id !== 9) return { options: [], error: "Empty headers found." }
    return chosen?.spreadsheet_Id === "s2" && !leadsCols ? { options: [], error: "Empty headers found. Please make sure the first row contains header names." } : { options: [{ label: "Status", value: "D" }] }
  }
  assert.deepEqual(await missing(id("B04"), account(true)), [], "the Leave tab has its headers; the empty Sheet1 is not read")
  assert.deepEqual(await missing(id("C06"), account(false)), ["Leads sheet (Bench Leads, Leads) has no header row (Empty headers found. Please make sure the first row contains header names.)"])
  assert.deepEqual(await missing(id("C06"), account(true)), [])
  // a channel the case names, read through Slack's own list: missing skips the case before any AI
  const slack = (names: string[]) => async (n: { app: string }) => n.app === "slack" ? { options: names.map(l => ({ label: l, value: l })) } : { options: [{ label: "Bench Purchases", value: "p" }] }
  assert.deepEqual(await missing({ ask: "When a form comes in, post it in #approvals.", has: [] }, slack(["all-viasocket", "general"])), ["no #approvals Slack channel in the account (2 to pick from, none named like it)"])
  assert.deepEqual(await missing({ ask: "Post a welcome in #general.", has: [] }, slack(["all-viasocket", "general"])), [])
})

it("a direct message to me picks my own Slack user, matched to the connected account; no match keeps the card's first", () => {
  const dm = preferFor({ ask: "When a card moves to Done on my Trello board, tell me on Slack." })
  const users = [{ label: "Aarav Mehta", value: "U1" }, { label: "Sam Arora", value: "U2" }]
  assert.deepEqual(dm({ app: "slack", account: "sam@acme.com" }, { key: "user_id" }, users), [users[1]])
  assert.deepEqual(dm({ app: "slack", account: "Sam Arora" }, { key: "userId" }, users), [users[1]])
  assert.equal(dm({ app: "slack", account: "ops@example.com" }, { key: "user" }, users), null)
  assert.deepEqual(dm({ app: "slack", account: "sam@acme.com" }, { key: "channel_id" }, users), [], "still never a channel it does not name")
  assert.equal(preferFor({ ask: "Post the count to the team on Slack." })({ app: "slack", account: "sam@acme.com" }, { key: "user_id" }, users), null, "not to me: left alone")
  assert.deepEqual(needsOf(CASES.find(c => c.id === "C05")!).filter(n => n.app === "slack"), [], "C05 and D01 name no channel now")
  assert.deepEqual(needsOf(CASES.find(c => c.id === "D01")!), [])
})

it("D410: D03 starts from Collections Tracker's Invoices table; the pick is the start's only, and a missing one skips it", async () => {
  const d03 = CASES.find(c => c.id === "D03")!
  assert.match(d03.ask, /Airtable Invoices table/)
  assert.deepEqual(needsOf(d03).map(n => n.what), ["Collections Tracker Airtable base", "Invoices table in Collections Tracker"])
  const pick = preferFor(d03)
  const tables = [{ label: "Clients", value: "tblC" }, { label: "Invoices", value: "tblI" }]
  assert.deepEqual(pick({ app: "airtable", key: "New_Records_Appear" }, { key: "basesList" }, [{ label: "Collections Tracker", value: "appX" }]), [{ label: "Collections Tracker", value: "appX" }])
  assert.deepEqual(pick({ app: "airtable", key: "New_Records_Appear" }, { key: "tablesList" }, tables), [{ label: "Invoices", value: "tblI" }])
  assert.equal(pick({ app: "airtable", key: "Get_Record_By_ID" }, { key: "tablesList" }, tables), null, "a lookup in Clients keeps the card's own choice")
  assert.deepEqual(pick({ app: "airtable", key: "New_Records_Appear" }, { key: "tablesList" }, [{ label: "Clients", value: "tblC" }]), [], "never another table for the start")
  const asked: unknown[] = []
  const account = (withInvoices: boolean, base = "Collections Tracker") => async (_n: unknown, field?: string, chosen?: Record<string, unknown>) => {
    asked.push({ field, chosen })
    if (field === "tablesList") return { options: withInvoices ? tables : tables.slice(0, 1) }
    return { options: [{ label: base, value: "appX" }] }
  }
  assert.deepEqual(await missing(d03, account(true)), [])
  assert.ok(asked.some(a => JSON.stringify(a) === JSON.stringify({ field: "tablesList", chosen: { basesList: "appX" } })), "the table list is read with the base chosen")
  assert.deepEqual(await missing(d03, account(false)), ["no Invoices table in Collections Tracker in the account (1 to pick from, none named like it)"])
  assert.deepEqual(await missing(d03, account(true, "Another base")), ["no Collections Tracker Airtable base in the account (1 to pick from, none named like it)"], "no base: said once, by the base")
})

it("D410: C05 and D05 write into a Bench Notion database, never the person's own; a missing one skips the case before any AI", async () => {
  const id = (x: string) => CASES.find(c => c.id === x)!
  assert.deepEqual(needsOf(id("C05")).map(n => n.what), ["Bench Calls Notion database"])
  assert.deepEqual(needsOf(id("D05")).map(n => n.what), ["Bench journal Notion database"])
  const dbs = [{ label: "People", value: "p" }, { label: "Bench Calls", value: "c" }, { label: "Bench journal", value: "j" }]
  assert.deepEqual(preferFor(id("C05"))({ app: "notion" }, { key: "data_source_id" }, dbs), [{ label: "Bench Calls", value: "c" }])
  assert.deepEqual(preferFor(id("D05"))({ app: "notion" }, { key: "data_source_id" }, dbs), [{ label: "Bench journal", value: "j" }])
  assert.deepEqual(preferFor(id("C05"))({ app: "notion" }, { key: "data_source_id" }, [{ label: "People", value: "p" }]), [], "never the person's own database")
  assert.deepEqual(await missing(id("C05"), async () => ({ options: dbs })), [])
  assert.deepEqual(await missing(id("D05"), async () => ({ options: [{ label: "People", value: "p" }] })), ["no Bench journal Notion database in the account (1 to pick from, none named like it)"])
})

it("A09 (10 Dec): a plan that searches mail from \"Test\" and emails \"Test\" (the bench typed both) is wrong", () => {
  const plan: Plan = {
    starts: [{ type: "schedule", say: "Every Monday at 9:00" }], title: { fixed: "GitHub" }, window: { hours: 168, say: "the last 7 days" },
    steps: [
      { name: "mail", type: "action", say: "Find mail from your chosen domain", app: "gmail", action: "Search_Email_Messages", fields: { "searchFields.domain": { fixed: "Test" } } },
      { name: "send", type: "action", say: "Email your chosen address the count", app: "gmail", action: "Send_Email", fields: { to: { fixed: "Test" }, subject: { fixed: "Weekly email count" }, messageBody: { fixed: "-" } }, asks: true },
    ],
  }
  const problems = grade("A09", plan, ok)
  assert.ok(problems.some(p => /GitHub mail/.test(p)))
  assert.ok(problems.some(p => /on its own/.test(p)))
})

it("E01 (D410 gate run): Captain's curly \"can’t\" is a plain can't", () => {
  const e01 = CASES.find(c => c.id === "E01")!
  const said = "LinkedIn’s comment action only supports pages you manage, so this automation can’t comment on a competitor’s page."
  assert.deepEqual(gradeOf(e01, { answer: said, drafts: [], credits: 20 }), { grade: "right", why: [] })
})
