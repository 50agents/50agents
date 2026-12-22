// Reproduce an AI agent's run from here against the hosted app's real tools in new space, then read the AI's thread
// (tool calls included) from viaSocket. `npx tsx evals/agents/repro.ts <agent id> [model]`. A read in Gmail at most.
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { createHmac } from "node:crypto"
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "repro-")); process.env.WORKSPACE_ID = "ws-local-agents-module"; process.env.CREDITS_OFF = "1"
process.loadEnvFile(".env")
const ai = await import("@/server/ai"); const W = await import("@/server/workspace"); const V = await import("@/server/viasocket"); const C = await import("@/features/agents/server/harness/core")
const [agent, model = "gpt-6-luna"] = process.argv.slice(2)
const wsId = "w-10001", sign = createHmac("sha256", process.env.VIASOCKET_EMBED_SECRET!).update(`50agents:hooks:${wsId}`).digest("base64url").slice(0, 32)
const via = process.argv.includes("proxy") ? "agents/t/" : ""
const base = `${process.env.PUBLIC_URL ?? "http://localhost:5300"}/hooks/${via}tasks/a/${agent}`, headers = { "x-50agents-hook": `${wsId}.${sign}` }
const s = (d: string) => ({ type: "string", description: d })
const tools = [
  { name: "app_actions", description: "Lists what a connected app can do (its actions, each with its key) and whether each asks the person first. Call it before running anything in an app.", url: `${base}/app_actions`, method: "POST", headers, fields: { app: s("The app's slug, e.g. gmail") }, requiredParams: ["app"] },
  { name: "action_inputs", description: "The fields one action takes, as a JSON Schema, with which are required. Call it before run_action.", url: `${base}/action_inputs`, method: "POST", headers, fields: { app: s("The app's slug"), action: s("The action's key, exactly as app_actions lists it") }, requiredParams: ["app", "action"] },
  { name: "run_action", description: "Runs one action in a connected app, now or at a set time. Reading runs at once and returns the result; anything that changes something waits for the person's approval (it returns a widget to show).", url: `${base}/run_action`, method: "POST", headers, fields: {
    app: s("The app's slug"), action: s("The action's key, exactly as app_actions lists it"), inputs: s("A JSON object of the action's fields, keys exactly as action_inputs gives them"),
    summary: s("What it does, in a few plain words, for the card and the receipt: Email Ravi the March quote"), to: s("Who it reaches, if anyone: an email address, a channel"),
    at: s("Only for later: when to run it, ISO 8601 with offset"), purpose: s("What the person needs it for, one line: Ravi asked for the March quote"),
    page: s("For a long list a read returned: which page of it to show (2, 3…), as its answer's next says"), chat: s("This chat's id, when your instructions give it") }, requiredParams: ["app", "action", "inputs", "summary"] },
]
const prompt = C.CORE + C.agentLayer({ name: "Replay summary", job: "Every weekday at 9, read unread Gmail messages and email a concise summary to the owner.", apps: ["gmail"] },
  "## Your instructions\nEvery weekday at 9:00 in the workspace time zone, read unread Gmail messages and prepare a concise, accurate summary, highlighting important messages and any requested actions. Email the summary to the owner.")
const message = C.runLayer({ now: "Friday 20 November, 14:10", why: "You were just built. Do your job once now, so the person sees you work.", handled: [], record: "" })
const threadId = `repro-${Date.now()}`
if (process.argv.includes("sync")) {
  const send = () => V.workspace().ai.send({ threadId, prompt, message, service: "openai", model, tools } as never)
  const w0 = W.legacy()
  const r = await (w0 ? W.inWorkspace(w0, undefined, send) : send())
  fs.writeFileSync("/private/tmp/claude-501/-Users-samarora-Developer-Projects-viaSocket/462b3f75-4c6a-4e3b-9f68-8a0fe4c21e65/scratchpad/repro-sync.json", JSON.stringify(r, null, 1))
  console.log(JSON.stringify(r).slice(0, 6000))
  process.exit(0)
}
const run = () => ai.askAI({ threadId, prompt, message, service: "openai", model, tools } as never, { by: { name: "Agents", kind: "agent" } as never, what: "Facts", limit: 240_000, retry: false })
const w = W.legacy()
const text = await (w ? W.inWorkspace(w, undefined, run) : run())
console.log("ANSWER:\n" + text.slice(0, 1200))
const h = await (w ? W.inWorkspace(w, undefined, () => V.workspace().ai.history(threadId)) : V.workspace().ai.history(threadId))
fs.writeFileSync(`/private/tmp/claude-501/-Users-samarora-Developer-Projects-viaSocket/462b3f75-4c6a-4e3b-9f68-8a0fe4c21e65/scratchpad/repro-history.json`, JSON.stringify(h, null, 1))
console.log("\nHISTORY:", JSON.stringify(h).slice(0, 4000))
process.exit(0)
