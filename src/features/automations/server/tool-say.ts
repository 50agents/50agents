// What the build says about a tool's key and approval is its real state, never the builder's memory of it (P169 a, piece B live,
// 1 Dec: after the key was kept and the tool approved, Captain still said "The API key and tool approval are still needed", the line
// the builder had written while it waited). The builder's one-line progress is checked against the tool's state now: a line that
// speaks of a key or an approval still needed is replaced by the state in words. Pure, tested in tool-say.test.ts.
import type { KnownTool } from "./plan"

const PENDING = /\b(?:api )?(?:key|approval|approve[ds]?)\b[^.]*\b(?:still|needed|needs?|waiting|waits|pending|missing|not yet|required)\b|\b(?:still|needed|needs?|waiting|waits|pending|missing|not yet|required)\b[^.]*\b(?:api )?(?:key|approval|approve[ds]?)\b/i

/** The state of the given tools in words, and whether every one is ready (kept key when it takes one, and approved). */
export function toolStateWords(tools: KnownTool[], ids: string[]): { ready: boolean; words: string } | null {
  const used = ids.map(id => tools.find(t => t.id === id)).filter((t): t is KnownTool => !!t)
  if (!used.length) return null
  const lacking = used.map(t => ({ t, parts: [...(t.keyed && !t.hasKey ? ["its key (add it on its page)"] : []), ...(!t.live ? ["your approval in Needs you"] : [])] })).filter(x => x.parts.length)
  if (!lacking.length) return { ready: true, words: `${used.map(t => t.name).join(" and ")} ${used.length > 1 ? "are" : "is"} ready: ${used.some(t => t.keyed) ? "the key is kept and " : ""}approved.` }
  return { ready: false, words: lacking.map(x => `${x.t.name} still needs ${x.parts.join(" and ")}.`).join(" ") }
}

/** One progress line from the builder: unchanged unless it speaks of a key or an approval still needed, then the tools' state now. */
export function stateSay(say: string, tools: KnownTool[], ids: string[]): string {
  if (!PENDING.test(say)) return say
  const s = toolStateWords(tools, ids)
  return s ? s.words : say
}
