// test-honest-1208: a test that never lies. The judge fails closed; the test's step limit is viaSocket's own
// (58 s a run); "sample" means viaSocket's sample only.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { it, mock } from "node:test"
import assert from "node:assert/strict"
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "test-honest-"))
process.env.WORKSPACE_ID ??= "ws-test-honest"
const { migrate } = await import("@/server/db")
const S = await import("./store")
migrate("automations", S.MIGRATIONS)
const { verdictOf, CHECK_DID_NOT_RUN, NO_FAULT_NAMED } = await import("./builder")
const { testRun, STEP_MS, RUN_WORDS } = await import("./testrun")
const { isSampleEvent } = await import("./shape")
import type { Plan } from "./plan"

const answers = (...xs: (string | Error)[]) => { let i = 0; const calls = { n: 0 }; return { calls, ask: async () => { calls.n++; const x = xs[i++]; if (x instanceof Error) throw x; return x } } }

it("the judge: a readable pass or fault is taken as it is", async () => {
  assert.deepEqual(await verdictOf(answers('{"ok": true, "problems": []}').ask), { ok: true, problems: [] })
  assert.deepEqual(await verdictOf(answers('{"ok": false, "problems": ["the send is empty"]}').ask), { ok: false, problems: ["the send is empty"] })
})

it("the judge fails closed: an error is tried once more, twice is not passed", async () => {
  const once = answers(new Error("viaSocket said 502"), '{"ok": true}')
  assert.deepEqual(await verdictOf(once.ask), { ok: true, problems: [] })
  assert.equal(once.calls.n, 2)
  const twice = answers(new Error("timed out"), new Error("timed out"), '{"ok": true}')
  assert.deepEqual(await verdictOf(twice.ask), { ok: false, problems: [CHECK_DID_NOT_RUN] })
  assert.equal(twice.calls.n, 2, "never a third call")
})

it("the judge fails closed on unreadable answers: not JSON, or no boolean ok", async () => {
  assert.deepEqual(await verdictOf(answers("Looks good to me!", "still not json").ask), { ok: false, problems: [CHECK_DID_NOT_RUN] })
  assert.deepEqual(await verdictOf(answers('{"ok": "yes"}', '{"problems": []}').ask), { ok: false, problems: [CHECK_DID_NOT_RUN] })
  assert.deepEqual(await verdictOf(answers("null", '{"ok": true}').ask), { ok: true, problems: [] })
})

it("the judge: a fault with no problem named says so", async () => {
  assert.deepEqual(await verdictOf(answers('{"ok": false}').ask), { ok: false, problems: [NO_FAULT_NAMED] })
  assert.deepEqual(await verdictOf(answers('{"ok": false, "problems": ["", "  "]}').ask), { ok: false, problems: [NO_FAULT_NAMED] })
})

it("the test's step limit is viaSocket's 58 s a run with a little margin, never more", () => {
  assert.ok(STEP_MS >= 50_000 && STEP_MS < 58_000)
})

it("an AI step of 40 s passes the test (it failed at 30 s); one past the limit fails", async () => {
  const plan: Plan = {
    starts: [{ type: "call", say: "When asked" }], title: { fixed: "x" },
    steps: [{ name: "gist", type: "ai", say: "Write one line", ask: "Say hi", from: [], out: [{ key: "line", say: "one line" }] }],
  }
  const slow = (ms: number) => testRun(plan, {}, true, { read: async () => ({}), ai: () => new Promise(r => setTimeout(() => r(JSON.stringify({ line: "hi", unsure: false })), ms)) })
  mock.timers.enable({ apis: ["setTimeout"] })
  try {
    const ok = slow(40_000)
    for (let i = 0; i < 50; i++) { await new Promise(r => setImmediate(r)); mock.timers.tick(1000) }
    const t = await ok
    assert.equal(t.trace[0].did, "ran", JSON.stringify(t.trace))
    const late = slow(STEP_MS + 5_000)
    for (let i = 0; i < 70; i++) { await new Promise(r => setImmediate(r)); mock.timers.tick(1000) }
    const t2 = await late
    assert.equal(t2.trace[0].did, "failed")
    assert.match(t2.trace[0].error ?? "", /took over 55 s/)
  } finally { mock.timers.reset() }
})

it("sample means viaSocket's sample only: its known texts and viasocketHelp, never the bare word", () => {
  // viaSocket's (and the apps') own samples, seen on live
  assert.equal(isSampleEvent({ viasocketHelp: "anything" }), true)
  assert.equal(isSampleEvent({ properties: { firstname: "Brian Halligan (Sample Contact)" } }), true)
  assert.equal(isSampleEvent({ note: "This is a sample payload", card: { name: "Urgent" } }), true)
  assert.equal(isSampleEvent({ data: "This data is only sample of an original data" }), true)
  assert.equal(isSampleEvent({ Answers: {}, note: "This is the sample response of original data." }), true)
  // real data that only uses the word
  assert.equal(isSampleEvent({ subject: "Sample invoice for October", From: { email: "raj@shop.in" } }), false)
  assert.equal(isSampleEvent({ subject: "Re: free sample request", body: "Can you send a sample of the blue fabric?" }), false)
  assert.equal(isSampleEvent({ product: "Sample pack (3 jars)", sku: "SP-3" }), false)
  assert.equal(isSampleEvent({ title: "Soup tasting (Sample size 10)" }), false, "a bracket with a number is real data")
})

// senior dev review, 8 Dec: viaSocket's 58 s is per run, so two steps of 30 s pass a per-step limit and abort live together
it("the whole run gets 55 s: a second 30 s AI step fails with the run's own reason", async () => {
  const plan: Plan = {
    starts: [{ type: "call", say: "When asked" }], title: { fixed: "x" },
    steps: [
      { name: "one", type: "ai", say: "First line", ask: "Say hi", from: [], out: [{ key: "line", say: "one line" }] },
      { name: "two", type: "ai", say: "Second line", ask: "Say bye", from: [], out: [{ key: "line", say: "one line" }] },
    ],
  }
  mock.timers.enable({ apis: ["setTimeout", "Date"] })
  try {
    const run = testRun(plan, {}, true, { read: async () => ({}), ai: () => new Promise(r => setTimeout(() => r(JSON.stringify({ line: "hi", unsure: false })), 30_000)) })
    for (let i = 0; i < 90; i++) { await new Promise(r => setImmediate(r)); mock.timers.tick(1000) }
    const t = await run
    assert.equal(t.trace[0].did, "ran", JSON.stringify(t.trace))
    assert.equal(t.trace[1].did, "failed", JSON.stringify(t.trace))
    assert.equal(t.trace[1].error, RUN_WORDS)
    assert.equal(t.reachedEnd, false)
  } finally { mock.timers.reset() }
})
