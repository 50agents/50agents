// Starting another automation (a run step: build it ourselves) and a window since the last run of a schedule,
// worked out from the schedule. Checked with `check`, compiled, run the way viaSocket's VM runs a flow, and test-run.
import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { check, compile, schedOf, windowAt, type Ids, type Known, type Plan } from "./plan"
import { testRun } from "./testrun"

const known: Known = {
  actions: { gmail: { Send_Email: { fields: ["to", "subject", "messageBody"], required: ["to", "subject", "messageBody"] } } },
  events: { "shopify:New_Order": { order_id: true, total: true, "customer.email": true } },
  automations: [
    { id: "agt-invoice", name: "Invoice maker", takes: ["amount", "email"], runs: [] },
    { id: "agt-loop", name: "Loops back", takes: [], runs: ["agt-self"] },
    { id: "agt-via", name: "Starts the loop", takes: [], runs: ["agt-loop"] },
  ],
  self: "agt-self",
  allowRun: true,
}
const ids: Ids = { action: () => ({ actionId: "a", authId: "b" }), aiActionId: "ai", tz: "Asia/Kolkata", flow: id => (id === "agt-invoice" ? "scriINV" : null) }
const order = (step: object): Plan => ({ starts: [{ type: "event", app: "shopify", event: "New_Order", inputs: {}, say: "A new order" }], title: { fixed: "Order" }, steps: [step as Plan["steps"][number]] })
const invoice = { name: "invoice", type: "run", say: "Start the invoice maker", automation: "agt-invoice", values: { amount: { from: "event.total" }, email: { from: "event.customer.email" } } }

async function vmRun(p: Plan, body: unknown, fetch: unknown) {
  const res: Record<string, unknown> = {}
  const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor
  for (const s of compile(p, ids)) {
    const fn = new AsyncFunction("context", "fetch", s.code)
    try { res[s.stepname] = await fn({ req: { body }, res }, fetch) } catch (e) { res[s.stepname] = { error: String((e as Error).message) } }
  }
  return res as Record<string, Record<string, unknown>>
}

describe("starting another automation", () => {
  it("is checked: a real automation, only what it takes, an automation step that acts", () => {
    assert.deepEqual(check(order(invoice), known), [])
    assert.ok(check(order({ ...invoice, automation: "agt-nope" }), known).some(e => /automation must be the id/.test(e) && e.includes("Invoice maker")))
    assert.ok(check(order({ ...invoice, values: { colour: { fixed: "red" } } }), known).some(e => /takes amount, email, not colour/.test(e)))
  })
  it("never starts itself or one that starts it, directly or through another", () => {
    assert.ok(check(order({ ...invoice, automation: "agt-loop", values: {} }), known).some(e => /without end/.test(e)))
    assert.ok(check(order({ ...invoice, automation: "agt-via", values: {} }), known).some(e => /without end/.test(e)))
  })
  it("calls the other flow's address with the values, and says what it answered", async () => {
    let got: { url: string; body: unknown } | null = null
    const r = await vmRun(order(invoice), { order_id: "7", total: "₹1,450", customer: { email: "raj@shop.in" } }, async (url: string, o: { body: string }) => {
      got = { url, body: JSON.parse(o.body) }
      return { ok: true, status: 200, text: async () => JSON.stringify({ made: "INV-7" }) }
    })
    assert.deepEqual(got, { url: "https://flow.sokt.io/func/scriINV", body: { amount: "₹1,450", email: "raj@shop.in", __hops: 1 } })
    assert.deepEqual(r.invoice, { started: true, answer: { made: "INV-7" } })
  })
  it("a refusal fails the step; a run past 20 s counts as started", async () => {
    const no = await vmRun(order(invoice), {}, async () => ({ ok: false, status: 404, text: async () => "flow not found" }))
    assert.match(String(no.invoice.error), /did not start \(404\): flow not found/)
    const slow = await vmRun(order(invoice), {}, async () => { throw Object.assign(new Error("aborted"), { name: "TimeoutError" }) })
    assert.deepEqual(slow.invoice, { started: true, answer: "still running" })
  })
  it("a loop that got past the check stops at run time, 2 deep", async () => {
    let calls = 0
    const r = await vmRun(order(invoice), { __hops: 1 }, async (_u: string, o: { body: string }) => { calls++; assert.equal(JSON.parse(o.body).__hops, 2); return { ok: true, status: 200, text: async () => "{}" } })
    assert.equal(calls, 1); assert.equal(r.invoice.started, true)
    const stop = await vmRun(order(invoice), { __hops: 2 }, async () => { calls++; return { ok: true, status: 200, text: async () => "{}" } })
    assert.equal(calls, 1, "never called at 2 deep")
    assert.match(String(stop.invoice.error), /2 deep: stopped/)
  })
  it("a negative, text, fractional or huge __hops never switches the stop off (review, 21 Nov)", async () => {
    for (const [given, sent] of [[-1, 1], [-1000000, 1], ["abc", 1], [1.7, 2], [null, 1]] as const) {
      let got: unknown = null
      await vmRun(order(invoice), { __hops: given }, async (_u: string, o: { body: string }) => { got = JSON.parse(o.body).__hops; return { ok: true, status: 200, text: async () => "{}" } })
      assert.equal(got, sent, `__hops ${given}`)
    }
    for (const huge of [1e12, JSON.parse('{"h": 1e400}').h, "9999"]) {
      let called = false
      const r = await vmRun(order(invoice), { __hops: huge }, async () => { called = true; return { ok: true, status: 200, text: async () => "{}" } })
      assert.equal(called, false, `__hops ${huge}`)
      assert.match(String(r.invoice.error), /deep: stopped/)
    }
  })
  it("started by another automation, a step done for each starts at most 5", async () => {
    let n = 0
    const p = order({ ...invoice, each: { over: "event.lines" }, values: { amount: { from: "item.price" } } })
    const lines = Array.from({ length: 30 }, (_, i) => ({ price: String(i) }))
    await vmRun(p, { lines, __hops: 1 }, async () => { n++; return { ok: true, status: 200, text: async () => "{}" } })
    assert.equal(n, 5)
    n = 0
    await vmRun(p, { lines }, async () => { n++; return { ok: true, status: 200, text: async () => "{}" } })
    assert.equal(n, 25, "the first in a chain keeps the usual 25")
  })
  it("with each, starts it once per item", async () => {
    const urls: unknown[] = []
    const p = order({ ...invoice, each: { over: "event.lines" }, values: { amount: { from: "item.price" } } })
    const r = await vmRun(p, { lines: [{ price: "1" }, { price: "2" }] }, async (_u: string, o: { body: string }) => { urls.push(JSON.parse(o.body)); return { ok: true, status: 200, text: async () => "{}" } })
    assert.deepEqual(urls, [{ amount: "1", __hops: 1 }, { amount: "2", __hops: 1 }])
    assert.equal(r.invoice.count, 2)
  })
  it("a test run holds it back and shows it, never calling the other automation", async () => {
    const t = await testRun(order(invoice), { order_id: "7", total: "₹9", customer: { email: "raj@shop.in" } }, false, { read: async () => ({}), ai: async () => "{}" })
    assert.equal(t.trace[0].did, "held")
    assert.deepEqual(t.held[0].inputs, { amount: "₹9", email: "raj@shop.in", __hops: 1 })
    assert.ok(t.reachedEnd)
  })
  it("an automation started by call reads what it takes as event.<key>", () => {
    const p: Plan = { starts: [{ type: "call", say: "When the order flow starts it", takes: [{ key: "amount", say: "the amount" }] }], title: { fixed: "Invoice" },
      steps: [{ name: "mail", type: "action", say: "Email me", app: "gmail", action: "Send_Email", fields: { to: { fixed: "me@x.in" }, subject: { text: "Invoice {event.amount}" }, messageBody: { from: "event.amount" } } }] }
    assert.deepEqual(check(p, known), [])
    p.steps[0] = { ...p.steps[0], fields: { to: { fixed: "me@x.in" }, subject: { text: "{event.colour}" }, messageBody: { fixed: "x" } } } as Plan["steps"][number]
    assert.ok(check(p, known).some(e => /event.colour" is not in a real event/.test(e)))
  })
})

describe("since the last run of a schedule", () => {
  const weekdays = { days: [1, 2, 3, 4, 5], at: "09:00" }
  it("a weekday 9:00 report on Monday looks back to Friday 9:00", () => {
    const w = windowAt({ hours: 24, last_run: true }, Date.parse("2026-11-23T03:30:20Z"), "Asia/Kolkata", weekdays) // Mon 9:00:20 IST
    assert.equal(w.after_iso, "2026-11-20T03:30:00.000Z") // Fri 9:00 IST
    assert.equal(w.before_iso, "2026-11-23T03:30:00.000Z")
    assert.equal(w.hours, "72")
  })
  it("a run a little early still counts as this run; one off the schedule covers the last full period", () => {
    assert.equal(windowAt({ hours: 1, last_run: true }, Date.parse("2026-11-23T03:29:10Z"), "Asia/Kolkata", weekdays).after_iso, "2026-11-20T03:30:00.000Z")
    const wed = windowAt({ hours: 1, last_run: true }, Date.parse("2026-11-25T09:30:00Z"), "Asia/Kolkata", weekdays) // Wed 15:00 IST
    assert.deepEqual([wed.after_iso, wed.before_iso], ["2026-11-24T03:30:00.000Z", "2026-11-25T03:30:00.000Z"])
  })
  it("every 5 hours: the slots restart at midnight (20:00 to 00:00 is 4 hours)", () => {
    const w = windowAt({ hours: 5, last_run: true }, Date.parse("2026-11-22T18:31:00Z"), "Asia/Kolkata", { every_hours: 5 }) // 00:01 IST
    assert.deepEqual([w.after_iso, w.before_iso, w.hours], ["2026-11-22T14:30:00.000Z", "2026-11-22T18:30:00.000Z", "4"])
  })
  it("the flow works out the same window as our server", async () => {
    const p: Plan = { starts: [{ type: "schedule", say: "Weekdays at 9" }], title: { fixed: "x" }, window: { hours: 24, say: "since the last run", last_run: true },
      steps: [{ name: "mail", type: "action", say: "Email me", app: "gmail", action: "Send_Email", fields: { to: { fixed: "me@x.in" }, subject: { fixed: "x" }, messageBody: { fixed: "x" } } }] }
    const code = compile(p, { ...ids, schedule: weekdays })[0].code
    const now = Date.now(), want = windowAt(p.window!, now, "Asia/Kolkata", weekdays)
    const r = await new (Object.getPrototypeOf(async () => {}).constructor)("context", code)({ req: { body: {} }, res: {} })
    assert.deepEqual([r.window.after_iso, r.window.before_iso, r.window.hours], [want.after_iso, want.before_iso, want.hours])
    assert.throws(() => compile(p, ids), /needs the schedule/)
  })
  it("is checked: a schedule as its only start, with days and a time or every N hours", () => {
    const p: Plan = { starts: [{ type: "schedule", say: "Weekdays at 9" }], title: { fixed: "x" }, window: { hours: 0, say: "since the last run", last_run: true },
      steps: [{ name: "mail", type: "action", say: "Email me", app: "gmail", action: "Send_Email", fields: { to: { fixed: "me@x.in" }, subject: { fixed: "x" }, messageBody: { fixed: "x" } } }] }
    assert.deepEqual(check(p, { ...known, wake: { days: ["mon", "tue"], time: "09:00" } }), [])
    assert.ok(check(p, known).some(e => /needs the schedule's days and time/.test(e)))
    assert.deepEqual(schedOf(p, { days: ["mon", "fri"], time: "09:00" }), { days: [1, 5], at: "09:00" })
    assert.deepEqual(schedOf({ ...p, starts: [{ type: "schedule", say: "x", every_hours: 3 }] }), { every_hours: 3 })
    assert.ok(check({ ...p, starts: [...p.starts, { type: "call", say: "asked" }] }, known).some(e => /only start/.test(e)))
  })
})

describe("a path not in the real event (app test run, 21 Nov)", () => {
  it("names the nearest real paths, so one turn fixes it", () => {
    const k: Known = { actions: known.actions, events: { "calendly:New": { "payload.name": true, "payload.email": true, "payload.scheduled_event.name": true, "payload.scheduled_event.start_time": true } } }
    const p: Plan = { starts: [{ type: "event", app: "calendly", event: "New", inputs: {}, say: "A booking" }], title: { fixed: "x" },
      steps: [{ name: "mail", type: "action", say: "Email me", app: "gmail", action: "Send_Email", fields: { to: { fixed: "me@x.in" }, subject: { text: "{event.name}" }, messageBody: { text: "{event.scheduled_event.start_time}" } } }] }
    const errs = check(p, k)
    assert.ok(errs.some(e => e.includes('"event.name" is not in a real event; the event has event.payload.name, event.payload.scheduled_event.name')), errs.join("\n"))
    assert.ok(errs.some(e => e.includes("the event has event.payload.scheduled_event.start_time")))
  })
})

describe("the window in the date forms apps take (task 8)", () => {
  it("gives YYYY-MM-DD and YYYY-MM-DD HH:MM in the workspace's zone, the same in the flow as on our server", async () => {
    const now = Date.parse("2026-11-21T03:30:00Z") // 9:00 IST
    const w = windowAt({ hours: 24, since: "00:00" }, now, "Asia/Kolkata")
    assert.deepEqual([w.after_day, w.after_local, w.before_day, w.before_local], ["2026-11-21", "2026-11-21 00:00", "2026-11-21", "2026-11-21 09:00"])
    const p: Plan = { starts: [{ type: "schedule", say: "Every day at 9" }], title: { fixed: "x" }, window: { hours: 24, since: "00:00", say: "today" },
      steps: [{ name: "mail", type: "action", say: "Email me", app: "gmail", action: "Send_Email", fields: { to: { fixed: "me@x.in" }, subject: { fixed: "x" }, messageBody: { text: "{window.after_local}" } } }] }
    assert.deepEqual(check(p, known), [])
    const r = await new (Object.getPrototypeOf(async () => {}).constructor)("context", compile(p, ids)[0].code)({ req: { body: {} }, res: {} })
    const want = windowAt(p.window!, Date.now(), "Asia/Kolkata")
    assert.equal(r.window.after_local, want.after_local)
  })
  it("a whole today (days_back 0) runs to midnight, in the flow as on our server (round, 21 Nov: today's meetings)", async () => {
    const p: Plan = { starts: [{ type: "schedule", say: "Every weekday at 8" }], title: { fixed: "x" }, window: { hours: 24, since: "00:00", days_back: 0, say: "today" },
      steps: [{ name: "mail", type: "action", say: "Email me", app: "gmail", action: "Send_Email", fields: { to: { fixed: "me@x.in" }, subject: { fixed: "x" }, messageBody: { text: "{window.before_local}" } } }] }
    assert.deepEqual(check(p, known), [])
    const r = await new (Object.getPrototypeOf(async () => {}).constructor)("context", compile(p, ids)[0].code)({ req: { body: {} }, res: {} })
    const want = windowAt(p.window!, Date.now(), "Asia/Kolkata")
    assert.equal(r.window.before_local, want.before_local)
    assert.match(r.window.before_local, / 00:00$/)
    assert.equal(r.window.hours, "24")
  })
})
