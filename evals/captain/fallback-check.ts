// Check: Captain answers on its model; with the primary forced to fail (the network answers 503 to any send naming it),
// the same turn goes to the fallback once, and the answer reports gpt-6.1-terra. Run: `npx tsx evals/captain/fallback-check.ts`
import fs from "node:fs"; import os from "node:os"; import path from "node:path"
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "fbcheck-")); process.env.WORKSPACE_ID = "ws-fallback-check"; process.env.CREDITS_OFF = "1"
const W = await import("@/server/workspace"), ai = await import("@/server/ai")
const { MODEL, SERVICE } = await import("@/features/chief/prompt")
await import("@/features/chief/server") // registers the fallback
const real = globalThis.fetch; let force = false, forced = 0
globalThis.fetch = (async (u: RequestInfo | URL, init?: RequestInit) => {
  if (force && init?.method === "POST" && typeof init.body === "string" && init.body.includes(`"${MODEL}"`)) { forced++; return new Response('{"error":"unavailable"}', { status: 503 }) }
  return real(u, init)
}) as typeof fetch
const w = W.legacy()
async function turn(label: string) {
  let ran: string | undefined; const off = ai.onUsage(e => { ran = e.model })
  const t0 = Date.now()
  const text = await W.inWorkspace(w, undefined, () => ai.askAI({ threadId: `chief-fbcheck-${label}-${Date.now()}`, message: "In one short sentence: what can you do for a small business?", prompt: "You are Captain, the main AI of a 50agents workspace. Answer in one plain sentence.", service: SERVICE, model: MODEL } as never, { by: { name: "Captain", kind: "chief" }, what: "Chat", limit: 90_000, retry: false }))
  await new Promise(r => setTimeout(r, 2000)); off()
  console.log(JSON.stringify({ label, ran, seconds: (Date.now() - t0) / 1000, text: text.slice(0, 120), forced, fallbacks: ai.aiFallbacks() }))
}
await turn("normal"); force = true; await turn("primary-forced-to-fail")
process.exit(0)
