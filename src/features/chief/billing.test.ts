// Billing: one streamed Captain answer with usage writes exactly one charge row, billed to Captain as "Chat";
// an answer without usage, an earlier answer on the same thread, or a failed run writes none.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "chief-billing-"))
const W = await import("@/server/workspace")
const { db, migrate } = await import("@/server/db")
const settings = (await import("@/features/settings/server")).default // registers the onUsage charge
const { watchCost } = await import("./server")
const { CHIEF } = await import("@/lib/product")
type LiveEvent = import("@/server/ai").LiveEvent
type AiUsage = import("@/server/ai").AiUsage
const { depsForTest } = await import("@/features/settings/server/deps")
// Settings checks the balance after a charge; Needs you and Activity are stand-ins here
depsForTest({ needs: { openNeed: () => "n1", openNeedsOf: () => [], closeNeed: () => false }, activity: { receipt: () => {} } })

const w = W.legacy()
W.inWorkspace(w, undefined, () => migrate("settings", settings.migrations!))
const rows = () => W.inWorkspace(w, undefined, () =>
  db.prepare("SELECT name, kind, source, what, credits FROM settings_ledger WHERE source = 'ai'").all() as { name: string; kind: string; source: string; what: string; credits: number }[])

/** A stand-in channel: the test pushes the live events Captain's thread would get. */
function channel() {
  let push: (e: LiveEvent) => void = () => {}
  let stopped = false
  return { listen: async (_: string, cb: (e: LiveEvent) => void) => { push = cb; return () => { stopped = true } }, push: (e: LiveEvent) => push(e), stopped: () => stopped }
}
const answer = (message_id: string, usage?: AiUsage): LiveEvent =>
  ({ success: true, response: { data: { content: "Hi there", message_id, model: "gpt-6.1-terra" }, ...(usage ? { usage } : {}) } })

test("one streamed answer with usage: exactly one charge row, billed to Captain as Chat", async () => {
  const before = rows().length
  const ch = channel()
  await W.inWorkspace(w, undefined, async () => {
    const cost = await watchCost("chief-billtest1", ch.listen)
    ch.push(answer("old-message", { cost: 0.5, total_tokens: 900 })) // an earlier answer on the thread, before the send: not this one
    cost.sent("m-1")
    ch.push({ success: true, response: { function_call: true, Name: ["Gtwy_Web_Search"] } } as LiveEvent) // progress: no charge
    ch.push(answer("m-1", { cost: 0.003288, total_tokens: 3244 }))
    ch.push(answer("m-1", { cost: 0.003288, total_tokens: 3244 })) // a repeat after the answer: ignored
  })
  const added = rows().slice(before)
  assert.equal(added.length, 1)
  assert.deepEqual({ name: added[0].name, kind: added[0].kind, what: added[0].what }, { name: CHIEF, kind: "chief", what: "Chat" })
  assert.ok(added[0].credits < 0, "credits are taken")
  assert.ok(ch.stopped(), "it stops listening after the answer")
})

test("an answer with no usage, or a failed run: no charge row", async () => {
  const before = rows().length
  await W.inWorkspace(w, undefined, async () => {
    const a = channel(), costA = await watchCost("chief-billtest2", a.listen)
    costA.sent("m-2"); a.push(answer("m-2"))
    const b = channel(), costB = await watchCost("chief-billtest3", b.listen)
    costB.sent("m-3"); b.push({ success: false, error: "the run failed" }); b.push(answer("m-3", { cost: 0.01 }))
    assert.ok(a.stopped() && b.stopped())
  })
  assert.equal(rows().length, before)
})

// Stop (17 Nov): a stopped answer is charged only for its share up to the stop, never in full; stopped before any
// time passed, nothing; an answer that ended before the stop, in full.
const { stoppedShare } = await import("./server")
const credits = () => W.inWorkspace(w, undefined, () => (db.prepare("SELECT credits, what FROM settings_ledger WHERE source = 'ai' ORDER BY rowid DESC LIMIT 1").get() as { credits: number; what: string }))

test("stoppedShare: the run's time up to the stop, over its whole time", () => {
  assert.equal(stoppedShare(0, 30, 120), 0.25)
  assert.equal(stoppedShare(0, 0, 120), 0)
  assert.equal(stoppedShare(0, 130, 120), 1, "the answer ended before the stop: in full")
  assert.equal(stoppedShare(100, 50, 200), 0, "stopped before it was sent")
})

test("a stopped answer is charged its share, as Chat, stopped", async () => {
  let t = 1_000
  const ch = channel()
  await W.inWorkspace(w, undefined, async () => {
    const full = channel(), costFull = await watchCost("chief-billtest4", full.listen)
    costFull.sent("m-4"); full.push(answer("m-4", { cost: 0.04, total_tokens: 4000 }))
  })
  const whole = credits().credits
  await W.inWorkspace(w, undefined, async () => {
    const cost = await watchCost("chief-billtest5", ch.listen, () => {}, () => 2_000, () => t) // sent at 1 s, stopped at 2 s
    cost.sent("m-5")
    t = 5_000 // the answer lands at 5 s: a quarter of the run came before the stop
    ch.push(answer("m-5", { cost: 0.04, total_tokens: 4000 }))
  })
  const got = credits()
  assert.equal(got.what, "Chat, stopped")
  assert.ok(Math.abs(got.credits - whole / 4) < 0.02, `a quarter of ${whole}, got ${got.credits}`)
})

test("a stopped run that ends blank or fails: not charged, and not marked as failed", async () => {
  const before = rows().length
  let failed = 0
  await W.inWorkspace(w, undefined, async () => {
    const a = channel(), costA = await watchCost("chief-billtest6", a.listen, () => failed++, () => Date.now())
    costA.sent("m-6"); a.push({ success: false, error: "cut off" })
    const b = channel(), costB = await watchCost("chief-billtest7", b.listen, () => failed++, () => Date.now())
    costB.sent("m-7"); b.push({ success: true, response: { data: { content: " ", message_id: "m-7" }, usage: { cost: 0.01 } } })
  })
  assert.equal(rows().length, before)
  assert.equal(failed, 0, "a stop is not a failure, so the next send does not move to the fallback model")
})

// P124 (27 Nov): rtlayer-client keeps one socket for every workspace, so the answer's event runs in whichever request
// opened that socket. Live, Captain's charges landed in another customer's ledger. The charge must go to the chat's own
// workspace whatever context the event arrives in, and keep the person-started flag read at send time.
test("an answer arriving in another workspace's context is charged to the chat's own workspace", async () => {
  const other = W.createWorkspace("p124-other", "Other company", false)
  W.inWorkspace(other, undefined, () => migrate("settings", settings.migrations!))
  const otherRows = () => W.inWorkspace(other, undefined, () => (db.prepare("SELECT COUNT(*) n FROM settings_ledger WHERE source = 'ai'").get() as { n: number }).n)
  const before = rows().length, otherBefore = otherRows()
  const ch = channel()
  const sender = { id: "p-p124", name: "Asha", email: "asha@example.com", role: "Owner" } as import("@/server/workspace").Person
  await W.inWorkspace(w, sender, async () => { const cost = await watchCost("chief-billtest9", ch.listen); cost.sent("m-9") })
  W.inWorkspace(other, undefined, () => ch.push(answer("m-9", { cost: 0.01, total_tokens: 2000 }))) // the socket's own context
  const added = W.inWorkspace(w, undefined, () => db.prepare("SELECT what, auto FROM settings_ledger WHERE source = 'ai' ORDER BY rowid DESC LIMIT 1").get() as { what: string; auto: number | null })
  assert.equal(rows().length, before + 1, "charged to the chat's workspace")
  assert.equal(otherRows(), otherBefore, "never to the workspace the socket's event ran in")
  assert.equal(added.what, "Chat")
  assert.equal(added.auto, 0, "the person sent it: not automatic, though the event ran with no person")
})
