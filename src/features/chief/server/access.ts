// Who may see which Captain chat (D202: chats are private to each person; P78, 22 Nov).
// `chief_thread` holds every chat this server made and who made it. Two holes closed here:
// - a chat id with no row was open to anyone. Ids are made in the browser, so a brand new chat has no row until its
//   first send; but viaSocket also holds chats this server never made (local runs share new space's viaSocket user,
//   D278), and any member who knew such an id could read it and claim it. Now an id with no row opens only while
//   viaSocket has no history for it, which is what a new chat is.
// - a chat with no person (made before sign-in, 13 Nov) showed to every member. Now only the workspace's Owner sees it.
import { db } from "@/server/db"
import { authDb, person, ws } from "@/server/workspace"
import { workspace } from "@/server/viasocket"

const me = () => person()?.id ?? null
/** Chats with no person: the Owner's. A call with no one signed in (boot, a script) sees them too. */
const seesUnowned = () => { const p = person(); return !p || p.role === "Owner" ? 1 : 0 }
/** The SQL condition on `chief_thread` for the chats this person may see; its two values come from `whoArgs()`. */
export const WHO = "(person IS ? OR (person IS NULL AND ? = 1))"
export const whoArgs = () => [me(), seesUnowned()] as const

/** The ids of every chat this person may see. */
export const visible = () =>
  new Set((db.prepare(`SELECT thread_id FROM chief_thread WHERE ${WHO}`).all(...whoArgs()) as { thread_id: string }[]).map(r => r.thread_id))

export const ownerOf = (id: string) => db.prepare("SELECT person FROM chief_thread WHERE thread_id = ?").get(id) as { person: string | null } | undefined

/** Whether viaSocket already holds messages under this id (one read, no credits). */
const viaSocketHas = async (id: string) => (await workspace().ai.history(id)).messages.length > 0

/**
 * Whether this person may open, send to or hide this chat. A chat with a row: theirs, or an unowned one for the Owner.
 * No row: only a chat viaSocket has never seen (a new one). If viaSocket can't be asked, no: a refusal is safer than a leak.
 */
export async function mayOpen(id: string, has: (id: string) => Promise<boolean> = viaSocketHas): Promise<boolean> {
  const o = ownerOf(id)
  if (o) return o.person === null ? seesUnowned() === 1 : o.person === me()
  try { return !(await has(id)) } catch { return false }
}

/**
 * For a send: `mayOpen`, then the chat is claimed for this person at once, before anything goes to viaSocket, and the
 * owner read back. Two people sending to one new id: one row wins and the other is refused. A send that fails after
 * viaSocket kept the message still leaves the row, so the person is never locked out of their own chat.
 */
export async function claim(id: string, has?: (id: string) => Promise<boolean>): Promise<boolean> {
  if (!(await mayOpen(id, has))) return false
  db.prepare("INSERT OR IGNORE INTO chief_thread VALUES (?, ?, ?)").run(id, me(), new Date().toISOString())
  const o = ownerOf(id)
  return !!o && (o.person === null ? seesUnowned() === 1 : o.person === me())
}

/** The workspace's Owner (the first one by join date), who holds the chats with no person. */
const workspaceOwner = (): string | null =>
  (authDb.prepare("SELECT person FROM member WHERE workspace = ? AND role = 'Owner' AND person NOT IN ('smoke', 'local') ORDER BY coalesce(joined_at, at) LIMIT 1").get(ws().id) as { person: string } | undefined)?.person ?? null

/** The person a chat belongs to: its maker, or the Owner for a chat with no person (Needs you sends a chat's items to them). */
export const chatOwner = (id: string): string | null => {
  const o = ownerOf(id)
  return !o ? null : o.person ?? workspaceOwner()
}

/** Whether this person may see a chat's id and title where another screen names it (Memory's "where it came from").
 *  Only chats made here; no viaSocket call. */
export const seesChat = (id: string): boolean => {
  const o = ownerOf(id)
  return !!o && (o.person === null ? seesUnowned() === 1 : o.person === me())
}

/** For each live event (P78): "relay" only for a chat with a row that is this person's (or the Owner's unowned one);
 *  "skip" while it has no row (a new chat's events only start after its first send has claimed it, so none is lost);
 *  "end" once the row is someone else's. No viaSocket call, so it is cheap per event. */
export const liveCheck = (id: string): "relay" | "skip" | "end" => !ownerOf(id) ? "skip" : seesChat(id) ? "relay" : "end"
