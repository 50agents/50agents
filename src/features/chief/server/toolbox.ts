// Captain's toolbox (Captain plan step 4): viaSocket takes 20 tools per call and the list can't change mid-answer, so
// Captain always gets its core tools plus one fixed `use_tool`, and every other tool is listed in its prompt (the way a
// skill file lists what it can load). `use_tool` runs the named tool through the tool's own address, with the same hook,
// chat and run headers viaSocket would send, so the hook gate, Stop, Activity and the eval's log all see the real call.
import type { AiTool } from "viasocket-apps"
import { tool } from "@/server/tools"
import { RUN_HEADER } from "@/server/runs"
import { PORT } from "@/server/env"
import { answerOf, rank, type Action } from "@/features/agents/server/harness/find" // the AI agents' word match (H3), pure

/** Always sent: what most chats use (counted over the full eval, 22 Nov), plus ask_person, the only way to a yes. */
export const CORE = new Set(["find_apps", "list_connections", "run_action", "draft_agent", "build_app", "ask_person", "remember", "look_up"])

/** find_action (step 4): Tasks' app_actions and action_inputs in one call, so Captain finds an action and its fields at once. Both stay under More tools to browse. */
export const FIND_ACTION = "find_action"
export const findActionTool = (): AiTool => tool("chief", FIND_ACTION,
  "Finds the action to use in a connected app and gives its fields, the app's tips and the closest other actions, in one call. Call it before run_action; call it again with action set to a key from others if the first is not right. Several needed at once (another app, or the next step, like listing a sheet's tabs then adding a row): put the rest in also, and all come back in this one answer.",
  { app: { type: "string", description: "The app's slug, e.g. gmail" }, what: { type: "string", description: "What you want to do, in a few words: search unread email, reply to a thread, add a row" },
    action: { type: "string", description: "Only to pick a known action: its key, exactly as others listed it" },
    also: { type: "string", description: "Up to 3 more as a JSON array of {app, what, action?}, found at the same time" } }, ["app", "what"])

/** C5 (27 Nov): find_action's `also`, up to ALSO_MAX more lookups found at once, so independent pieces and a chain's next
 *  step (a sheet's tabs, then its row) cost one round, not one each. Malformed items are skipped, never guessed. */
export const ALSO_MAX = 3
export function alsoOf(v: unknown): { app?: unknown; what?: unknown; action?: unknown }[] {
  let a: unknown = v
  if (typeof v === "string") { try { a = JSON.parse(v) } catch { return [] } }
  if (!Array.isArray(a)) return []
  return a.filter((x): x is Record<string, unknown> => !!x && typeof x === "object" && typeof (x as { app?: unknown }).app === "string").slice(0, ALSO_MAX)
    .map(x => ({ app: x.app, what: x.what, action: x.action }))
}

/** find_action with its `also`: the first answer as before, plus `also` (one answer each), all fetched together. */
export async function findActions(lent: AiTool[], body: { app?: unknown; what?: unknown; action?: unknown; also?: unknown }, headers: Record<string, string | undefined>, call: typeof fetch = fetch) {
  const more = alsoOf(body.also)
  const [first, ...rest] = await Promise.all([findAction(lent, body, headers, call), ...more.map(m => findAction(lent, m, headers, call))])
  return rest.length ? { ...first, also: rest } : first
}

/** The toolbox for one call (Captain's chat and Tasks' later asks): the tools to send, at most 20, and the "More tools" list for the prompt. */
export function toolboxFor(lent: AiTool[]) {
  const { core, more } = split(lent)
  const tools = [...core, ...(core.some(t => t.name === "run_action") ? [findActionTool()] : []), ...(more.length ? [useTool()] : [])]
  return { tools, list: moreTools(more) }
}

/** One call: the app's actions (Tasks' app_actions), the best match for `what` (or `action`), and its fields (action_inputs). */
export async function findAction(lent: AiTool[], body: { app?: unknown; what?: unknown; action?: unknown }, headers: Record<string, string | undefined>, call: typeof fetch = fetch) {
  const app = String(body.app ?? "").trim()
  if (!app) return { ok: false, error: "Give app, the app's slug." }
  const list = await runTool(lent, { name: "app_actions", input: { app } }, headers, call, FIND_ACTION) as { actions?: Action[]; tips?: string[]; connected?: boolean; error?: string }
  const actions = list.actions ?? []
  const asked = body.action ? actions.find(a => a.key === String(body.action)) : undefined
  const ranked = asked ? [asked, ...actions.filter(a => a !== asked)] : rank(actions, String(body.what ?? ""))
  const chosen = ranked[0]
  const inputs = chosen && !list.error ? await runTool(lent, { name: "action_inputs", input: { app, action: chosen.key } }, headers, call, FIND_ACTION) as { inputs?: unknown; tips?: string[]; error?: string } : null
  const a = answerOf(app, list, chosen, inputs, ranked.slice(1, 6)) as Record<string, unknown>
  if (list.connected === false) a.connected = false // the person still has to connect it: show its connect widget
  return a.ok ? { ...a, next: `run_action "${chosen!.key}" with these fields; wrong action: find_action with one of others.` } : a
}

export const USE_TOOL = "use_tool"
export const useTool = (): AiTool => tool("chief", USE_TOOL,
  "Use one of the tools listed under \"More tools\" in your instructions. Give its name and its fields as a JSON object. Its answer comes back as that tool's own answer.",
  { name: { type: "string", description: "The tool's name, exactly as listed under More tools" }, input: { type: "string", description: "The tool's fields as a JSON object, for example {\"agent\": \"Lead follow-up\"}" } },
  ["name", "input"])

/** The tools Captain gets in the call, and the rest, listed in its prompt. */
export function split(lent: AiTool[]) {
  const core = lent.filter(t => CORE.has(t.name)), more = lent.filter(t => !CORE.has(t.name))
  return { core, more }
}

type Field = { type?: string; description?: string; enum?: unknown[] }
/** A tool's first clause for the "More tools" list: up to the first sentence end, bracket, colon or ", only", at most 90 characters (on a word). */
export const firstClause = (d: string) => {
  let one = d.trim().split(/[.!?](?:\s|$)| \(|: |, only /)[0].trim()
  if (one.length > 90) one = one.slice(0, 91).replace(/[\s,;]+\S*$/, "")
  return one.replace(/[\s,;]+$/, "")
}
/** One tool in full: what it does and every field, as its module wrote them. use_tool answers with it when Captain calls without the fields. */
export function fullTool(t: AiTool) {
  const fields = Object.entries((t.fields ?? {}) as Record<string, Field>).map(([k, f]) => `${k}${(t.requiredParams ?? []).includes(k) ? " (required)" : ""}${f?.description ? `: ${f.description}` : ""}${f?.enum ? ` (one of ${f.enum.join(", ")})` : ""}`)
  return { name: t.name, does: t.description, fields }
}
/**
 * The "More tools" section: one short line per tool (what it does, its field names, * for required). viaSocket refuses a
 * prompt over 50,000 characters (probed 23 Nov: "prompt length must be less than or equal to 50000"), and the full text of
 * every tool pushed big workspaces over it (live 502, 23 Nov). The full text comes back from use_tool when it is needed.
 */
export function moreTools(more: AiTool[]): string {
  if (!more.length) return ""
  const one = (t: AiTool) => `- ${t.name}: ${firstClause(t.description)}. Fields: ${Object.keys(t.fields ?? {}).map(k => `${k}${(t.requiredParams ?? []).includes(k) ? "*" : ""}`).join(", ") || "none"}.`
  return `\n\nMore tools (call through use_tool with name and fields as JSON; * required; use_tool with input {} returns a tool's full description and fields):\n${more.map(one).join("\n")}`
}

/**
 * Runs `name` for Captain: checks it is a tool Captain was lent (never a model-written address, P70) and its required
 * fields, then calls it at its own address with the headers this call came with. `call` is the fetch (a stand-in in tests).
 */
export async function runTool(lent: AiTool[], body: { name?: unknown; input?: unknown }, headers: Record<string, string | undefined>, call: typeof fetch = fetch, via?: string) {
  const name = String(body.name ?? "").trim()
  const t = lent.find(x => x.name === name && x.name !== USE_TOOL)
  if (!t) return { ok: false, error: `There is no tool called "${name}". The tools you can use this way are: ${lent.filter(x => !CORE.has(x.name)).map(x => x.name).join(", ")}.` }
  let input: Record<string, unknown>
  try { input = typeof body.input === "string" ? (body.input.trim() ? JSON.parse(body.input) : {}) : (body.input as Record<string, unknown>) ?? {} }
  catch { return { ok: false, error: `input must be a JSON object of ${name}'s fields.` } }
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, error: `input must be a JSON object of ${name}'s fields.` }
  const missing = (t.requiredParams ?? []).filter(k => input[k] === undefined || input[k] === null || input[k] === "")
  if (missing.length) return { ok: false, error: `${name} needs ${missing.join(", ")}. Call use_tool again with them in input.`, tool: fullTool(t) }
  const pass: Record<string, string> = { "content-type": "application/json", ...(t.headers as Record<string, string> ?? {}) }
  for (const h of ["x-50agents-hook", "x-50agents-chat", RUN_HEADER]) { const v = headers[h]; if (v) pass[h] = v }
  if (via) pass["x-50agents-via"] = via // a call find_action makes inside itself: the eval counts find_action once
  // our own tools are called on this server (127.0.0.1), as Agents' step proxy does: never out over the internet and back
  const hook = t.url.indexOf("/hooks/")
  const url = hook >= 0 ? `http://127.0.0.1:${process.env.PORT || PORT}${t.url.slice(hook)}` : t.url
  const r = await call(url, { method: t.method ?? "POST", headers: pass, body: JSON.stringify(input), signal: AbortSignal.timeout(170_000) })
  const answer = await r.json().catch(async () => ({ ok: false, error: `${name} answered ${r.status} with no JSON.` }))
  return answer
}
