// Stop everywhere through the shared askAI: a call inside a stopped run ends at once as Stopped (never an AskError,
// so no retry and no fallback), its tools carry the run, the answer that lands later is charged only its share up to
// the stop as "<what>, stopped", and the next call on the same thread hears the message was withdrawn.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "stop-"))
const W = await import("./workspace")
const { migrate } = await import("./db")
const R = await import("./runs")
const { askAI, onUsage, AskError } = await import("./ai")
const newRun = (what: string) => `run-${what}-${Math.random().toString(36).slice(2, 10)}`
type LiveEvent = import("./ai").LiveEvent
type AiDeps = import("./ai").AiDeps
const w = W.legacy()
before(() => W.inWorkspace(w, undefined, () => migrate("runs", R.RUNS_MIGRATIONS)))

const wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms))
/** A stand-in viaSocket whose answer the test pushes when it wants. */
function fake() {
  const sent: { prompt?: string; tools?: { headers?: Record<string, string> }[] }[] = []
  let push: (e: LiveEvent) => void = () => {}, off = false
  const deps: AiDeps = {
    sleep: () => wait(5),
    async listen(_t, cb) { push = cb; return () => { off = true } },
    async send(p) { sent.push(p as never); return { threadId: p.threadId!, messageId: `m${sent.length}` } },
    async history() { return { messages: [] } },
  }
  return { deps, sent, answer: (id: string, cost = 1) => push({ success: true, response: { data: { content: "{\"reply\":\"hi\"}", message_id: id, model: "gpt-6-luna" }, usage: { cost, total_tokens: 1000 } } }), off: () => off }
}
const by = { name: "Line writer", kind: "agent" as const, id: "agent-x" }
const tool = { name: "records_find", description: "d", url: "https://x/hooks/apps/records_find", headers: { "x-50agents-hook": "s" } } as never

for (const what of ["Chat", "Run"]) {
  test(`a stopped ${what} ends at once, carries its run on every tool, and is charged only its share when the answer lands`, async () => {
    await W.inWorkspace(w, undefined, async () => {
      const got: { what: string; cost: number }[] = []
      const offUsage = onUsage(e => got.push({ what: e.what, cost: e.usage.cost as number }))
      const f = fake(), run = newRun(what)
      const p = R.withRun(run, () => askAI({ threadId: `chat-${what}`, message: "do it", prompt: "You are it.", tools: [tool] }, { by, what, every: 5, limit: 5_000 }, f.deps))
      await wait(40)
      assert.equal(f.sent[0].tools![0].headers![R.RUN_HEADER], run, "the /hooks gate can refuse its later tool calls")
      R.stopRun(run)
      await assert.rejects(p, (err: unknown) => R.isStopped(err) && !(err instanceof AskError))
      assert.equal(f.sent.length, 1, "no retry and no fallback after a stop")
      await wait(40)
      f.answer("m1", 1) // viaSocket cannot cancel: the answer still lands
      assert.equal(got.length, 1)
      assert.equal(got[0].what, `${what}, stopped`)
      assert.ok(got[0].cost > 0.2 && got[0].cost < 0.8, `charged about half (${got[0].cost}), never the full answer`)
      assert.ok(f.off(), "it stops listening once charged")
      offUsage()

      // the next call on the same thread hears it was withdrawn, once
      const g = fake()
      const next = askAI({ threadId: `chat-${what}`, message: "something else", prompt: "You are it." }, { by, what, every: 5, limit: 5_000 }, g.deps)
      await wait(20); g.answer("m1")
      await next
      assert.match(g.sent[0].prompt!, /pressed Stop while you were answering "do it"/)
      const h = fake()
      const again = askAI({ threadId: `chat-${what}`, message: "and more", prompt: "You are it." }, { by, what, every: 5, limit: 5_000 }, h.deps)
      await wait(20); h.answer("m1"); await again
      assert.doesNotMatch(h.sent[0].prompt!, /pressed Stop/)
    })
  })
}

test("stopped before it went: nothing is sent, nothing charged, nothing to tell", async () => {
  await W.inWorkspace(w, undefined, async () => {
    const f = fake(), run = newRun("early")
    R.stopRun(run)
    await assert.rejects(R.withRun(run, () => askAI({ threadId: "chat-early", message: "x", prompt: "p" }, { by, what: "Chat", every: 5 }, f.deps)), R.isStopped)
    assert.equal(f.sent.length, 0)
    assert.equal(R.withdrawnNote("chat-early"), "")
  })
})

test("an answer that landed before the stop counts in full and is returned", async () => {
  await W.inWorkspace(w, undefined, async () => {
    const got: string[] = []
    const offUsage = onUsage(e => got.push(e.what))
    const f = fake(), run = newRun("late")
    const p = R.withRun(run, () => askAI({ threadId: "chat-late", message: "x", prompt: "p" }, { by, what: "Chat", every: 5 }, f.deps))
    await wait(20); f.answer("m1")
    assert.equal(await p, "{\"reply\":\"hi\"}")
    R.stopRun(run)
    assert.throws(() => R.checkRun(run), R.isStopped, "the route checks once more before applying anything")
    assert.deepEqual(got, ["Chat"])
    offUsage()
  })
})

test("a stop is kept per workspace and survives a restart (read back from the table)", async () => {
  await W.inWorkspace(w, undefined, async () => {
    const run = newRun("kept")
    R.stopRun(run, 1234)
    R.forgetStopsInMemory() // as a restart does
    assert.equal(R.stoppedAt(run), 1234)
  })
  assert.equal(R.chatRun("run-abc12345"), "run-abc12345")
  assert.equal(R.chatRun("agent-run-17"), undefined, "a screen can only stop its own sends; runs we start stop through their feature")
})

// P124 (27 Nov): the stopped answer's usage arrives on the live socket after askAI returned, in whatever context that
// socket's callback runs (once, another workspace's). It is charged in the workspace and person that sent it.
test("a stopped answer that lands in another workspace's context is charged to the sender's workspace", async () => {
  const other = W.createWorkspace("p124-stop", "Other company", false)
  const sender = { id: "p-p124s", name: "Asha", email: "asha@example.com", role: "Owner" } as import("./workspace").Person
  const got: { ws: string; person?: string; auto?: boolean }[] = []
  const offUsage = onUsage(e => got.push({ ws: W.ws().id, person: W.person()?.id, auto: e.auto }))
  const f = fake(), run = newRun("p124")
  const p = W.inWorkspace(w, sender, () => R.withRun(run, () => askAI({ threadId: "chat-p124", message: "do it", prompt: "You are it." }, { by, what: "Chat", every: 5, limit: 5_000 }, f.deps)))
  await wait(40)
  W.inWorkspace(w, undefined, () => R.stopRun(run))
  await assert.rejects(p)
  await wait(40)
  W.inWorkspace(other, undefined, () => f.answer("m1", 1)) // the socket's own context
  offUsage()
  assert.equal(got.length, 1)
  assert.deepEqual(got[0], { ws: w.id, person: sender.id, auto: false })
})
