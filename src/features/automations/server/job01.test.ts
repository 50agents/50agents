// Job 1 (P43, D233): the daily error digest works for real. One test per point of specs/job-01-error-digest.md (1 to 6;
// 7 is the live-check journey in ../smoke.ts). Gmail is a stand-in with the real shapes read on 17 Nov 2026: a search
// answers {"emails":[...],"totalResults":n}, and nothing found is a bare {"nextPageToken":""}.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { describe, it } from "node:test"
import assert from "node:assert/strict"
import type { Known, Plan } from "./plan"
import type { Config } from "./run"
// A throwaway database before anything that opens one loads: static imports run first, so the app's modules are loaded
// below, after DATA_DIR and WORKSPACE_ID are set (job 1: a test that opened the worktree's own data/ re-pointed a running
// local server to another viaSocket user).
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "job01-"))
process.env.WORKSPACE_ID ??= "ws-test-job01"
const { check, compile, pathsOf, skipOwnReports, windowAt } = await import("./plan")
const { missingPaths, resolve, tryReads, triedWords } = await import("./trial")
const { changesOfSteps, chatContext, stepsChanged, trialPlan, trialText } = await import("./chat")
const { emptiesOf, foundSomething, resultOf, stepsRecord } = await import("./run")

const NOW = Date.UTC(2026, 10, 17, 8, 0, 0)
const emails = [
  { id: "m1", subject: "Your flow 'Sync leads' failed", from: "alerts@acme.com", body: { plain: "Step 2 failed: 401", html: "<p>x</p>" }, originalSentDate: "2026-11-17T02:00:00Z" },
  { id: "m2", subject: "Your flow 'Sync leads' failed", from: "alerts@acme.com", body: { plain: "Step 2 failed: 401", html: "<p>x</p>" }, originalSentDate: "2026-11-17T05:00:00Z" },
  { id: "m3", subject: "Error in 'Invoices to Sheet'", from: "alerts@acme.com", body: { plain: "Timeout", html: "<p>x</p>" }, originalSentDate: "2026-11-16T22:00:00Z" },
]
const ME = "me@example.com"
const digest: Plan = {
  starts: [{ type: "schedule", say: "Every day at 8:00" }],
  title: { fixed: "Error digest" },
  window: { hours: 24, say: "the last 24 hours" },
  steps: [
    { name: "search", type: "action", say: "Find error emails", app: "gmail", action: "Search_Email_Messages", fields: {
      search_mode: { fixed: "ai" }, ai_query: { text: "after:{window.after_unix} (subject:(error OR failed OR failure) OR from:viasocket.com)" }, "pagination.maxResults": { fixed: "25" } } },
    { name: "group", type: "ai", say: "Group repeated alerts into a short report", ask: "Group the alerts and write a short report.", from: ["search.emails"], out: [{ key: "report", say: "the report" }] },
    { name: "send", type: "action", say: "Email you the report", app: "gmail", action: "Send_Email", fields: { to: { fixed: ME }, subject: { fixed: "Error digest" }, messageBody: { from: "group.report" } } },
  ],
}
const known: Known = {
  actions: { gmail: {
    Search_Email_Messages: { fields: ["search_mode", "ai_query", "query", "pagination.maxResults"], required: ["search_mode"] },
    Send_Email: { fields: ["to", "subject", "messageBody"], required: ["to", "subject", "messageBody"] },
  } },
  events: {},
}
const ids = { action: () => ({ actionId: "row", authId: "auth" }), aiActionId: "row-ai" }

/** Runs compiled steps as viaSocket's VM does, at a fixed time. */
async function run(p: Plan, actions: Record<string, (x: { inputData: Record<string, unknown> }) => unknown>) {
  const res: Record<string, unknown> = {}, AsyncFunction = Object.getPrototypeOf(async () => {}).constructor
  const real = Date.now
  Date.now = () => NOW
  try {
    for (const s of compile(p, ids)) {
      const names = s.service_action_functions.map(f => f.name)
      try { res[s.stepname] = await new AsyncFunction("context", ...names, s.code)({ req: { body: {} }, res }, ...names.map(n => actions[n])) } catch { res[s.stepname] = { error: {} } }
    }
  } finally { Date.now = real }
  return res
}
const cfg = (p: Plan): Config => ({ plan: p, steps: [], when: "Every day at 8:00", asksFirst: [], sample: "" })
const flowRun = (results: Record<string, unknown>) => ({ flowHitId: "h1", createdAt: new Date(NOW).toISOString(), input: {}, results, steps: [], console: {} }) as never
const A = { id: "agent-x", name: "Error digest", job: "digest", face: "keeper", apps: ["gmail"], createdAt: "", wake: { type: "schedule" }, config: {} }

describe("1. read steps are tried on real data before they go live", () => {
  it("runs each read once with the inputs a run gives it, and stops before anything that changes something", async () => {
    const calls: { action: string; inputs: Record<string, unknown> }[] = []
    const tried = await tryReads(digest, { now: NOW, run: async (_app, action, inputs) => { calls.push({ action, inputs }); return { emails, totalResults: 3 } } })
    assert.deepEqual(calls.map(c => c.action), ["Search_Email_Messages"])
    assert.equal(calls[0].inputs.ai_query, `after:${windowAt(24, NOW).after_unix} (subject:(error OR failed OR failure) OR from:viasocket.com)`)
    assert.deepEqual(calls[0].inputs.pagination, { maxResults: "25" })
    assert.equal(tried[0].count, 3)
    assert.equal(triedWords(tried[0], digest.window), "Tried now: found 3 items in the last 24 hours")
  })
  it("says plainly when the real answer is empty or an error", async () => {
    const [e] = await tryReads(digest, { now: NOW, run: async () => ({ nextPageToken: "" }) })
    assert.equal(e.empty, true)
    assert.equal(triedWords(e, digest.window), "Tried now: found nothing in the last 24 hours")
    // other windows read as words, never "in since …" (bench, 9 Dec)
    assert.equal(triedWords(e, { say: "since the last run" }), "Tried now: found nothing since the last run")
    assert.equal(triedWords(e, { say: "today" }), "Tried now: found nothing today")
    assert.equal(triedWords({ ...e, empty: false, count: 3 }, { say: "meetings starting 30 to 45 minutes from now" }), "Tried now: found 3 items (meetings starting 30 to 45 minutes from now)")
    const [f] = await tryReads(digest, { now: NOW, run: async () => { throw Object.assign(new Error("x"), { body: { errorMsg: { message: "Invalid query" } } }) } })
    assert.match(triedWords(f), /did not work \(Invalid query\)/)
  })
  it("catches a later step reading a path the real answer does not have", async () => {
    const wrong: Plan = { ...digest, steps: digest.steps.map(s => (s.type === "ai" ? { ...s, from: ["search.messages"] } : s)) }
    const tried = await tryReads(wrong, { now: NOW, run: async () => ({ emails, totalResults: 3 }) })
    assert.deepEqual(missingPaths(wrong, tried), ["search.messages"])
    assert.deepEqual(missingPaths(digest, tried), [])
  })
})

describe("2. real time windows", () => {
  it("the window is a value filled when each run starts, not words frozen into the query", async () => {
    assert.deepEqual(check(digest, known), [])
    let asked: Record<string, unknown> = {}
    const r = await run(digest, { do_search: ({ inputData }) => { asked = inputData; return { emails, totalResults: 3 } }, do_group: () => ({ content: JSON.stringify({ report: "2 kinds of failure", unsure: false }) }), do_send: () => ({ id: "s1" }) })
    const w = windowAt(24, NOW)
    assert.equal((r.came_in as { window: { after_unix: string } }).window.after_unix, w.after_unix)
    assert.equal(asked.ai_query, `after:${w.after_unix} (subject:(error OR failed OR failure) OR from:viasocket.com)`)
    assert.equal(w.after_iso, "2026-11-16T08:00:00.000Z")
  })
  it("refuses a window path in a plan without a window, and a window with no words", () => {
    assert.match(check({ ...digest, window: undefined }, known).join("\n"), /reads the window, but the plan has no window/)
    assert.match(check({ ...digest, window: { hours: 24, say: "" } }, known).join("\n"), /window: hours must be/)
  })
  it("the AI step reads the emails as data, not \"[object Object]\" (P43)", async () => {
    let query = ""
    await run(digest, { do_search: () => ({ emails, totalResults: 3 }), do_group: ({ inputData }) => { query = String(inputData.query); return { content: JSON.stringify({ report: "r", unsure: false }) } }, do_send: () => ({}) })
    assert.doesNotMatch(query, /object Object/)
    assert.match(query, /Sync leads/)
    assert.doesNotMatch(query, /<p>/)
  })
})

describe("3. a run that finds nothing where it should is not Done", () => {
  it("an empty search is reported, and the hand-off says the step found nothing", async () => {
    const r = await run(digest, { do_search: () => ({ nextPageToken: "" }), do_group: () => ({ content: JSON.stringify({ report: "", unsure: true, why: "no emails in the input" }) }), do_send: () => ({}) })
    assert.deepEqual((r.report as { empty: string[] }).empty, ["search"])
    assert.match(String((r.report as { handoff: string }).handoff), /^step search found nothing; no emails in the input/)
    const out = resultOf(A, cfg(digest), flowRun(r))!
    assert.equal(out.handoff !== null, true)
    assert.match(out.item!.summary, /"Find error emails" found nothing in the last 24 hours \(asked: .*after:/)
    assert.match(out.item!.summary, /Checking it as an AI agent/)
    assert.equal(emptiesOf(cfg(digest), flowRun(r)).length, 1)
  })
  it("the AI agent's own search decides: it found mail (the step is broken) or none (nothing was there)", () => {
    assert.equal(foundSomething({ action: "Search_Email_Messages", status: "done", result: JSON.stringify({ emails: [{ id: "m1", subject: "x" }] }).slice(0, 400) }), true)
    assert.equal(foundSomething({ action: "Search_Email_Messages", status: "done", result: "{\"nextPageToken\":\"\"}" }), false)
    assert.equal(foundSomething({ action: "Search_Email_Messages", status: "done", result: "No emails found" }), false)
    assert.equal(foundSomething({ action: "Send_Email", status: "done", result: "{\"id\":\"s1\"}" }), false)
  })
  it("a run that found mail says what it found", async () => {
    const r = await run(digest, { do_search: () => ({ emails, totalResults: 3 }), do_group: () => ({ content: JSON.stringify({ report: "Sync leads failed twice (401); Invoices to Sheet timed out once.", unsure: false }) }), do_send: () => ({ id: "s1" }) })
    const out = resultOf(A, cfg(digest), flowRun(r))!
    assert.equal(out.status, "done")
    assert.equal(out.handoff, null)
    assert.match(out.item!.summary, /Sync leads failed twice/)
    assert.match(out.item!.body, /Found 3 in the last 24 hours/)
  })
})

describe("4. run records keep what each step got and gave", () => {
  it("the window, what each step asked, how many it found and what came back, cut", async () => {
    const r = await run(digest, { do_search: () => ({ emails, totalResults: 3 }), do_group: () => ({ content: JSON.stringify({ report: "Sync leads failed twice", unsure: false }) }), do_send: () => ({ id: "s1" }) })
    const rec = stepsRecord(cfg(digest), flowRun(r))
    assert.match(rec, /^Window: the last 24 hours, from 2026-11-16T08:00:00.000Z to the run at 2026-11-17T08:00:00.000Z/)
    assert.match(rec, new RegExp(`search \\(Find error emails, gmail Search_Email_Messages\\): asked .*after:${windowAt(24, NOW).after_unix}.* found 3, got .*Sync leads`))
    assert.match(rec, /group .*: read search.emails got .*Sync leads failed twice/)
    assert.doesNotMatch(rec, /<p>/)
    assert.ok(stepsRecord(cfg(digest), flowRun({ ...r, search: { emails: Array(500).fill(emails[0]) } }), 2400).length < 18_001)
  })
})

describe("5. the chat sees the run data and can run a trial", () => {
  it("its prompt has the steps, the window and what each step got and gave", async () => {
    const r = await run(digest, { do_search: () => ({ emails, totalResults: 3 }), do_group: () => ({ content: JSON.stringify({ report: "r", unsure: false }) }), do_send: () => ({}) })
    const ctx = chatContext(cfg(digest), [{ id: 7, startedAt: new Date(NOW).toISOString(), status: "done", why: "schedule", output: stepsRecord(cfg(digest), flowRun(r)) }])
    assert.match(ctx, /Window: the last 24 hours \(24 hours before each run starts/)
    assert.match(ctx, /search: Find error emails \(gmail Search_Email_Messages, a read\): .*ai_query=/)
    assert.match(ctx, /Run 7, .*\n\[RUN-[0-9a-f]{12}\]\nWindow: the last 24 hours, from 2026-11-16T08:00/, "the record, fenced")
  })
  it("a trial runs the read step once with the window or fields asked for, saves nothing and shows what it found", async () => {
    const t = trialPlan(digest, { step: "search", hours: 48, fields: [{ key: "ai_query", value: "after:{window.after_unix}" }] })
    assert.ok(typeof t !== "string")
    assert.equal(t.plan.window?.hours, 48)
    assert.equal(digest.window?.hours, 24) // the saved plan is untouched
    let asked: Record<string, unknown> = {}
    const text = await trialText(t.plan, t.step, { now: NOW, run: async (_a, _k, inputs) => { asked = inputs; return { emails, totalResults: 3 } } })
    assert.equal(asked.ai_query, `after:${windowAt(48, NOW).after_unix}`)
    assert.match(text, /^Trial \(nothing saved, nothing sent\): Find error emails in the last 48 hours/)
    assert.match(text, /Found 3/)
    assert.match(text, /- Your flow 'Sync leads' failed · alerts@acme.com · 2026-11-17T02:00:00Z/)
    assert.match(trialPlan(digest, { step: "send" }) as string, /Only a read step can be tried: search/)
  })
  it("a trial window on a Gmail search with no after: gets one", () => {
    const plain: Plan = { ...digest, window: undefined, steps: digest.steps.map(s => (s.name === "search" && s.type === "action" ? { ...s, fields: { ...s.fields, ai_query: { fixed: "subject:error" } } } : s)) }
    const t = trialPlan(plain, { step: "search", hours: 24, fields: null })
    assert.ok(typeof t !== "string")
    const q = (t.plan.steps[0] as { fields: Record<string, { text?: string }> }).fields.ai_query
    assert.equal(q.text, "subject:error after:{window.after_unix}")
    assert.equal(resolve({ q: q as never }, { window: windowAt(24, NOW), steps: {} }).q, `subject:error after:${windowAt(24, NOW).after_unix}`)
  })
})

describe("6. a chat edit reaches the steps and says so", () => {
  it("the version's words say what changed in the steps and what the new search found when tried", () => {
    const before = cfg({ ...digest, window: undefined, steps: digest.steps.map(s => (s.name === "search" && s.type === "action" ? { ...s, fields: { ...s.fields, ai_query: { fixed: "automation errors" } } } : s)) })
    const after: Config = { ...cfg(digest), tried: [{ step: "search", say: "Find error emails", inputs: {}, ok: true, empty: false, count: 3, at: "" }] }
    const said = stepsChanged(before, after)
    assert.match(said, /window the last 24 hours \(was none\)/)
    assert.match(said, /Find error emails: search words the new time window/)
    assert.doesNotMatch(said, /^Steps: |\{window\./)
    assert.match(said, /Find error emails tried: found 3/)
    assert.equal(stepsChanged(after, after), "")
  })
  it("another action reads as its words, with no field list (rerun, 22 Nov)", () => {
    const dm = { name: "greeting", type: "action", say: "Send you a good morning Slack DM", app: "slack", action: "Send_Direct_Message", fields: { userId: { fixed: "U0CJSABDQR4" }, content: { fixed: "Good morning!" } } }
    const post = { name: "greeting", type: "action", say: "Post good morning in #social", app: "slack", action: "Send_Message", fields: { messageto: { fixed: "channel" }, channel: { fixed: "social" }, markdown_content: { fixed: "Good morning!" } } }
    const c = (st: unknown) => cfg({ ...digest, window: undefined, steps: [st] } as never)
    assert.equal(stepsChanged(c(dm), c(post)), "Post good morning in #social (was: Send you a good morning Slack DM)")
  })
  it("a change as data, step by step, old and new (frame 11)", () => {
    const dm = { name: "greeting", type: "action", say: "Send you a good morning Slack DM", app: "slack", action: "Send_Direct_Message", fields: { userId: { fixed: "U0CJSABDQR4" }, content: { fixed: "Good morning!" } } }
    const post = { name: "greeting", type: "action", say: "Post good morning in #social", app: "slack", action: "Send_Message", fields: { channel: { fixed: "social" } } }
    const c = (steps: unknown[], w?: unknown) => cfg({ ...digest, window: w, steps } as never)
    assert.deepEqual(changesOfSteps(c([dm]), c([post])), [{ key: "greeting", say: "Post good morning in #social", kind: "changed", was: "Send you a good morning Slack DM", details: [] }])
    const louder = { ...dm, fields: { ...dm.fields, content: { fixed: "Good morning, team!" } } }
    assert.deepEqual(changesOfSteps(c([dm]), c([louder]))[0].details, [{ label: "content", was: "Good morning!", now: "Good morning, team!" }])
    const two = changesOfSteps(c([dm]), c([post, { ...dm, name: "extra", say: "Also DM you" }]))
    assert.deepEqual(two.map(x => x.kind), ["changed", "added"])
    const other = { ...dm, name: "other", say: "Also DM you" }
    assert.deepEqual(changesOfSteps(c([dm, other]), c([dm])).map(x => [x.key, x.kind]), [["other", "removed"]])
    assert.deepEqual(changesOfSteps(c([dm]), c([dm])), [])
  })
})

it("pathsOf sees Gmail's real answer shape (emails.0.subject)", () => {
  assert.ok(pathsOf({ emails, totalResults: 3 })["emails.0.subject"])
})

it("a digest never reads its own earlier reports (seen on the real run, 17 Nov)", () => {
  const p: Plan = JSON.parse(JSON.stringify(digest))
  assert.equal(skipOwnReports(p), true)
  const q = (p.steps[0] as { fields: Record<string, { text: string }> }).fields.ai_query.text
  assert.match(q, / -subject:"Error digest"$/)
  assert.equal(skipOwnReports(p), false) // once only
  const noSend: Plan = { ...digest, steps: digest.steps.filter(s => s.name !== "send") }
  assert.equal(skipOwnReports(JSON.parse(JSON.stringify(noSend))), false)
})


it("a call that ends at our time limit is a run still going in viaSocket, not one that did not start (live check, 17 Nov)", async () => {
  const { timedOut } = await import("./run")
  const err = await Promise.reject(new DOMException("The operation was aborted due to timeout", "TimeoutError")).catch(e => e) // what fetch(an unroutable address, { signal: AbortSignal.timeout(1) }) rejected with; no real call in tests
  assert.ok(timedOut(err))
  assert.ok(timedOut(new Error("The operation was aborted due to timeout")))
  assert.ok(!timedOut(new Error("viaSocket did not start it (500)")))
})

it("an AI step's input fits by whole items, never cut inside one (live check, 17 Nov)", async () => {
  const { FIT } = await import("./plan")
  const fit = eval(FIT) as (v: unknown, max: number) => string
  const mail = { totalResults: 200, emails: Array.from({ length: 300 }, (_, i) => ({ subject: `Alert ${i}`, body: { plain: "x".repeat(2000), html: "<p>no</p>" } })) }
  const out = fit(mail, 14000)
  assert.ok(out.length <= 14000)
  const back = JSON.parse(out)
  assert.ok(back.emails.length >= 10 && back.emails.every((m: { subject: string }) => m.subject.startsWith("Alert")))
  assert.match(back.left_out ?? "", /more items not shown/)
  assert.equal(back.emails[0].body.html, undefined)
  assert.equal(fit("plain words", 5), "plain")
  // an email with its text only in HTML (21 Nov: 4 of 10 in new space) reaches the AI step as words, never empty
  const html = JSON.parse(fit({ emails: [{ subject: "Invoice", body: { plain: "View this email in a browser", html: "<html><head><style>p{color:red}</style></head><body><p>Invoice&nbsp;#42 for &amp;Co</p><div>Total: ₹1,450</div><script>x()</script></body></html>" } }] }, 14000))
  assert.equal(html.emails[0].body.plain, "Invoice #42 for &Co\nTotal: ₹1,450")
  assert.equal(html.emails[0].body.html, undefined)
  // a real plain part is kept as it is
  assert.equal(JSON.parse(fit({ emails: [{ body: { plain: "Hello there, the full text of the email.", html: "<p>Hello there</p>" } }] }, 14000)).emails[0].body.plain, "Hello there, the full text of the email.")
  assert.equal(JSON.parse(fit({ emails: [{ subject: "a" }] }, 14000)).emails.length, 1)
})

it("the build-time try asks for a few items, counts the app's total, and gives up on a slow app (P45)", async () => {
  const { fewer, countOf, triedWords } = await import("./trial")
  const inputs: Record<string, unknown> = { ai_query: "x", pagination: { maxResults: "200", pageToken: "" } }
  fewer(inputs, 5)
  assert.deepEqual(inputs, { ai_query: "x", pagination: { maxResults: 5, pageToken: "" } })
  const few = { maxResults: 3 }; fewer(few, 5); assert.equal(few.maxResults, 3)
  assert.equal(countOf({ emails: [1, 2, 3, 4, 5], totalResults: 180 }, { total: true }), 180)
  assert.equal(countOf({ emails: [1, 2, 3, 4, 5], totalResults: 180 }), 5)
  const plan: Plan = { starts: [{ type: "call", say: "when asked" }], title: { fixed: "t" }, steps: [{ name: "search", type: "action", say: "Find mail", app: "gmail", action: "Search_Email_Messages", fields: { ai_query: { fixed: "x" } } }] }
  const [slow] = await tryReads(plan, { run: () => new Promise(r => setTimeout(() => r({ emails: [1] }), 500)), few: 5, waitMs: 20 })
  assert.ok(slow.slow && slow.ok && !slow.empty)
  assert.match(triedWords(slow), /Not tried yet/)
  const [five] = await tryReads(plan, { run: async () => ({ emails: [1, 2, 3, 4, 5], totalResults: 5 }), few: 5 })
  assert.equal(triedWords(five), "Tried now: found 5 or more items")
})

it("a read step asks for 25 items at most, so it ends inside viaSocket's 58 s step limit (P45)", async () => {
  const { capSize, MAX_READ } = await import("./plan")
  const s = { name: "search", type: "action" as const, say: "Find mail", app: "gmail", action: "Search_Email_Messages", fields: { "pagination.maxResults": { fixed: "500" }, ai_query: { fixed: "x" } } }
  capSize(s)
  assert.deepEqual(s.fields["pagination.maxResults"], { fixed: String(MAX_READ) })
  const small = { ...s, fields: { "pagination.maxResults": { fixed: "10" } } }; capSize(small)
  assert.deepEqual(small.fields["pagination.maxResults"], { fixed: "10" })
})
