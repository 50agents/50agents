// The test run (harness batch 3): the compiled steps run in a sandbox; reads and AI steps for real (stand-ins here), every
// send or change held back and shown; the trace says what each step did and whether it reached the end.
import { it } from "node:test"
import assert from "node:assert/strict"
import { testRun, testWords } from "./testrun"
import type { Plan } from "./plan"

const plan: Plan = {
  starts: [{ type: "schedule", say: "Every day at 8:00" }], title: { fixed: "Orders" }, window: { hours: 24, say: "the last 24 hours" },
  steps: [
    { name: "orders", type: "action", say: "Read the orders", app: "google-sheets", action: "Fetch_Rows", fields: { spreadsheet_id: { fixed: "s1" }, limit: { fixed: "200" } } },
    { name: "big", type: "set", say: "Pick the big ones", values: { list: { filter: "orders.rows", where: { path: "item.amount", op: "greater_than", values: ["5000"] } }, n: { count: "orders.rows" } } },
    { name: "gist", type: "ai", say: "Write a one-line summary", ask: "Summarise the orders in one line", from: ["big.list"], out: [{ key: "line", say: "one line" }] },
    { name: "mail", type: "action", say: "Email you the summary", app: "gmail", action: "Send_Email", fields: { to: { fixed: "me@shop.in" }, subject: { text: "{big.n} orders" }, messageBody: { from: "gist.line" } } },
    { name: "thank", type: "action", say: "Thank each big buyer", app: "gmail", action: "Send_Email", asks: true, each: { over: "big.list" }, fields: { to: { from: "item.email" }, subject: { fixed: "Thank you" }, messageBody: { text: "Thanks {item.name}" } } },
  ],
}
const rows = [{ name: "Raj", email: "raj@x.in", amount: "₹1,450" }, { name: "Asha", email: "asha@x.in", amount: "₹7,200" }]

it("runs reads and AI for real, holds every send back, and says what it would do", async () => {
  const reads: Record<string, unknown>[] = []
  const t = await testRun(plan, {}, false, {
    read: async (_app, _action, inputs) => { reads.push(inputs); return { rows } },
    ai: async (_prompt, query) => JSON.stringify({ line: `Summary of: ${query.slice(0, 20)}`, unsure: false }),
  })
  assert.equal(reads.length, 1)
  assert.equal(reads[0].limit, 5, "a test reads a few items")
  assert.deepEqual(t.trace.map(s => s.did), ["ran", "ran", "ran", "held", "held"])
  assert.equal(t.reachedEnd, true)
  const mail = t.held.find(h => h.step === "mail")!
  assert.equal(mail.inputs.to, "me@shop.in")
  assert.equal(mail.inputs.subject, "2 orders")
  assert.match(String(mail.inputs.messageBody), /^Summary of: list:/)
  assert.deepEqual(t.held.filter(h => h.step === "thank").map(h => h.inputs.to), ["asha@x.in"])
  const words = testWords(t)
  assert.equal(words[0], "Tested on your latest item")
  assert.equal(testWords(t, undefined, true)[0], "Tested just now")
  assert.match(words[1], /^Would email you the summary \(me@shop\.in\): "2 orders"/)
})

it("a failing read stops the test plainly; a cached read is not read again", async () => {
  const failing = await testRun(plan, {}, true, { read: async () => { throw new Error("Sheet not found") }, ai: async () => "{}" })
  assert.equal(failing.trace[0].did, "failed")
  assert.match(failing.trace[0].error!, /Sheet not found/)
  assert.equal(failing.reachedEnd, false)
  const w = testWords(failing)
  assert.match(w[0], /made-up items .* it stopped before the end/)
  assert.match(w[1], /"Read the orders" did not work: Sheet not found/)
  let n = 0
  await testRun(plan, {}, false, { read: async () => { n++; return { rows } }, ai: async () => JSON.stringify({ line: "x" }), cached: { orders: { rows } } })
  assert.equal(n, 0)
})

it("the sandbox has no process or require", async () => {
  const p: Plan = { starts: [{ type: "call", say: "when asked" }], title: { text: "{event.x}" }, steps: [{ name: "s", type: "set", say: "s", values: { v: { fixed: "1" } } }, { name: "go", type: "action", say: "Send", app: "gmail", action: "Send_Email", fields: { to: { fixed: "me@shop.in" }, subject: { fixed: "x" }, messageBody: { fixed: "y" } } }] }
  const t = await testRun(p, { x: "typeof process" }, false, { read: async () => ({}), ai: async () => "{}" })
  assert.equal(t.reachedEnd, true)
  const vm = await import("node:vm")
  const ctx = vm.createContext({})
  assert.equal(vm.runInContext("typeof process + typeof require", ctx), "undefinedundefined")
})

it("a send skipped by its condition is not a stop: the 'nothing found' email after a found summary (live bench, 18 Nov)", async () => {
  const plan = {
    starts: [{ type: "schedule", say: "Every day" }], title: { fixed: "Overnight" },
    steps: [
      { name: "note", type: "set", say: "Note", values: { n: { fixed: "1" } } },
      { name: "found", type: "action", say: "Email the summary", app: "gmail", action: "Send_Email", fields: { to: { fixed: "me@x.com" }, subject: { fixed: "s" }, messageBody: { fixed: "b" } }, when: { path: "note.n", op: "not_empty" } },
      { name: "none", type: "action", say: "Email when nothing", app: "gmail", action: "Send_Email", fields: { to: { fixed: "me@x.com" }, subject: { fixed: "s" }, messageBody: { fixed: "none" } }, when: { path: "note.n", op: "not_empty", not: true } },
    ],
  } as unknown as Plan
  const t = await testRun(plan, {}, false, { read: async () => ({}), ai: async () => "{}" })
  assert.deepEqual(t.trace.map(x => x.did), ["ran", "held", "skipped"])
  assert.equal(t.reachedEnd, true)
  assert.equal(t.stoppedAt, undefined)
})

it("a test a filter stopped says the latest one is not for it, never 'stopped before the end' (round 3, Slack)", () => {
  const w = testWords({ made: false, trace: [], held: [], reachedEnd: false, filtered: true })
  assert.equal(w[0], "Tested on your latest item: it is not one for this, so it would do nothing")
})
