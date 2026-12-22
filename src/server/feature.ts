// What a feature's `server.ts` exports by default. The server finds every src/features/*/server.ts by itself.
import type { Hono } from "hono"
import type { AiTool } from "viasocket-apps"

export type Feature = {
  /** SQL run once each, in order (see db.ts migrate). Tables are named <feature>_<thing>. */
  migrations?: string[]
  /** Mounted at /api/<feature>: called by our screens, behind the private link. */
  api?: Hono
  /** Mounted at /hooks/<feature>: called by viaSocket (AI tools), checked by the hook header. */
  hooks?: Hono
  /** Mounted at /open/<feature>, outside sign-in and with no header check: only for callers that sign their own requests
   *  (a payment provider's webhook). Check the signature on the raw body yourself and run the event in its workspace. */
  open?: Hono
  /** Runs on every timer tick (every 5 minutes on Embarko, the shortest it allows). Do only what is due; keep it short. */
  tick?: () => Promise<void>
  /** Tools this feature lends to Chief (and agents), built with tool() in tools.ts. viaSocket allows 20 per call in all. */
  tools?: () => AiTool[]
  /** A short paragraph added to Chief's instructions on every call (what is connected, what is waiting). `chat`: the chat the call is for (Captain's thread id, or Tasks' `task-<id>`), for a data fence's marker. */
  prompt?: (chat?: string) => string | Promise<string>
  /** One line that changes between messages (a count, the time, a status): Captain puts it under "This message:", last, so
   *  the rest of its instructions stay the same from one message to the next and viaSocket's cache reuses them. */
  live?: () => string | Promise<string>
  /** Called by Needs you when the person answers an item this feature opened. Do the thing, or not.
   *  choice "dismissed": they closed it with no answer; do nothing and write no receipt (Needs you writes it). */
  onNeed?: (answer: NeedAnswer) => Promise<void>
}

/**
 * Anything that needs the person's yes is a Needs you item: it stays open until they answer, shows on the
 * Needs you screen, on Home and in the chat it came from. Open one with `openNeed(item)` from `src/features/needs/server.ts`.
 */
export type NeedItem = {
  /** The feature that opened it; its `onNeed` gets the answer. */
  feature: string
  /** The feature's own name for this kind of question ("price", "send_email"). */
  kind: string
  /** One line: what is being asked. */
  title: string
  detail?: string
  /** The answers, one tap each; the first is the main one. */
  /** connect: an app slug; the card runs Connect for it from the tap and answers with this choice only once it is connected */
  choices: { id: string; label: string; connect?: string }[]
  /** Fields the person may edit before answering (to, subject, the fact's text). */
  fields?: { key: string; label: string; value: string; long?: boolean }[]
  /** Whatever the feature needs back to act; kept on our server, never shown. */
  payload?: unknown
  /** The person it is for (auth): default, the person who caused it, else the owner of its chat; none means the
   *  workspace's Owners and Admins. A person's id from `person()`. */
  for?: string
  /** The Chief chat it came from (`chief-…`), for the link back. */
  chat?: string
  /** A link the card shows, to where the work waits (an agent's screen): { label: "Open Price watch", path: "/agents/<id>" }. Paths only. */
  link?: { label: string; path: string }
  // The card template: what makes a card understood at a glance. All optional; fill what fits.
  /** The kind of request, a few words ("Send an email", "Save a price"). */
  label?: string
  /** Who is asking; an app's card shows its crew. Default: Chief. */
  by?: Requester
  /** The app it acts in. `icon` must be an https URL. */
  app?: { name: string; icon?: string | null }
  /** What the answer will be used for, one line. */
  purpose?: string
  /** Up to 6 key facts, shown as label and value. */
  facts?: { label: string; value: string }[]
  /** Where it came from when that is not a chat ("Every weekday at 9", "Invoices app"). */
  source?: string
  /** What the asker would pick and why, one line. */
  recommend?: string
  /** A send shown as the message it is (stage 8 A, 22 Nov): who it goes to, its subject, its text as plain words, whole
   *  (the card shows all of it; Needs you keeps up to 50,000). Optional; the card shows it in place of the raw fields it was made from. Tasks fills it for sends. */
  message?: { to?: string; subject?: string; text: string }
  /** One card per run (stage 8 B, 22 Nov): the open items of one group show as one card, each still with its own answer, so
   *  the person sees every item; Approve all covers only items the card shows. `key` is the run; `title` the card's line.
   *  Optional; Tasks sets it for an AI agent's run. */
  group?: { key: string; title: string }
}
export type Requester = { name: string; kind: "chief" | "agent" | "browser" | "automation" | "app" | "care"; id?: string; crew?: string[] }
export type NeedAnswer = { id: string; kind: string; choice: string; fields: Record<string, string>; payload: unknown }
