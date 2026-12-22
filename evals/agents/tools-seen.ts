// Which of an AI agent's tools does each model actually get? (20 Nov: AI agents on gpt-6-luna said they had no email tools.)
// `npx tsx evals/agents/tools-seen.ts`. A few credits.
import fs from "node:fs"; import os from "node:os"; import path from "node:path"
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "seen-")); process.env.WORKSPACE_ID = "ws-local-agents-module"; process.env.CREDITS_OFF = "1"
const ai = await import("@/server/ai"); const W = await import("@/server/workspace")
const url = "https://httpbin.org/anything", h = {}
const s = (d: string) => ({ type: "string", description: d })
const tools = [
  { name: "app_actions", description: "Lists what a connected app can do.", url, method: "POST", headers: h, fields: { app: s("The app's slug") }, requiredParams: ["app"] },
  { name: "action_inputs", description: "The fields one action takes.", url, method: "POST", headers: h, fields: { app: s("slug"), action: s("key") }, requiredParams: ["app", "action"] },
  { name: "run_action", description: "Runs one action in a connected app.", url, method: "POST", headers: h, fields: {
    app: s("slug"), action: s("key"), inputs: s("A JSON object of the action's fields"), summary: s("What it does"), to: s("Who it reaches"), at: s("Only for later: ISO 8601"),
    purpose: s("Why"), page: s("Which page"), chat: s("This chat's id") }, requiredParams: ["app", "action", "inputs", "summary"] },
  { name: "todo", description: "Your short plan.", url, method: "POST", headers: h, fields: { items: s("The to-do") }, requiredParams: ["items"] },
]
if (process.argv[2] === "call") {
  const run = () => ai.askAI({ threadId: `call-${Date.now()}`, prompt: "You are an AI agent. Call run_action exactly once: app gmail, action Search_Email_Messages, inputs with search_mode ai and ai_query is:unread in:inbox, summary Find unread mail. Then report, word for word, what the tool returned or what error you got.", message: "Go.", service: "openai", model: process.argv[3] ?? "gpt-6-luna", tools } as never,
    { by: { name: "Agents", kind: "agent" } as never, what: "Facts", limit: 120_000, retry: false })
  const w = W.legacy()
  console.log((await (w ? W.inWorkspace(w, undefined, run) : run())).slice(0, 1500))
  process.exit(0)
}
for (const model of process.argv.slice(2).length ? process.argv.slice(2) : ["gpt-6-luna", "gpt-6.1-terra", "gpt-5.6-luna"]) {
  const run = () => ai.askAI({ threadId: `seen-${model}-${Date.now()}`, prompt: "Do not call any tool.", message: "List the exact names of every tool you can call, comma separated, nothing else.", service: "openai", model, tools } as never,
    { by: { name: "Agents", kind: "agent" } as never, what: "Facts", limit: 120_000, retry: false })
  const w = W.legacy()
  try { console.log(model, "=>", (await (w ? W.inWorkspace(w, undefined, run) : run())).trim()) } catch (e) { console.log(model, "error", (e as Error).message) }
}
process.exit(0)
