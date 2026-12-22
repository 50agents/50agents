// Try again on a failed run (canvas frame 10, D319): only a failed run of this automation, on exactly the item that came
// in that time, read back from viaSocket's history by our code, in the flow it ran in.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { it } from "node:test"
import assert from "node:assert/strict"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "again-"))
process.env.WORKSPACE_ID ??= "ws-test-again"
const { againBody, AGAIN_WHY } = await import("./run")

const failed = JSON.stringify([{ key: "start", did: "ran", ms: 1, credits: 0 }, { key: "row", did: "failed", ms: 1, credits: 1, error: "protected" }])
const worked = JSON.stringify([{ key: "row", did: "ran", ms: 1, credits: 1 }])
const order = { subject: "Order #4826 confirmed", from: "orders@shop.in" }
const run = (hit: string, input: unknown) => ({ flowHitId: hit, status: "failed" as const, createdAt: "2026-11-24T09:15:00Z", console: {}, steps: [], results: {}, input })
const deps = (rows: Record<string, { hit: string; steps: string }>, histories: Record<string, ReturnType<typeof run>[]>, tried: string[] = []) => ({
  triedAgain: (agent: string, n: number) => tried.includes(`${agent}:${n}`),
  hitOfRun: (agent: string, n: number) => rows[`${agent}:${n}`],
  flowsOf: () => Object.keys(histories).map((script_id, n) => ({ n, script_id })),
  history: async (id: string) => histories[id] ?? [],
})

it("a failed run goes again on its own item, in the flow it ran in", async () => {
  const d = deps({ "a1:7": { hit: "h7", steps: failed } }, { s1: [run("h9", {})], s2: [run("h7", order)] })
  assert.deepEqual(await againBody({ id: "a1" }, 7, d), { body: order, flow: "s2" })
  assert.equal(AGAIN_WHY, "Try again")
})

it("never another automation's run, a run that worked, or one viaSocket no longer keeps", async () => {
  const d = deps({ "a1:7": { hit: "h7", steps: failed }, "a1:8": { hit: "h8", steps: worked }, "a1:9": { hit: "h9", steps: failed } }, { s1: [run("h7", order)] })
  assert.match((await againBody({ id: "a2" }, 7, d) as { why: string }).why, /no record here/)
  assert.match((await againBody({ id: "a1" }, 8, d) as { why: string }).why, /did not fail/)
  assert.match((await againBody({ id: "a1" }, 9, d) as { why: string }).why, /no longer has that run's item/)
})

it("once per failed run, and a log that cannot be read is refused with a reason (security review, 24 Nov)", async () => {
  const d = deps({ "a1:7": { hit: "h7", steps: failed }, "a1:6": { hit: "h6", steps: "{not json" } }, { s1: [run("h7", order)] }, ["a1:7"])
  assert.match((await againBody({ id: "a1" }, 7, d) as { why: string }).why, /already tried again once/)
  assert.match((await againBody({ id: "a1" }, 6, d) as { why: string }).why, /cannot be read/)
})

it("the run the route marked still goes: runNow reads it after the mark (live proof, 25 Nov)", async () => {
  const d = deps({ "a1:7": { hit: "h7", steps: failed } }, { s1: [run("h7", order)] }, ["a1:7"])
  assert.match((await againBody({ id: "a1" }, 7, d) as { why: string }).why, /already tried again once/)
  assert.deepEqual(await againBody({ id: "a1" }, 7, d, { marked: true }), { body: order, flow: "s1" })
})
