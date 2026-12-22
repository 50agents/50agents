// The features the server loaded, so one feature can gather what the others lend (Chief collects tools and prompts).
// One feature's error never breaks the others: its tools or prompt line are left out and the error is logged.
import type { AiTool } from "viasocket-apps"
import type { Feature } from "./feature"
import { CHIEF } from "@/lib/product"

export const features: (Feature & { id: string })[] = []

/** viaSocket takes at most 20 tools per AI call. */
export const TOOL_LIMIT = 20

export const allTools = (): AiTool[] => features.flatMap(f => {
  try { return f.tools?.() ?? [] } catch (err) { console.error(`[${f.id}] tools() failed; left out`, err); return [] }
})

export const allPrompts = async (chat?: string) => (await Promise.all(features.map(async f => {
  try { return f.prompt ? await f.prompt(chat) : "" } catch (err) { console.error(`[${f.id}] prompt() failed; left out`, err); return "" }
}))).filter(Boolean).join("\n\n")

/** Each feature's `live` line, in the registry's order (see `Feature.live`). */
export const allLive = async () => (await Promise.all(features.map(async f => {
  try { return f.live ? await f.live() : "" } catch (err) { console.error(`[${f.id}] live() failed; left out`, err); return "" }
}))).filter(Boolean)

/** The lines as "This message" lists them, for a caller that has no other live lines (Tasks' later asks). */
export const liveBlock = (lines: string[]) => lines.length ? `\n\nThis message:${lines.map(l => `\n- ${l}`).join("")}` : ""

/** viaSocket refuses a prompt over 50,000 characters (23 Nov, D302): health warns well before, at this size. */
export const PROMPT_WARN = 40_000
const DAY = 24 * 60 * 60_000
let biggest = { n: 0, at: 0 }
/** Captain notes each prompt it builds, before any cut; the biggest of the last day is what health reads. */
export function notePrompt(n: number, now = Date.now()) { if (n >= biggest.n || now - biggest.at > DAY) biggest = { n, at: now } }
export const biggestPrompt = (now = Date.now()) => now - biggest.at > DAY ? 0 : biggest.n

/** What the health check flags: too many tools for one AI call, two tools with one name, or Captain's prompt near viaSocket's limit. */
/** What Captain actually sends per call (its toolbox: core tools, find_action, use_tool), registered by Captain; every lent tool when none is. */
let sentOf: ((lent: AiTool[]) => AiTool[]) | null = null
export const registerSent = (fn: (lent: AiTool[]) => AiTool[]) => { sentOf = fn }
export function toolWarnings(): string[] {
  const lent = allTools(), names = lent.map(t => t.name)
  const sent = sentOf ? sentOf(lent) : lent
  return [
    ...(sent.length > TOOL_LIMIT ? [`${sent.length} tools sent to ${CHIEF} in one call; viaSocket takes ${TOOL_LIMIT}`] : []),
    ...[...new Set(names.filter((n, i) => names.indexOf(n) !== i))].map(n => `two tools named ${n}`),
    ...(biggestPrompt() > PROMPT_WARN ? [`${CHIEF}'s prompt reached ${biggestPrompt().toLocaleString("en-US")} characters in the last day (warn at ${PROMPT_WARN.toLocaleString("en-US")}; viaSocket refuses over 50,000): trim the features' prompts`] : []),
  ]
}
