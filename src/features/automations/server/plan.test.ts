import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { check, compile, pathsOf, type Known, type Plan } from "./plan"

const event = { subject: "March invoice", From: { name: "Priya", email: "priya@acme.com" }, bodyPlain: "Please resend the March invoice." }
const known: Known = {
  actions: { gmail: { Send_Email: { fields: ["to", "subject", "messageBody", "cc"], required: ["to", "subject", "messageBody"] } } },
  events: { "gmail:New_Email_Arrives": pathsOf(event) },
}
const plan: Plan = {
  starts: [{ type: "event", app: "gmail", event: "New_Email_Arrives", inputs: { thread: "first_email_only" }, say: "A new email arrives" }],
  title: { text: "{event.From.name}: {event.subject}" },
  steps: [
    { name: "client", type: "filter", say: "From a client", cond: { path: "event.From.email", op: "ends_with", values: ["@acme.com", "@globex.com"] } },
    { name: "gist", type: "ai", say: "Write one line on what they want", ask: "In one line, what does the sender want?", from: ["event.From.name", "event.subject", "event.bodyPlain"], out: [{ key: "line", say: "one line" }] },
    { name: "ping", type: "action", say: "Email you the line", app: "gmail", action: "Send_Email", fields: { to: { fixed: "me@example.com" }, subject: { text: "Client mail: {event.From.name}" }, messageBody: { from: "gist.line" } } },
  ],
}
const ids = { action: () => ({ actionId: "row-send", authId: "auth-1" }), aiActionId: "row-ai" }

/** Runs the compiled steps the way viaSocket's VM does: each step's return lands in context.res, a throw becomes { error: {} }. */
async function run(p: Plan, body: unknown, actions: Record<string, (x: { inputData: Record<string, unknown> }) => unknown>) {
  const res: Record<string, unknown> = {}
  const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor
  for (const s of compile(p, ids)) {
    const names = s.service_action_functions.map(f => f.name)
    const fn = new AsyncFunction("context", ...names, s.code)
    try { res[s.stepname] = await fn({ req: { body }, res }, ...names.map(n => actions[n])) } catch { res[s.stepname] = { error: {} } }
  }
  return res
}

describe("an automation's plan", () => {
  it("checks a good plan clean", () => assert.deepEqual(check(plan, known), []))

  it("refuses a plan that acts nowhere", () => {
    const errs = check({ ...plan, steps: plan.steps.filter(s => s.type !== "action") }, known).join("\n")
    assert.match(errs, /no step acts in an app/)
  })

  it("refuses paths, fields and actions that are not real", () => {
    const bad: Plan = { ...plan, steps: [
      { name: "ping", type: "action", say: "x", app: "gmail", action: "Send_Email", fields: { to: { from: "event.Sender.mail" }, body: { fixed: "x" } } },
      { name: "ping", type: "action", say: "y", app: "gmail", action: "Nope", fields: {} },
    ] }
    const errs = check(bad, known).join("\n")
    assert.match(errs, /event.Sender.mail" is not in a real event/)
    assert.match(errs, /field subject is required/)
    assert.match(errs, /has no field body/)
    assert.match(errs, /has no action Nope/)
    assert.match(errs, /name must be unique/)
  })

  it("compiles to code that runs: a client email gets its line sent", async () => {
    const sent: Record<string, unknown>[] = []
    const r = await run(plan, event, {
      do_gist: () => ({ content: JSON.stringify({ line: "Priya wants the March invoice resent", unsure: false }) }),
      do_ping: ({ inputData }) => { sent.push(inputData); return { id: "m1" } },
    })
    assert.deepEqual(r.came_in, { title: "Priya: March invoice" })
    assert.deepEqual(sent, [{ to: "me@example.com", subject: "Client mail: Priya", messageBody: "Priya wants the March invoice resent" }])
    assert.deepEqual(r.report, { filtered: false, empty: [], failed: [], handoff: null })
  })

  it("stops quietly for a sender who is not a client", async () => {
    const r = await run(plan, { ...event, From: { name: "News", email: "news@letters.com" } }, { do_gist: () => { throw new Error("must not run") }, do_ping: () => { throw new Error("must not run") } })
    assert.deepEqual(r.report, { filtered: true })
  })

  it("hands the case to the agent when the AI is unsure, and sends nothing", async () => {
    let sent = 0
    const r = await run(plan, event, { do_gist: () => ({ content: JSON.stringify({ line: "", unsure: true, why: "no request in it" }) }), do_ping: () => { sent++ } })
    assert.equal(sent, 0)
    assert.deepEqual(r.report, { filtered: false, empty: [], failed: [], handoff: "no request in it" })
  })

  it("an action that reaches other people asks instead of doing it", async () => {
    const asks: Plan = { ...plan, steps: plan.steps.map(s => (s.type === "action" ? { ...s, asks: true } : s)) }
    const r = await run(asks, event, { do_gist: () => ({ content: JSON.stringify({ line: "hi", unsure: false }) }) })
    assert.deepEqual(r.ping, { ask: { app: "gmail", action: "Send_Email", inputs: { to: "me@example.com", subject: "Client mail: Priya", messageBody: "hi" } } })
  })

  it("chains the steps: each names only the step before it as context.res.<name>, so viaSocket runs them in order", () => {
    const steps = compile(plan, ids)
    for (const [i, s] of steps.entries()) {
      const dotted = [...s.code.matchAll(/context\?\.res\?\.([a-z_][a-z0-9_]*)/g)].map(m => m[1])
      assert.deepEqual(dotted, i ? [steps[i - 1].stepname] : [], `${s.stepname} names ${dotted.join(", ")}`)
    }
  })

  it("names a failed step in the report, and never hands a failure to the AI agent", async () => {
    const r = await run(plan, event, { do_gist: () => ({ content: JSON.stringify({ line: "x", unsure: false }) }), do_ping: () => { throw new Error("Invalid To header") } })
    assert.deepEqual(r.report, { filtered: false, empty: [], failed: ["ping"], handoff: null })
  })
})

it("a field kept as empty is a path a step may read: pathsOf counts a null value", () => {
  const p = pathsOf({ Expense_ID: "EXP-1", Receipt_link: null })
  assert.ok(p.Receipt_link)
  assert.ok(p.Expense_ID)
})
