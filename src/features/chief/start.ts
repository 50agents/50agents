// Two small contracts any screen may use to hand words to Captain, apart from the chat so importing them is light.
// `startChief`: open Captain's page with a message already sent. `fillComposer`: put words in Home's box without sending.
import { go, replace } from "@/lib/router"
import type { TransferFrom, TransferTarget } from "@/widgets/types"
import { leave, pathOf, take, keyOf, type ChatStart } from "./chat-start"

const FILL = "50agents:fill-composer"

/** Opens a chat with an ask already sent (X7, D362): Captain's, or one thing's own. The only way to send at once (security, 21 Nov: a URL
 *  never sends): the words and files wait in this tab's sessionStorage, which an outside page cannot write, and the chat takes them once
 *  (`takeChatStart`). Captain's chat reads it itself; each kind's page reads its own (that kind's builder owns that side). With no storage,
 *  Captain's box gets the words to send; a thing's ask is not carried (nothing is lost: the ask is in the card, and the person can type it).
 *  Returns false when nothing was opened. `how: "replace"` replaces the address (Onboarding). */
export function startChat(target: TransferTarget, text: string, o: { files?: string[]; from?: TransferFrom; how?: "go" | "replace" } = {}): boolean {
  const nav = o.how === "replace" ? replace : go
  let kept = false
  try { kept = leave(sessionStorage, target, text, o) } catch { /* storage blocked */ }
  if (kept) { nav(pathOf(target)); return true }
  if (target.kind === "captain" && text.trim()) { nav(`/chief/new?draft=${encodeURIComponent(text)}`); return true } // no storage: the box holds the words, the person sends them
  return false
}

/** The ask `startChat` left for this chat, once. Pass the same target. */
export const takeChatStart = (target: TransferTarget): ChatStart | null => { try { return take(sessionStorage, keyOf(target)) } catch { return null } }

/** Opens a fresh Captain chat with this message sent at once. (Since X7 this is `startChat` for Captain.) */
export function startChief(m: { message: string; files?: string[] }, how: "go" | "replace" = "go") { startChat({ kind: "captain" }, m.message, { files: m.files, how }) }

/** The message `startChief` left, once: reading it removes it, so a reload or Back never sends it again. */
export function takeChiefStart(): { message: string; files: string[]; from?: TransferFrom } | null {
  const v = takeChatStart({ kind: "captain" })
  return v ? { message: v.text, files: v.files, ...(v.from ? { from: v.from } : {}) } : null
}

/** Fills Home's box with `text` and focuses it; nothing is sent (a starter or playbook tap, D212). */
export const fillComposer = (text: string) => dispatchEvent(new CustomEvent(FILL, { detail: text }))
/** Home's box listens with this. */
export function onFillComposer(fn: (text: string) => void) {
  const on = (e: Event) => fn(String((e as CustomEvent<string>).detail ?? ""))
  addEventListener(FILL, on)
  return () => removeEventListener(FILL, on)
}

// ---------- "it was built" (after Build it, no message and nowhere to go) ----------
const BUILT = "50agents:built"
/** plan id -> the page it was tapped on, so a build only speaks in the chat it came from (security review, 24 Nov) */
const building = new Map<string, string>()
/** A plan's Build it was tapped: the card tells the chat once it is done (`announceBuilt`). Plans already built when a screen opens say nothing. */
export const markBuilding = (plan: string) => { building.set(plan, location.pathname); tappedAt.set(plan, Date.now()) }
const tappedAt = new Map<string, number>()
/** X3: a Build it tapped on this page is still building (a message typed meanwhile waits for it). A build that never reports
 *  back (it failed, or its card went away) stops counting after 10 minutes, so nothing waits on it for ever. */
export function buildingIn(path: string, now = Date.now()): boolean {
  for (const [plan, from] of building) if (from === path && now - (tappedAt.get(plan) ?? 0) < 10 * 60_000) return true
  return false
}
type Built = { name: string; path: string; from: string }
/** Tells the open chat that what a plan builds is ready: it says so, with an Open button. Once per Build it tap, whichever card sees it first. */
export function announceBuilt(plan: string, built: { name: string; path: string }) {
  const from = building.get(plan)
  if (from !== undefined && building.delete(plan)) dispatchEvent(new CustomEvent(BUILT, { detail: { ...built, from } }))
}
/** The chat listens with this; `from` is the page the Build it was tapped on (a chat compares it with its own). */
export function onBuilt(fn: (built: Built) => void) {
  const on = (e: Event) => fn((e as CustomEvent<Built>).detail)
  addEventListener(BUILT, on)
  return () => removeEventListener(BUILT, on)
}
