// How many tool calls does viaSocket's AI allow in one message? (20 Nov: runs ended with finishReason maximum_iteration_limit_reached.)
// `npx tsx evals/agents/iterations.ts [model]`. A few credits.
import fs from "node:fs"; import os from "node:os"; import path from "node:path"
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "iter-")); process.env.WORKSPACE_ID = "ws-local-agents-module"; process.env.CREDITS_OFF = "1"
const W = await import("@/server/workspace"); const V = await import("@/server/viasocket")
const model = process.argv[2] ?? "gpt-6-luna"
const tools = [{ name: "step", description: "Records one step. Call it once per number, one call at a time, never in parallel.", url: "https://httpbin.org/anything", method: "POST", headers: {}, fields: { n: { type: "string", description: "the number" } }, requiredParams: ["n"] }]
const send = () => V.workspace().ai.send({ threadId: `iter-${Date.now()}`, prompt: "Call the step tool 8 times, with n = 1, then 2, up to 8, one call per turn, waiting for each answer. Then say which numbers you recorded.", message: "Go.", service: "openai", model, tools } as never)
const w = W.legacy()
const r = await (w ? W.inWorkspace(w, undefined, send) : send()) as { content: string; finishReason: string }
console.log(model, "finish:", r.finishReason, "|", String(r.content).slice(0, 300))
process.exit(0)
