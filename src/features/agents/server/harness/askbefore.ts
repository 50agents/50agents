// D300 ("what the users say is the final version and decision. If they have not said anything then we can use
// what we have set"). D268's defaults let an AI agent do two things without a card: send to the person's own address, and
// change things in the person's own apps (drafts, labels, rows). When the person asks for an OK before either, the agent keeps
// it in `config.askBefore` (versioned, so Undo brings the old rule back) and Tasks' gate asks before it, every time. A Settings
// "stop asking" the person taps later still wins: that is their word too.
export type AskBefore = "sends" | "changes"
const ALL: AskBefore[] = ["sends", "changes"]

/** What the person asked an OK before, from Captain's or the chat's words: "sends", "changes", "both", or "none" (empty). */
export function cleanAskBefore(v: unknown): AskBefore[] {
  const words = (Array.isArray(v) ? v.map(String) : String(v ?? "").split(/[,|\s]+/)).map(w => w.trim().toLowerCase()).filter(Boolean)
  if (words.includes("both") || words.includes("all")) return [...ALL]
  return ALL.filter(k => words.some(w => w.startsWith(k.slice(0, 4))))
}
export const askBeforeOf = (a: { config?: Record<string, unknown> | null }) => cleanAskBefore(a.config?.askBefore)

/** A8: what an unanswered card of an unattended run does after NO_ANSWER_HOURS: "skip" (the default; closed as skipped, never approved, never sent) or "wait" (stays open). */
export type IfNoAnswer = "skip" | "wait"
export const ifNoAnswerOf = (a: { config?: Record<string, unknown> | null }): IfNoAnswer => (a.config?.ifNoAnswer === "wait" ? "wait" : "skip")

/** Setup's two lines for an AI agent, with what the person asked to approve moved from "on its own" to "asks you first". */
export function factsFor(ask: AskBefore[]) {
  const changes = ask.includes("changes"), sends = ask.includes("sends")
  const alone = ["Reading", !changes && "changes in your own apps (drafts, labels, rows, pages)", !sends && "sends to you"].filter(Boolean) as string[]
  const asks = [changes && "Every change in your apps", sends && "sends to you", "messages to anyone else", "deletes, money and access"].filter(Boolean) as string[]
  const words = (l: string[]) => (l.length > 1 ? `${l.slice(0, -1).join(", ")} and ${l.at(-1)}` : l[0])
  return { alone: words(alone), asks: words(asks).replace(/^./, c => c.toUpperCase()) }
}
/** The plan card's short "On its own" line. */
export const aloneShort = (ask: AskBefore[]) => ["reads", !ask.includes("changes") && "saves drafts, labels", !ask.includes("sends") && "emails you"].filter(Boolean).join(", ")
