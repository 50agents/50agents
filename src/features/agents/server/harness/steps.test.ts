// The harness H1 (agents-harness.md): tools go through the step proxy (budget, trace, footer), todo keeps the plan, and every
// run's usage is added up. On a throwaway database with a stand-in for the tools' own features.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "agents-steps-"))
let H: typeof import("./steps"), C: typeof import("./core"), db: typeof import("@/server/db").db, PUBLIC: string
const newRun = () => Number(db.prepare("INSERT INTO agents_run (agent, status, why, started_at) VALUES ('agent-x', 'running', 'now', ?)").run(new Date().toISOString()).lastInsertRowid)

before(async () => {
  const D = await import("@/server/db"); db = D.db
  D.migrate("agents", (await import("../store")).MIGRATIONS)
  H = await import("./steps"); C = await import("./core"); PUBLIC = (await import("@/server/env")).PUBLIC_URL
})

test("tools on our server go through the proxy, others stay as they are, and todo is added", () => {
  const t = H.harnessTools([
    { name: "run_action", description: "", url: `${PUBLIC}/hooks/tasks/a/agent-x/run_action`, method: "POST", headers: {}, fields: {}, requiredParams: [] },
    { name: "outside", description: "", url: "https://example.com/x", method: "POST", headers: {}, fields: {}, requiredParams: [] },
  ] as never)
  assert.equal(t[0].name, "find_action") // an agent with app tools gets find_action first
  assert.equal(t[1].url, `${PUBLIC}/hooks/agents/t/tasks/a/agent-x/run_action`)
  assert.equal(t[2].url, "https://example.com/x")
  assert.equal(t.at(-1)!.name, H.TODO_ON ? "todo" : "outside")
  assert.equal(t.some(x => x.name === "read_page"), false) // deleted
  assert.equal(H.okTarget("tasks/a/agent-x/run_action"), true)
  assert.equal(H.okTarget("agents/t/tasks/a/x"), false) // never through itself
  assert.equal(H.okTarget("../x"), false)
  assert.equal(H.runOfHeader("agent-run-42"), 42)
  assert.equal(H.runOfHeader("build-agent-x"), null)
})

test("a step is passed on, traced, and answered with the footer and the to-do", async () => {
  const run = newRun(), seen: string[] = []
  const pass: import("./steps").Pass = async (p, h, body) => { seen.push(`${p} ${h["x-50agents-run"]} ${body}`); return { status: 200, text: JSON.stringify({ ok: true, rows: 3 }) } }
  H.saveTodo(run, "[x] read the inbox\nreply to Priya")
  const a = await H.step("tasks/a/agent-x/run_action", run, { "x-50agents-run": `agent-run-${run}` }, '{"app":"gmail"}', pass) as { ok: boolean; rows: number; harness: string }
  assert.equal(a.rows, 3)
  assert.match(a.harness, new RegExp(`^Step 2 of ${C.STEP_CAP}${H.ROUND_LIMIT ? `, turn 1 of ${H.ROUND_LIMIT}` : ""}\\. To-do: \\[x\\] read the inbox \\| reply to Priya$`))
  assert.deepEqual(seen, [`tasks/a/agent-x/run_action agent-run-${run} {"app":"gmail"}`])
  const trace = H.traceOf(run)
  assert.deepEqual(trace.map(s => [s.n, s.tool, s.ok]), [[1, "todo", true], [2, "run_action", true]])
  assert.ok(trace[1].size > 0)
})

test("a tool that fails or answers without JSON is traced as failed and still answers in JSON", async () => {
  const run = newRun()
  const bad = await H.step("tasks/a/x/run_action", run, {}, "{}", async () => ({ status: 500, text: "oops" })) as { error: string; harness: string }
  assert.match(bad.error, /500 without JSON/)
  const down = await H.step("tasks/a/x/run_action", run, {}, "{}", async () => { throw new Error("refused") }) as { error: string }
  assert.match(down.error, /could not be reached: refused/)
  assert.deepEqual(H.traceOf(run).map(s => s.ok), [false, false])
})

test("past the step budget nothing is passed on and the AI is told to write its result", async () => {
  const run = newRun()
  let calls = 0
  const pass: import("./steps").Pass = async () => { calls++; return { status: 200, text: "[1,2]" } }
  let last: unknown
  for (let i = 0; i < C.STEP_CAP; i++) last = await H.step("memory/o/x/look_up", run, {}, "{}", pass)
  assert.equal(calls, C.STEP_CAP)
  assert.match((last as { harness: string }).harness, /your steps are used/)
  assert.deepEqual((last as { result: number[] }).result, [1, 2]) // an array answer is kept under result
  const over = await H.step("memory/o/x/look_up", run, {}, "{}", pass) as { ok: boolean; next: string }
  assert.equal(calls, C.STEP_CAP)
  assert.equal(over.ok, false)
  assert.match(over.next, /Write your result now/)
})

test("a call outside a run is passed on with no budget and no trace", async () => {
  const a = await H.step("tasks/a/x/run_action", null, {}, "{}", async () => ({ status: 200, text: '{"ok":true}' }))
  assert.deepEqual(a, { ok: true })
})

test("each run's usage is added up from every AI call on its threads", () => {
  const run = newRun()
  assert.equal(H.runOfThread(`run-agent-x-${run}`), run)
  assert.equal(H.runOfThread(`run-agent-x-${run}-2`), run)
  assert.equal(H.runOfThread("chat-agent-x"), null)
  H.addUsage(run, { input_tokens: 2000, output_tokens: 100, cached_tokens: 0, cost: 0.0003 }, "gpt-6-luna")
  H.addUsage(run, { input_tokens: 1000, output_tokens: 50, cache_read_input_tokens: 800, cost: 0.0001 })
  const u = H.usageOf(run)!
  assert.deepEqual({ ...u, cost: Math.round(u.cost * 1e6) }, { calls: 2, input: 3000, cached: 800, output: 150, cost: 400, model: "gpt-6-luna" })
})

test("the core is the same for every agent and the run's details go in the message", () => {
  assert.doesNotMatch(C.CORE, /\$\{/)
  const two = [C.CORE + C.agentLayer({ name: "A", job: "x", apps: ["gmail"] }, ""), C.CORE + C.agentLayer({ name: "B", job: "y", apps: [] }, "known")]
  assert.ok(two.every(p => p.startsWith(C.CORE)))
  const m = C.runLayer({ now: "Friday 20 November, 10:00", why: "Do your job.", handled: ["m1", "m2"], record: "" })
  assert.match(m, /^It is Friday 20 November, 10:00\. Do your job\./)
  assert.match(m, /skip these ids\): m1, m2/)
})

test("app_actions and action_inputs give way to find_action; an agent without apps gets neither", () => {
  const mk = (name: string) => ({ name, description: "", url: `${PUBLIC}/hooks/tasks/a/agent-x/${name}`, method: "POST", headers: {}, fields: {}, requiredParams: [] })
  const todo = H.TODO_ON ? ["todo"] : []
  assert.deepEqual(H.harnessTools([mk("app_actions"), mk("action_inputs"), mk("run_action")] as never).map(t => t.name), ["find_action", "run_action", ...todo])
  assert.deepEqual(H.harnessTools([{ ...mk("look_up"), url: `${PUBLIC}/hooks/memory/o/agent-x/look_up` }] as never).map(t => t.name), ["look_up", ...todo])
})

test("find_action picks the action from the app's own list and gives its fields in one step", async () => {
  const run = Number(db.prepare("INSERT INTO agents_run (agent, status, why, started_at) VALUES ('agent-f1', 'running', 'now', ?)").run(new Date().toISOString()).lastInsertRowid)
  const actions = [{ key: "Get_Gmail_Message_by_ID", name: "Get Gmail Message by ID", description: "Get one message" },
    { key: "Send_Email", name: "Send Email", description: "Send an email to recipients", asks_first: true },
    { key: "Search_Email_Messages", name: "Search_Email_Messages", description: "Search Gmail by filters or an AI-written query" },
    { key: "Reply_To_Thread", name: "Reply To Thread", description: "Reply to an existing Gmail thread", asks_first: true }]
  const calls: string[] = []
  const pass: import("./steps").Pass = async (p, _h, body) => {
    calls.push(p)
    if (p.endsWith("/app_actions")) return { status: 200, text: JSON.stringify({ app: "gmail", connected: true, tips: ["t1"], actions }) }
    return { status: 200, text: JSON.stringify({ app: "gmail", action: JSON.parse(body).action, inputs: { type: "object", properties: { ai_query: { type: "string" } } }, tips: ["t1", "t2"] }) }
  }
  const a = await H.findAction(run, {}, JSON.stringify({ app: "gmail", what: "search unread email in the inbox" }), pass) as { action: string; inputs: unknown; tips: string[]; others: { key: string }[]; harness: string }
  assert.equal(a.action, "Search_Email_Messages")
  assert.ok(a.inputs)
  assert.deepEqual(a.tips, ["t1", "t2"])
  assert.equal(a.others.length, 3)
  assert.deepEqual(calls, ["tasks/a/agent-f1/app_actions", "tasks/a/agent-f1/action_inputs"])
  assert.match(a.harness, /^Step 1 of/) // two calls to Tasks, one step for the agent
  const r = await H.findAction(run, {}, JSON.stringify({ app: "gmail", what: "reply to the customer" }), pass) as { action: string }
  assert.equal(r.action, "Reply_To_Thread")
  const k = await H.findAction(run, {}, JSON.stringify({ app: "gmail", what: "anything", action: "Send_Email" }), pass) as { action: string; asks_first: boolean }
  assert.deepEqual([k.action, k.asks_first], ["Send_Email", true])
  assert.deepEqual(H.traceOf(run).map(s => s.tool), ["find_action", "find_action", "find_action"])
  const out = await H.findAction(null, {}, "{}", pass) as { ok: boolean }
  assert.equal(out.ok, false)
})

test("the same run_action twice in a run is made once; a different one goes through", async () => {
  const run = newRun()
  let made = 0
  const pass: import("./steps").Pass = async () => { made++; return { status: 200, text: '{"ok":true,"result":"sent"}' } }
  const body = JSON.stringify({ app: "gmail", action: "Send_Email", inputs: '{"to": "a@b.c"}' })
  await H.step("tasks/a/x/run_action", run, {}, body, pass)
  const again = await H.step("tasks/a/x/run_action", run, {}, JSON.stringify({ app: "gmail", action: "Send_Email", inputs: '{"to":"a@b.c"}' }), pass) as { repeated: boolean; next: string }
  assert.equal(made, 1)
  assert.equal(again.repeated, true)
  assert.match(again.next, /same (call|send \(same app and recipient\)) as step 1/)
  await H.step("tasks/a/x/run_action", run, {}, JSON.stringify({ app: "gmail", action: "Send_Email", inputs: '{"to":"d@e.f"}' }), pass)
  assert.equal(made, 2)
  // a failed call may be tried again
  const run2 = newRun()
  let tries = 0
  const flaky: import("./steps").Pass = async () => (++tries === 1 ? { status: 200, text: '{"error":"timeout"}' } : { status: 200, text: '{"ok":true}' })
  await H.step("tasks/a/x/run_action", run2, {}, body, flaky); await H.step("tasks/a/x/run_action", run2, {}, body, flaky)
  assert.equal(tries, 2)
})

test("H4: a failed step keeps why; a good run becomes the recipe, a failed one does not", async () => {
  const run = newRun()
  const ok = async () => ({ status: 200, text: '{"ok":true}' })
  await H.step("tasks/a/agent-x/run_action", run, {}, JSON.stringify({ app: "gmail", action: "Search_Email_Messages", inputs: '{"ai_query":"is:unread"}' }), ok)
  await H.step("tasks/a/agent-x/run_action", run, {}, JSON.stringify({ app: "gmail", action: "Search_Email_Messages", inputs: '{"ai_query":"is:unread"}', page: "2" }), ok)
  await H.step("tasks/a/agent-x/run_action", run, {}, JSON.stringify({ app: "gmail", action: "Send_Email", inputs: '{"to":"me@x.co"}' }), ok)
  assert.deepEqual(H.failedOf(run), [])
  assert.equal(H.keepRecipe("agent-r1", run), true)
  assert.deepEqual(H.recipeOf("agent-r1").map(s => s.action), ["Search_Email_Messages", "Send_Email"]) // page 2 left out
  assert.match(H.recipeWords("agent-r1"), /What worked last time[\s\S]*1\. gmail Search_Email_Messages with inputs \{"ai_query":"is:unread"\}\n2\. gmail Send_Email/)
  const bad = newRun()
  await H.step("tasks/a/agent-x/run_action", bad, {}, JSON.stringify({ app: "gmail", action: "Send_Email", inputs: "{}" }), async () => ({ status: 200, text: '{"error":"Gmail said: invalid to"}' }))
  assert.deepEqual(H.failedOf(bad), [{ tool: "run_action", note: "Gmail said: invalid to" }])
  assert.equal(H.keepRecipe("agent-r1", bad), false)
  assert.equal(H.recipeOf("agent-r1").length, 2) // the good recipe stays
  assert.equal(H.recipeWords("agent-none"), "")
})

test("P174: a failed step the run later made good does not show as 'Didn't work'; a real failure still does", async () => {
  // the 2 Dec evidence (daily job 4, rerun c): run_code failed once ("reading 'map'"), the agent fixed it and the run went on and saved its draft
  const bad = JSON.stringify({ error: "The code failed: Cannot read properties of undefined (reading 'map'). Fix it and try once more." })
  const ok = async () => ({ status: 200, text: '{"ok":true}' })
  const run = newRun()
  await H.step("tasks/a/agent-x/run_code", run, {}, JSON.stringify({ code: "return data.items.map(x => x)" }), async () => ({ status: 200, text: bad }))
  await H.step("tasks/a/agent-x/run_code", run, {}, JSON.stringify({ code: "return (data.items || []).map(x => x)" }), ok)
  await H.step("tasks/a/agent-x/run_action", run, {}, JSON.stringify({ app: "gmail", action: "Create_Email_Draft", inputs: '{"to":"a@b.c"}' }), ok)
  assert.equal(H.failedOf(run).length, 1) // the record keeps it (a run with a failure is never a recipe)
  assert.deepEqual(H.unrecoveredOf(run), []) // but the work item says nothing
  // never made good: it shows, with why
  const lost = newRun()
  await H.step("tasks/a/agent-x/run_code", lost, {}, JSON.stringify({ code: "x" }), async () => ({ status: 200, text: bad }))
  await H.step("tasks/a/agent-x/run_action", lost, {}, JSON.stringify({ app: "gmail", action: "Create_Email_Draft", inputs: "{}" }), ok)
  assert.equal(H.unrecoveredOf(lost).length, 1)
  assert.equal(H.unrecoveredOf(lost)[0].tool, "run_code")
  // a good step BEFORE the failure does not recover it
  const before = newRun()
  await H.step("tasks/a/agent-x/run_code", before, {}, JSON.stringify({ code: "a" }), ok)
  await H.step("tasks/a/agent-x/run_code", before, {}, JSON.stringify({ code: "b" }), async () => ({ status: 200, text: bad }))
  assert.equal(H.unrecoveredOf(before).length, 1)
  // a failed send is not made good by a send to someone else
  const send = newRun(), fail = async () => ({ status: 200, text: '{"error":"Gmail said: invalid to"}' })
  await H.step("tasks/a/agent-x/run_action", send, {}, JSON.stringify({ app: "gmail", action: "Send_Email", inputs: '{"to":"a@b.c"}' }), fail)
  await H.step("tasks/a/agent-x/run_action", send, {}, JSON.stringify({ app: "gmail", action: "Send_Email", inputs: '{"to":"d@e.f"}' }), ok)
  assert.equal(H.unrecoveredOf(send).length, 1)
  // the very same send tried again and worked is recovered; so is a read searched again with other words
  const again = newRun(), flip = [fail, ok]; let i = 0
  const sendBody = JSON.stringify({ app: "gmail", action: "Send_Email", inputs: '{"to":"a@b.c"}' })
  await H.step("tasks/a/agent-x/run_action", again, {}, sendBody, flip[i++]); await H.step("tasks/a/agent-x/run_action", again, {}, sendBody, flip[i++])
  await H.step("tasks/a/agent-x/run_action", again, {}, JSON.stringify({ app: "gmail", action: "Search_Email_Messages", inputs: '{"q":"a"}' }), fail)
  await H.step("tasks/a/agent-x/run_action", again, {}, JSON.stringify({ app: "gmail", action: "Search_Email_Messages", inputs: '{"q":"b"}' }), ok)
  assert.deepEqual(H.unrecoveredOf(again), [])
  // a custom tool is a write: the same call made good clears it, a call with other inputs does not
  const tl = newRun()
  await H.step("tasks/a/agent-x/tool-x", tl, {}, JSON.stringify({ to: "a@b.c" }), fail)
  await H.step("tasks/a/agent-x/tool-x", tl, {}, JSON.stringify({ to: "d@e.f" }), ok)
  assert.equal(H.unrecoveredOf(tl).length, 1)
  await H.step("tasks/a/agent-x/tool-x", tl, {}, JSON.stringify({ to: "a@b.c" }), ok)
  assert.deepEqual(H.unrecoveredOf(tl), [])
})

test("turns: calls together are one turn; before the last turn the footer says to use it for the job (viaSocket's 3 rounds)", () => {
  const run = newRun(), t0 = 1_000_000
  assert.equal(H.roundOf(run, t0), 1)
  assert.equal(H.roundOf(run, t0 + 300), 1) // a call made together with the first
  assert.equal(H.roundOf(run, t0 + 9000), 2)
  assert.doesNotMatch(H.footer(run, 3, 1), /last one/)
  if (H.ROUND_LIMIT) assert.match(H.footer(run, 3, H.ROUND_LIMIT - 1), /next turn is your last one with tools[\s\S]*the send/)
  else assert.doesNotMatch(H.footer(run, 3, 9), /turn|last one/) // no limit: no turn count, no warning
})

test("the last steps of the budget are kept for what the job is for", () => {
  const run = newRun()
  assert.doesNotMatch(H.footer(run, C.STEP_CAP - 4, 1), /left/)
  assert.match(H.footer(run, C.STEP_CAP - 3, 1), /3 left\. Use them for what your job is for/)
  assert.match(H.footer(run, C.STEP_CAP, 1), /your steps are used/)
})

test("a run did real work only when an app action or tool call went through (first-run count)", async () => {
  const step = (run: number, n: number, tool: string, ok: number) =>
    db.prepare("INSERT INTO agents_step (run, n, tool, input, size, ms, ok, at) VALUES (?, ?, ?, '{}', 0, 0, ?, ?)").run(run, n, tool, ok, new Date().toISOString())
  const planned = newRun(); step(planned, 1, "todo", 1); step(planned, 2, "find_action", 1); step(planned, 3, "look_up", 1); step(planned, 4, "run_action", 0)
  assert.equal(H.didRealWork(planned), false) // only planning and lookups worked; the app call failed
  const worked = newRun(); step(worked, 1, "find_action", 1); step(worked, 2, "run_action", 1)
  assert.equal(H.didRealWork(worked), true)
  const S = await import("../store")
  assert.equal(S.isReal({ status: "done" }), true) // a kind that does not say counts, as before
  assert.equal(S.isReal({ status: "done", real: false }), false)
  assert.equal(S.isReal({ status: "waits", real: true }), false)
  const before = S.realRuns()
  S.endRun(planned, { status: "done", recap: "x", real: false }); S.endRun(worked, { status: "done", recap: "y", real: true })
  assert.equal(S.realRuns(), before + 1)
})

test("amendRun writes real when given and keeps it when left out", async () => {
  const S = await import("../store")
  const run = newRun()
  S.endRun(run, { status: "done", recap: "sample", real: false })
  const before = S.realRuns()
  S.amendRun(run, { status: "done", recap: "found something" }) // left out: stays 0
  assert.equal(S.realRuns(), before)
  S.amendRun(run, { status: "done", recap: "real now", real: true })
  assert.equal(S.realRuns(), before + 1)
})

test("stage 5: didChange is true for a write or a custom tool call that went through, never for reads", async () => {
  const step = (run: number, n: number, tool: string, ok: number, input = "{}") =>
    db.prepare("INSERT INTO agents_step (run, n, tool, input, size, ms, ok, at) VALUES (?, ?, ?, ?, 0, 0, ?, ?)").run(run, n, tool, input, ok, new Date().toISOString())
  const reads = newRun(); step(reads, 1, "run_action", 1, '{"app":"gmail","action":"Search_Email_Messages"}'); step(reads, 2, "run_code", 1)
  assert.equal(H.didChange(reads), false)
  const wrote = newRun(); step(wrote, 1, "run_action", 1, '{"app":"gmail","action":"Create_Email_Draft"}')
  assert.equal(H.didChange(wrote), true)
  const failed = newRun(); step(failed, 1, "run_action", 0, '{"app":"gmail","action":"Create_Email_Draft"}')
  assert.equal(H.didChange(failed), false)
  const tool = newRun(); step(tool, 1, "tool-abc123", 1)
  assert.equal(H.didChange(tool), true)
})

test("stage 5 review: the same send to the same person or thread is one send per run, even with new words", async () => {
  const send = (text: string, to = "ravi@x.example") => JSON.stringify({ app: "gmail", action: "Send_Email", inputs: JSON.stringify({ to, subject: "Hi", body: text }) })
  assert.equal(H.sendKey(send("one")), H.sendKey(send("one, reworded")))
  assert.notEqual(H.sendKey(send("one")), H.sendKey(send("one", "priya@x.example")))
  assert.equal(H.sendKey(JSON.stringify({ app: "gmail", action: "Create_Email_Draft", inputs: "{}" })), null, "a draft is not a send")
  const run = newRun(), passed: string[] = []
  const pass: import("./steps").Pass = async (_p, _h, body) => { passed.push(body); return { status: 200, text: JSON.stringify({ ok: true }) } }
  await H.step("tasks/a/agent-x/run_action", run, {}, send("first"), pass)
  const again = await H.step("tasks/a/agent-x/run_action", run, {}, send("first, but nicer"), pass) as { repeated?: boolean }
  assert.equal(again.repeated, true)
  assert.equal(passed.length, 1, "sent once")
})

test("stage 7: a trial run's reads go through; its changes, sends, custom tool calls and follow-ups are held", async () => {
  const S = await import("../store")
  const run = S.startRun("agent-trial1", H.TRIAL_WHY)
  H.setAsks((await import("@/features/tasks/rules")).asksFirst) // Tasks' own strict rule, as on live without Settings
  const passed: string[] = []
  const pass: import("./steps").Pass = async (p) => { passed.push(p); return { status: 200, text: '{"ok":true}' } }
  const read = await H.step("tasks/a/agent-trial1/run_action", run, {}, JSON.stringify({ app: "gmail", action: "Search_Email_Messages", inputs: "{}" }), pass) as { held?: boolean }
  const write = await H.step("tasks/a/agent-trial1/run_action", run, {}, JSON.stringify({ app: "gmail", action: "Send_Email", inputs: '{"to":"a@b.c"}' }), pass) as { held?: boolean; next: string }
  const custom = await H.step("agents/custom/tool-abc", run, {}, "{}", pass) as { held?: boolean }
  assert.equal(read.held, undefined)
  assert.equal(write.held, true)
  assert.match(write.next, /nothing was changed or sent/)
  assert.equal(custom.held, true)
  assert.deepEqual(passed, ["tasks/a/agent-trial1/run_action"], "only the read reached its feature")
  assert.equal(H.didChange(run), false, "a held change is not a change")
})

test("stage 7 review: a trial holds what Tasks counts as a change, a get-or-create too, and everything when Tasks is not loaded", async () => {
  H.setAsks((await import("@/features/tasks/rules")).asksFirst)
  const body = (action: string) => JSON.stringify({ app: "x", action, inputs: "{}" })
  assert.equal(H.heldInTrial("tasks/a/a1/run_action", body("Search_Email_Messages")), false)
  assert.equal(H.heldInTrial("tasks/a/a1/run_action", body("Find_Or_Create_Record")), true)
  assert.equal(H.heldInTrial("tasks/a/a1/run_action", body("Search_And_Update_Row")), true)
  H.setAsks(null)
  assert.equal(H.heldInTrial("tasks/a/a1/run_action", body("Search_Email_Messages")), true, "no rule: hold")
})
