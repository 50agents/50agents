// The measuring stick (Captain plan step 1): one record per answer, with its rounds, tokens, cache, cost, seconds and end.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "chief-trace-"))
const W = await import("@/server/workspace")
const { watchCost } = await import("../server")
const { lastCut, tracer, tracesOf } = await import("./trace")
type LiveEvent = import("@/server/ai").LiveEvent

function channel() {
  let push: (e: LiveEvent) => void = () => {}
  return { listen: async (_: string, cb: (e: LiveEvent) => void) => { push = cb; return () => {} }, push: (e: LiveEvent) => push(e) }
}
const toolRound = { success: true, response: { function_call: true } } as LiveEvent
const answer = (message_id: string): LiveEvent => ({ success: true, response: { data: { content: "Done.", message_id, model: "gpt-6.1-terra" },
  usage: { cost: 0.02, input_tokens: 28_000, output_tokens: 300, cached_tokens: 13_500 } } })

test("an answer after two rounds of tools: one record with its rounds, tokens, cache and cost", async () => {
  const ch = channel()
  let t = 1_000
  await W.inWorkspace(W.legacy(), undefined, async () => {
    const cost = await watchCost("chief-tracetest1", ch.listen, () => {}, () => null, () => t, tracer("chief-tracetest1", "run-1", () => t))
    cost.sent("m-1")
    ch.push(toolRound); ch.push(toolRound)
    t = 9_500
    ch.push(answer("m-1"))
  })
  const [r] = tracesOf(new Set(["chief-tracetest1"]))
  assert.deepEqual({ rounds: r.rounds, in: r.tokensIn, out: r.tokensOut, cached: r.cached, cost: r.cost, seconds: r.seconds, ended: r.ended, model: r.model, run: r.runId, msg: r.messageId },
    { rounds: 2, in: 28_000, out: 300, cached: 13_500, cost: 0.02, seconds: 8.5, ended: "answered", model: "gpt-6.1-terra", run: "run-1", msg: "m-1" })
})

test("a failed run is recorded as failed, once", async () => {
  const ch = channel()
  await W.inWorkspace(W.legacy(), undefined, async () => {
    const cost = await watchCost("chief-tracetest2", ch.listen, () => {}, () => null, Date.now, tracer("chief-tracetest2", null))
    cost.sent("m-2")
    ch.push({ success: false, error: "maximum iteration limit reached", message_id: "m-2" } as LiveEvent)
    ch.push(answer("m-2"))
  })
  const rs = tracesOf(new Set(["chief-tracetest2"]))
  assert.equal(rs.length, 1)
  assert.equal(rs[0].ended, "failed")
  assert.equal(rs[0].why, "maximum iteration limit reached")
  assert.equal(lastCut("chief-tracetest2"), "maximum iteration limit reached") // Captain hears it on its next call
  assert.equal(lastCut("chief-tracetest1"), null) // a chat whose last answer came is told nothing
})

test("only this person's chats are listed", () => {
  assert.equal(tracesOf(new Set(["chief-someoneelse"])).length, 0)
})
