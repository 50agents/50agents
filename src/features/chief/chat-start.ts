// The hand-over behind `startChat` (X7, D362): an ask typed in one chat arrives in another already sent. Pure, so it is tested without a browser:
// the storage and the way it is stored are here, the navigation is in `start.ts`. A URL never sends (security, 21 Nov): the words and files wait
// in this tab's sessionStorage, which an outside page cannot write, and the chat they are for takes them once.
import type { TransferFrom, TransferTarget } from "@/widgets/types"

export type ChatStart = { text: string; files: string[]; from?: TransferFrom }
/** Longest ask a thing's chat takes (the limit of `POST /api/agents/:id/chat`). */
export const THING_ASK_MAX = 4000
/** How long a left ask waits to be taken (Sonnet review, 30 Nov: a stale one must never be sent by a later `?send=1`). The chat opens within seconds. */
export const ASK_TTL_MS = 2 * 60_000
const THING = /^[A-Za-z0-9_-]{1,80}$/
/** A target worth keeping an ask for: Captain, or a thing of a known kind with an id of the right shape. */
export const validTarget = (t: TransferTarget) => t.kind === "captain" || (t.kind === "thing" && (t.thing === "agent" || t.thing === "automation" || t.thing === "app") && typeof t.id === "string" && THING.test(t.id))
const PREFIX = "50agents:chat-start:"
/** Captain's own hand-over key, as it was before X7 (`startChief`). */
export const CAPTAIN_KEY = "50agents:chief-start"

/** The key a chat reads: Captain's, or one thing's. */
export const keyOf = (t: TransferTarget) => (t.kind === "captain" ? CAPTAIN_KEY : `${PREFIX}${t.thing}:${t.id}`)
/** The page that opens the chat. Every thing's chat is on its own page, `/agents/<id>` (AI agents, browser agents, automations and apps are all rows of Agents; its page draws each kind). */
export const pathOf = (t: TransferTarget) => (t.kind === "captain" ? "/chief/new?send=1" : `/agents/${encodeURIComponent(t.id)}`)

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">

/** Leaves the ask for the target chat; false when it cannot be kept (no storage, nothing to say, a thing's ask too long), and nothing is left. */
export function leave(store: Store, target: TransferTarget, text: string, o: { files?: string[]; from?: TransferFrom } = {}, now = Date.now()): boolean {
  const t = text.trim()
  if (!t || !validTarget(target) || (target.kind === "thing" && t.length > THING_ASK_MAX)) return false
  const files = (o.files ?? []).filter(f => typeof f === "string")
  try { store.setItem(keyOf(target), JSON.stringify({ text: t, files, at: now, ...(o.from ? { from: o.from } : {}) })); return true } catch { return false }
}

/** The ask left for a chat, once: reading it removes it, so a reload or Back never sends it again. A broken, empty or stale (over `ASK_TTL_MS`) record is dropped. */
export function take(store: Store, key: string, now = Date.now()): ChatStart | null {
  try {
    const raw = store.getItem(key)
    store.removeItem(key)
    const v = raw ? JSON.parse(raw) : null
    if (typeof v?.at !== "number" || now - v.at > ASK_TTL_MS || v.at > now + 5_000) return null // no stamp, too old or from the future: not ours to send
    const text = typeof v?.text === "string" ? v.text : typeof v?.message === "string" ? v.message : "" // Captain's older record held `message`
    if (!text.trim()) return null
    const from = v?.from && typeof v.from === "object" && typeof v.from.kind === "string" ? { kind: v.from.kind, ...(typeof v.from.id === "string" ? { id: v.from.id } : {}), ...(typeof v.from.name === "string" ? { name: v.from.name.slice(0, 80) } : {}) } as TransferFrom : undefined
    return { text, files: Array.isArray(v.files) ? v.files.filter((x: unknown) => typeof x === "string") : [], ...(from ? { from } : {}) }
  } catch { return null }
}

/** What Captain's chat sends for an ask that came from another chat: the D295 first line ("From <name> (/agents/<id>): ") then the ask, so the line
 *  is kept in the chat's history and Captain reads where it came from. With no thing to point at the ask goes as it is. */
export function withFrom(text: string, from?: TransferFrom): string {
  if (!from?.id || from.kind === "captain") return text
  const name = (from.name ?? "").replace(/[()\n:]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60) || "another chat"
  return `From ${name} (/agents/${encodeURIComponent(from.id)}): ${text}`
}
/** What a thing's chat is sent for an ask handed over to it (an automation's page takes it, X7): from another thing, `withFrom`'s first line;
 *  from Captain (or from nothing), "From Captain: " then the ask. The thing's own AI reads where the ask came from, and its chat draws the
 *  line quiet (`splitFromAny`). */
export function handOverText(text: string, from?: TransferFrom): string {
  const out = from?.id && from.kind !== "captain" ? withFrom(text, from) : `${CAPTAIN_LINE}${text}`
  return out.length > THING_ASK_MAX ? text : out // a thing's chat takes 4,000 characters at most: a whole ask without its line, never a cut one
}
const CAPTAIN_LINE = "From Captain: "
const FROM_LINE = /^From ([^()\n]{1,60}) \((\/agents\/[A-Za-z0-9_%-]{1,100})\): /
/** The quiet "From <name>" line of a message that carries one, and the ask without it. */
export function splitFrom(content: string): { from?: { name: string; path: string }; ask: string } {
  const m = FROM_LINE.exec(content)
  return m ? { from: { name: m[1], path: m[2] }, ask: content.slice(m[0].length) } : { ask: content }
}

/** `splitFrom`, and also a "From Captain: " first line (what `handOverText` sends a thing's chat): for the chats of AI agents and automations. */
export function splitFromAny(content: string): { from?: { name: string; path: string }; ask: string } {
  return content.startsWith(CAPTAIN_LINE) ? { from: { name: "Captain", path: "/chief" }, ask: content.slice(CAPTAIN_LINE.length) } : splitFrom(content)
}
