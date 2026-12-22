// Past chats from our own rows (P117, 26 Nov). viaSocket lists at most 3,350 threads for a workspace, shared with
// automation, Care and test threads, so older chats fell out of the list and their history can be gone too. `chief_thread`
// says which chats are this person's; viaSocket's list only adds titles and times, which are saved the first time we see them.
// D339 (26 Nov): our store keeps every chat whole (the person's words and Captain's replies); viaSocket's thread is the model's
// working memory, and its history is read only while it still holds the chat (and copied into our store then).
import { db } from "@/server/db"
import { WHO, whoArgs } from "./access"
import { lastSaid, saidRows } from "./said"

export type Remote = { threadId: string; title: string | null; updatedAt: string }
export type Chat = { id: string; title: string | null; at: string }

/** The person's first kept message cut to 60 characters at a word. */
const cut = (text: string) => {
  const t = text.replace(/\s+/g, " ").trim()
  if (t.length <= 60) return t
  const head = t.slice(0, 60), sp = head.lastIndexOf(" ")
  return (sp > 20 ? head.slice(0, sp) : head).trim()
}

/** This person's visible chats, newest first. `remote` is viaSocket's list, or null when it could not be read. */
export function listChats(remote: Remote[] | null): Chat[] {
  const listed = new Map((remote ?? []).map(t => [t.threadId, t]))
  const rows = db.prepare(`SELECT t.thread_id AS id, t.at AS at, m.title AS title, m.last_at AS last_at FROM chief_thread t
    LEFT JOIN chief_thread_meta m ON m.thread_id = t.thread_id
    WHERE ${WHO.replaceAll("person", "t.person")} AND t.thread_id NOT IN (SELECT thread_id FROM chief_hidden)`).all(...whoArgs()) as { id: string; at: string; title: string | null; last_at: string | null }[]
  const save = db.prepare("INSERT INTO chief_thread_meta (thread_id, title, last_at) VALUES (?, ?, ?) ON CONFLICT(thread_id) DO UPDATE SET title = excluded.title, last_at = excluded.last_at")
  const out: Chat[] = []
  for (const r of rows) {
    const t = listed.get(r.id)
    if (t) {
      if (t.title !== r.title || t.updatedAt !== r.last_at) save.run(r.id, t.title, t.updatedAt)
      out.push({ id: r.id, title: t.title, at: t.updatedAt })
      continue
    }
    // listed only with a title or a kept message: an untitled, empty row (a chat from before 21 Nov, when chief_said began,
    // or a claimed chat whose first send never went) is worse than none (manager, 26 Nov)
    const said = saidRows(r.id), replied = lastReply(r.id)
    if (!r.title && !said.length && !replied) continue
    const newest = [lastSaid(r.id), replied].filter((x): x is string => !!x).sort().at(-1)
    out.push({ id: r.id, title: r.title ?? (said.length ? cut(said[0].text) : null), at: r.last_at ?? newest ?? r.at })
  }
  return out.sort((a, b) => String(b.at).localeCompare(String(a.at)))
}

/** A chat counts as dropped by viaSocket only once it has been still this long: a new chat's first answer can lag. */
export const GONE_AFTER_MS = 60 * 60_000
/** When the chat last moved, as our server knows it. */
export const lastMoved = (threadId: string) => {
  const m = db.prepare("SELECT m.last_at AS last_at, t.at AS at FROM chief_thread t LEFT JOIN chief_thread_meta m ON m.thread_id = t.thread_id WHERE t.thread_id = ?").get(threadId) as { last_at: string | null; at: string } | undefined
  return [m?.last_at, lastSaid(threadId), lastReply(threadId), m?.at].filter((x): x is string => !!x).sort().at(-1) ?? null
}
/** Whether viaSocket has dropped this chat: it holds nothing for it, and the chat has been still over GONE_AFTER_MS. */
export const droppedByViaSocket = (threadId: string, viaSocketCount: number, now = Date.now()) => {
  if (viaSocketCount > 0) return false
  const at = lastMoved(threadId)
  return !!at && now - new Date(at).getTime() > GONE_AFTER_MS
}

/** Captain's final reply kept by our server (D339, P117 part 3): written when the answer lands (`watchCost`) and copied from
 *  viaSocket's history whenever a chat it still holds is opened, so a chat stays whole after viaSocket drops it. One row per
 *  answer (its message id); the first copy wins. The ledger block is already stripped. */
export function keepReply(threadId: string, messageId: string | null, content: string, at = new Date().toISOString()) {
  if (!content.trim()) return
  db.prepare("INSERT OR IGNORE INTO chief_message (thread_id, message_id, role, content, at) VALUES (?, ?, 'assistant', ?, ?)").run(threadId, messageId, content, at)
}
/** Copies the replies viaSocket still shows for a chat into our store (one transaction; already kept ones are skipped). */
export function keepReplies(threadId: string, messages: { role: string; content: string; messageId?: string; at: string }[]) {
  const replies = messages.filter(m => m.role === "assistant" && m.messageId && String(m.content ?? "").trim())
  if (!replies.length) return
  db.exec("BEGIN")
  try { for (const m of replies) keepReply(threadId, m.messageId!, String(m.content), String(m.at)); db.exec("COMMIT") } catch (err) { db.exec("ROLLBACK"); throw err }
}
/** A deleted chat takes its kept replies along (Undo brings the chat back without them, as with the person's words). */
export function forgetReplies(threadId: string) { db.prepare("DELETE FROM chief_message WHERE thread_id = ?").run(threadId) }
const repliesOf = (threadId: string) =>
  db.prepare("SELECT message_id, content, at FROM chief_message WHERE thread_id = ? AND (message_id IS NULL OR message_id NOT IN (SELECT message_id FROM chief_stopped WHERE thread_id = ? AND message_id IS NOT NULL)) ORDER BY at, rowid").all(threadId, threadId) as { message_id: string | null; content: string; at: string }[]
const lastReply = (threadId: string) =>
  (db.prepare("SELECT at FROM chief_message WHERE thread_id = ? ORDER BY at DESC LIMIT 1").get(threadId) as { at: string } | undefined)?.at ?? null

/** What our server holds for a chat, oldest first: the person's messages (`chief_said`) and Captain's replies (`chief_message`). */
export const keptMessages = (threadId: string): { role: "user" | "assistant"; content: string; at: string; messageId?: string }[] =>
  [...saidRows(threadId).map(r => ({ role: "user" as const, content: r.text, at: r.at })),
   ...repliesOf(threadId).map(r => ({ role: "assistant" as const, content: r.content, at: r.at, ...(r.message_id ? { messageId: r.message_id } : {}) }))]
    .sort((a, b) => String(a.at).localeCompare(String(b.at)))
