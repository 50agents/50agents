// What the person said in a chat, kept by our server. viaSocket's AI passes the model only about the last 7
// exchanges of a thread word for word and swaps older ones for its own summary, which drops details (21 Nov, probe P8,
// feedback rowkgu1brugs). Our prompt is sent fresh each call and never summarized, so the person's older words go there.
import { db } from "@/server/db"

/** Exchanges viaSocket passes word for word is about 7; older than the latest SEEN are sent again (2 of overlap, on purpose). */
export const SEEN = 5
/** Room in the prompt for the earlier words; the oldest are left out first. */
export const ROOM = 1_500
/** One message's share: a pasted CSV or a long email keeps its start. */
const EACH = 600

/** Keeps one message the person sent (after viaSocket took it). A stopped run's message is taken out by `forgetSaid`. */
export function keepSaid(threadId: string, text: string, runId?: string, at = new Date().toISOString()) {
  db.prepare("INSERT INTO chief_said (thread_id, run_id, text, at) VALUES (?, ?, ?, ?)").run(threadId, runId ?? null, text.trim(), at)
}

/** A stopped message leaves the chat's history, so it leaves here too. */
export function forgetSaid(runId: string) {
  db.prepare("DELETE FROM chief_said WHERE run_id = ?").run(runId)
}

/** A deleted chat takes what the person typed in it along (Undo brings the chat back without it). */
export function forgetChat(threadId: string) {
  db.prepare("DELETE FROM chief_said WHERE thread_id = ?").run(threadId)
}

/** The person's messages in this chat, oldest first. */
const saidIn = (threadId: string) =>
  db.prepare("SELECT text, at FROM chief_said WHERE thread_id = ? ORDER BY at, rowid").all(threadId) as { text: string; at: string }[]

/** The prompt block: the person's words older than what viaSocket passes word for word, newest of those kept first when room runs out. */
export function earlierWords(rows: { text: string; at: string }[], seen = SEEN, room = ROOM): string {
  const older = rows.slice(0, Math.max(0, rows.length - seen))
  if (!older.length) return ""
  const lines: string[] = []
  let used = 0, left = 0
  for (let i = older.length - 1; i >= 0; i--) {
    const t = older[i].text.replace(/\s+\n/g, "\n")
    const one = `- ${older[i].at.slice(0, 16).replace("T", " ")} UTC: ${t.length > EACH ? `${t.slice(0, EACH)} (cut)` : t}`.replace(/\n/g, "\n  ")
    if (used + one.length > room) { left = i + 1; break }
    lines.unshift(one); used += one.length
  }
  return `\n\nThe person's own earlier words in this chat, word for word (older than the messages you can see; card answers included). Trust these over any summary of the chat, and never ask again for a detail given here:\n${left ? `- (${left} earlier message${left === 1 ? "" : "s"} left out)\n` : ""}${lines.join("\n")}`
}

/** The block for this chat, or "" for a short one. */
export const saidState = (threadId: string) => { try { return earlierWords(saidIn(threadId)) } catch (err) { console.error("[chief] said", (err as Error).message); return "" } }

/** What the person said in this run (or, with no run, their latest message in this chat): what a personal fact must come
 *  from (step 7 review, 24 Nov: text from an email or page never becomes a lasting fact about them). */
export function personWords(threadId: string, runId?: string | null): string {
  const r = runId ? db.prepare("SELECT text FROM chief_said WHERE thread_id = ? AND run_id = ? ORDER BY at DESC LIMIT 1").get(threadId, runId) as { text: string } | undefined : undefined
  if (r) return r.text
  const last = db.prepare("SELECT text FROM chief_said WHERE thread_id = ? ORDER BY at DESC, rowid DESC LIMIT 1").get(threadId) as { text: string } | undefined
  return last?.text ?? ""
}
/** Whether a fact is in the person's own words: most of its words (4 letters and up, and numbers) are in what they said. */
export function fromTheirWords(fact: string, words: string): boolean {
  const toks = (v: string) => (v.toLowerCase().replace(/\btwo\b/g, "2").replace(/\bthree\b/g, "3").replace(/\bone\b/g, "1").match(/[a-z]{4,}|\d+/g) ?? [])
  const said = new Set(toks(words)), f = toks(fact).filter(w => !["remember", "that", "like", "likes", "want", "wants", "always", "please"].includes(w))
  if (!f.length || !said.size) return false
  return f.filter(w => said.has(w) || said.has(w.replace(/s$/, "")) || said.has(`${w}s`)).length / f.length >= 0.6
}

/** The person's messages in a chat as our server holds them, oldest first (what `keptMessages` shows). */
export const saidRows = (threadId: string) => saidIn(threadId)

/** The newest message the person sent in each chat: the time a chat last moved when viaSocket no longer lists it. */
export const lastSaid = (threadId: string) =>
  (db.prepare("SELECT at FROM chief_said WHERE thread_id = ? ORDER BY at DESC LIMIT 1").get(threadId) as { at: string } | undefined)?.at ?? null
