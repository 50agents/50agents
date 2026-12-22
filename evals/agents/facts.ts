// Harness facts 2 and 3 (agents-harness.md, build plan): does a repeated long system prompt come back as cached input, and does
// gpt-5.6-luna call a tool over rtlayer and run as itself? `npx tsx evals/agents/facts.ts`. Costs a few credits.
import fs from "node:fs"; import os from "node:os"; import path from "node:path"
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "facts-")); process.env.WORKSPACE_ID = "ws-local-agents-module"; process.env.CREDITS_OFF = "1"
const ai = await import("@/server/ai"); const W = await import("@/server/workspace")
// a stable ~2,500-token system prompt (caching needs about 1,024 tokens or more at the start)
const rules = Array.from({ length: 60 }, (_, i) => `Rule ${i + 1}: when a customer email mentions topic ${i + 1}, check the record, keep the reply short and plain, and never promise a date you cannot keep.`).join("\n")
const prompt = `You are a careful AI agent for a small business. Follow these rules.\n${rules}\nAnswer in one short sentence.`
async function ask(label: string, p: Record<string, unknown>) {
  let usage: unknown, model: string | undefined
  const off = ai.onUsage(e => { usage = e.usage; model = e.model })
  const t0 = Date.now()
  const run = () => ai.askAI({ threadId: `facts-${label}-${Date.now()}`, ...p }  as never, { by: { name: "Agents", kind: "agent" } as never, what: "Facts", limit: 120_000, retry: false })
  const w = W.legacy()
  try {
    const text = await (w ? W.inWorkspace(w, undefined, run) : run())
    await new Promise(r => setTimeout(r, 1500)); off()
    console.log(JSON.stringify({ label, ran: model, seconds: (Date.now() - t0) / 1000, text: text.slice(0, 120), usage }))
  } catch (e) { off(); console.log(JSON.stringify({ label, error: (e as Error).message })) }
}
const only = process.argv[2]
if (only === "more") {
  const same = { prompt, message: "A customer asks about topic 7. What do you do?", service: "openai", model: "gpt-6-luna" }
  await ask("same-a", same); await ask("same-b", same)
  const thread = `facts-thread-${Date.now()}`
  await ask("thread-1", { ...same, threadId: thread }); await ask("thread-2", { ...same, message: "And topic 9?", threadId: thread })
  process.exit(0)
}
await ask("cache-1", { prompt, message: "A customer asks about topic 7. What do you do?", service: "openai", model: "gpt-6-luna" })
await ask("cache-2", { prompt, message: "A customer asks about topic 12. What do you do?", service: "openai", model: "gpt-6-luna" })
await ask("luna56-tool", {
  prompt: "Use the echo tool once with the word 'hello', then say what it returned.", message: "Go.", service: "openai", model: "gpt-5.6-luna",
  tools: [{ name: "echo", description: "Echoes the word back. Call it once.", url: "https://httpbin.org/anything", method: "POST", headers: {}, fields: { word: { type: "string", description: "the word" } }, requiredParams: ["word"] }],
})
process.exit(0)
