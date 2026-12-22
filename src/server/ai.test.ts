// The shared AI call: the live answer wins and its usage reaches every listener; history is the fallback; a 502 or
// silence is tried once more; a stop ends the wait; a broken listener changes nothing.
import { test } from "node:test"
import assert from "node:assert/strict"
import { aiFallbacks, aiMisses, askAI, AskError, onUsage, useFallback, type AiDeps, type UsageEvent } from "./ai"

type Script = { earlyError?: boolean; live?: boolean; usage?: object; afterLooks?: number; answer: string; fail?: number[]; error?: string; listenFails?: boolean }
/** A stand-in for viaSocket: the answer comes on the channel right after the send, or lands in history after some looks. */
function fake(s: Script) {
  let sends = 0
  const looks = new Map<string, number>(), subs = new Map<string, (e: object) => void>()
  const deps: AiDeps = {
    sleep: async () => {},
    async listen(threadId, cb) {
      if (s.listenFails) throw new Error("no channel")
      subs.set(threadId, cb as (e: object) => void)
      // an earlier message on the same thread failing, heard before this send's id is known
      if (s.earlyError) cb({ success: false, error: "the earlier one failed", message_id: "old" } as never)
      return () => void subs.delete(threadId)
    },
    async send(p) {
      sends++
      if (s.fail?.includes(sends)) throw Object.assign(new Error("502"), { status: 502 })
      const id = `m${sends}`, cb = subs.get(p.threadId!)
      if (cb && s.error) queueMicrotask(() => cb({ success: false, error: s.error }))
      else if (cb && s.live) queueMicrotask(() => {
        cb({ success: true, response: { function_call: true, Name: ["lookup"] } }) // a tool step is not the answer
        cb({ success: true, response: { data: { content: "someone else's", message_id: "other" }, usage: { cost: 9 } } })
        cb({ success: true, response: { data: { content: s.answer, message_id: id, model: "gpt-6-luna" }, usage: s.usage } })
      })
      return { threadId: p.threadId!, messageId: id }
    },
    async history(threadId) {
      const n = (looks.get(threadId) ?? 0) + 1; looks.set(threadId, n)
      const id = `m${sends}`
      return { messages: [{ role: "user", content: "go", messageId: id }, ...(s.afterLooks !== undefined && n >= s.afterLooks ? [{ role: "assistant", content: s.answer, messageId: id }] : [])] }
    },
  }
  return { deps, sends: () => sends, open: () => subs.size }
}
const by = { name: "Chief", kind: "chief" as const }
const p = { threadId: "chief-t1", message: "hi" }
const o = { by, what: "Chat", every: 1, limit: 50 }

test("the live answer is returned, and its usage reaches every listener with who and what", async () => {
  const got: UsageEvent[] = []
  const off = onUsage(e => got.push(e))
  const offBroken = onUsage(() => { throw new Error("boom") })
  const f = fake({ live: true, answer: "Hello", usage: { cost: 0.0001281, total_tokens: 1257 } })
  assert.equal(await askAI(p, o, f.deps), "Hello")
  assert.equal(got.length, 1)
  assert.deepEqual({ ...got[0] }, { by, what: "Chat", usage: { cost: 0.0001281, total_tokens: 1257 }, model: "gpt-6-luna", threadId: "chief-t1", auto: true }) // no person in this test: automatic
  assert.equal(f.open(), 0, "the channel listener is removed after the answer")
  off(); offBroken()
})

test("with no listener, nothing breaks", async () => {
  assert.equal(await askAI(p, o, fake({ live: true, answer: "ok", usage: { cost: 1 } }).deps), "ok")
})

test("a quiet channel: the answer is read from history, with no usage, and counted as a miss", async () => {
  const got: UsageEvent[] = [], before = aiMisses()
  const off = onUsage(e => got.push(e))
  assert.equal(await askAI(p, { ...o, done: t => /Recap:/.test(t) }, fake({ afterLooks: 3, answer: "Recap: done" }).deps), "Recap: done")
  assert.equal(await askAI(p, o, fake({ listenFails: true, afterLooks: 2, answer: "steady" }).deps), "steady", "no channel at all: five equal looks count")
  assert.equal(got.length, 0)
  assert.equal(aiMisses() - before, 2)
  off()
})

test("a 502 on the send is tried once more, on its own thread", async () => {
  const f = fake({ live: true, fail: [1], answer: "ok" })
  assert.equal(await askAI(p, o, f.deps), "ok")
  assert.equal(f.sends(), 2)
})

test("twice no answer: it fails with why; a stop ends at once with no second try", async () => {
  const f = fake({ answer: "never" })
  await assert.rejects(askAI(p, { ...o, limit: 5 }, f.deps), (e: AskError) => /no answer from viaSocket.*twice/.test(e.message))
  assert.equal(f.sends(), 2)
  const g = fake({ answer: "never" })
  let n = 0
  await assert.rejects(askAI(p, { ...o, stop: () => ++n > 2 }, g.deps), (e: AskError) => /stopped/.test(e.message))
  assert.equal(g.sends(), 1)
})

test("a failure on the channel is the answer: no second try", async () => {
  const f = fake({ live: true, error: "model overloaded", answer: "" })
  await assert.rejects(askAI(p, o, f.deps), (e: AskError) => /model overloaded/.test(e.message) && !e.retryable)
  assert.equal(f.sends(), 1)
})

test("an error from an earlier message on the thread is not taken for this one", async () => {
  const f = fake({ earlyError: true, live: true, answer: "mine", usage: { cost: 0.001 } })
  assert.equal(await askAI(p, o, f.deps), "mine")
})

// The live socket (reconnect, renewal, idle, one per workspace): rtlayer.test.ts.

test("a gate refuses new AI work with its reason, and a throwing gate allows", async () => {
  const { askAI, onGate, blocked } = await import("./ai")
  const off = onGate(() => "Out of credits")
  await assert.rejects(askAI({ message: "hi", threadId: "t-gate" } as never, { by: { name: "Chief", kind: "chief" }, what: "Chat" }, { send: async () => { throw new Error("must not send") }, history: async () => ({ messages: [] }), listen: async () => () => {} }), /Out of credits/)
  off()
  const off2 = onGate(() => { throw new Error("boom") })
  assert.equal(blocked(), null)
  off2()
})

test("a model with a fallback goes once to it on a fresh thread when it fails, and the usage names the fallback", async () => {
  const sent: { model?: string; threadId?: string }[] = []
  const f = fake({ live: true, answer: "from terra", usage: { cost: 0.01 }, fail: [1] })
  const send = f.deps.send
  f.deps.send = async p => { sent.push({ model: p.model, threadId: p.threadId }); return send(p) }
  useFallback(q => q.model === "gemini-4-hydrogen" ? { service: "openai", model: "gpt-6.1-terra" } : null)
  const before = aiFallbacks()
  try {
    assert.equal(await askAI({ ...p, service: "gemini", model: "gemini-4-hydrogen" } as never, { ...o, retry: false }, f.deps), "from terra")
    assert.deepEqual(sent.map(x => x.model), ["gemini-4-hydrogen", "gpt-6.1-terra"])
    assert.equal(sent[1].threadId, "chief-t1-fb")
    assert.equal(aiFallbacks(), before + 1)
    // a model with no fallback keeps the old rule: a 502 is retried on the same model
    const g = fake({ live: true, answer: "ok", usage: { cost: 1 }, fail: [1] }), seen: (string | undefined)[] = [], s2 = g.deps.send
    g.deps.send = async q => { seen.push(q.model); return s2(q) }
    assert.equal(await askAI({ ...p, service: "openai", model: "gpt-6.1-terra" } as never, o, g.deps), "ok")
    assert.deepEqual(seen, ["gpt-6.1-terra", "gpt-6.1-terra"])
    // both fail: one plain error naming both, never a third try
    const h = fake({ live: true, answer: "x", fail: [1, 2, 3] })
    await assert.rejects(askAI({ ...p, service: "gemini", model: "gemini-4-hydrogen" } as never, o, h.deps), /gemini-4-hydrogen and then gpt-6.1-terra/)
    assert.equal(h.sends(), 2)
  } finally { useFallback(() => null) }
})

test("a blank answer is not charged, and for a model with a fallback it counts as a failure", async () => {
  const got: UsageEvent[] = [], off = onUsage(e => got.push(e))
  useFallback(q => q.model === "gemini-4-hydrogen" ? { service: "openai", model: "gpt-6.1-terra" } : null)
  try {
    const f = fake({ live: true, answer: "", usage: { cost: 0.0135 } })
    const send = f.deps.send, seen: (string | undefined)[] = []
    f.deps.send = async q => { seen.push(q.model); return send(q) }
    assert.equal(await askAI({ ...p, service: "gemini", model: "gemini-4-hydrogen" } as never, o, f.deps), "") // the fallback is tried once, never a third time
    assert.deepEqual(seen, ["gemini-4-hydrogen", "gpt-6.1-terra"])
    assert.equal(got.length, 0, "no charge for blank answers")
  } finally { useFallback(() => null); off() }
})
