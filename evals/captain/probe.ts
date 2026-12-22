// Probe: which model id does viaSocket's AI really run for a requested model? `npx tsx evals/captain/probe.ts openai:gpt-6.1-sol gemini:gemini-4-hydrogen`
import fs from "node:fs"; import os from "node:os"; import path from "node:path"
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "probe-")); process.env.WORKSPACE_ID = "ws-probe-model"; process.env.CREDITS_OFF = "1"
const ai = await import("@/server/ai"); const W = await import("@/server/workspace")
const specs = process.argv.slice(2)
for (const s of specs) {
  const [service, id] = s.split(":"); const t0 = Date.now()
  try {
    let used: string | undefined, cost = 0
    const off = ai.onUsage(e => { used = e.model; cost = Number(e.usage.cost ?? 0) })
    const w = W.legacy()
    const run = () => ai.askAI({ threadId: `probe-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, message: "Reply with the single word: ready", service, model: id } as never, { by: { name: "Captain", kind: "chief" }, what: "Probe", limit: 90_000, retry: false })
    const text = await (w ? W.inWorkspace(w, undefined, run) : run())
    setTimeout(off, 2000)
    console.log(JSON.stringify({ asked: id, ran: used, text: text.slice(0, 40), cost, seconds: (Date.now() - t0) / 1000 }))
  } catch (e) { console.log(JSON.stringify({ asked: id, error: (e as Error).message, seconds: (Date.now() - t0) / 1000 })) }
}
process.exit(0)
