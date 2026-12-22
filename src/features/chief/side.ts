// What the right side of Captain's chat shows on desktop (X2, D364). the team, 28 Nov: "Suddenly closing what is build is a
// broken ux point." A build finished in this chat keeps its Canvas on the right (the Canvas draws the finished thing) until
// the person closes it, a newer answer brings its own Canvas, or the chat changes. Nothing closes by itself.
import type { WidgetSpec } from "@/widgets/types"

/** One key per widget, for "closed" and "kept" (the type and its props, as written). */
export const sideKey = (w: WidgetSpec) => `${w.type}:${JSON.stringify(w.props)}`

export type SideIn = {
  phone: boolean
  /** the open build's widget, when it has a Canvas (build mode, D201) */
  building: WidgetSpec | null
  /** the latest answer's widget with a Canvas, if any */
  latest: WidgetSpec | null
  /** a build finished in this chat on this screen, kept on the right */
  kept: WidgetSpec | null
  /** the panels the person closed in this chat (by sideKey) */
  closed: ReadonlySet<string>
}

/** The widget whose Canvas fills the right side, or null for no panel. Order: the open build, a newer answer's own
 *  Canvas, then the finished build kept here; a closed one is skipped. */
export function sideOf({ phone, building, latest, kept, closed }: SideIn): WidgetSpec | null {
  if (phone) return null
  for (const w of [building, latest, kept]) if (w && !closed.has(sideKey(w))) return w
  return null
}

/** What the newest Done card says about the panel (P146): "shown" while the panel is open on the built thing, "closed" when the
 *  person closed it (the card then offers Show on the right), null when there is no panel for it (a phone, or the panel's
 *  first choice is a newer answer's own Canvas, about something else). Read from what the panel would show, never from
 *  this screen's memory of the build alone: that is gone after a reload or when the screen is drawn again (phone width
 *  and back), and the card then lost "It's open on the right." while the panel still showed the agent (live walk, 30 Nov). */
export function doneSideOf({ shown, first, firstIsNewer, closed }: {
  /** what the panel shows now */
  shown: WidgetSpec | null
  /** what it would show with nothing closed (`sideOf` with an empty closed set) */
  first: WidgetSpec | null
  /** `first` is the latest answer's own Canvas and that answer came after the Done card */
  firstIsNewer: boolean
  closed: ReadonlySet<string>
}): "shown" | "closed" | null {
  if (!first || firstIsNewer) return null
  if (shown) return "shown"
  return closed.has(sideKey(first)) ? "closed" : null
}

/** Where the way back sits once the person closed the panel (P147, the team on live 30 Nov: "no way to open it again"): the index
 *  of the newest answer holding the widget the panel would show (a plan card, a build card), so that card gets "Show on
 *  the right". -1 when nothing is closed, when the Done card already offers it (`doneSide` "closed"), or when no answer
 *  holds it (a kept build: the Done card has its own). Pure; `widgetsOf` lists an answer's widgets. */
export function reopenAt({ answers, first, closed, doneSide, widgetsOf }: {
  /** each message's text when it is Captain's answer, else null (same order as the chat) */
  answers: (string | null)[]
  first: WidgetSpec | null
  closed: ReadonlySet<string>
  doneSide: "shown" | "closed" | null
  widgetsOf: (content: string) => WidgetSpec[]
}): number {
  if (!first || !closed.has(sideKey(first)) || doneSide === "closed") return -1
  const k = sideKey(first)
  for (let i = answers.length - 1; i >= 0; i--) { const a = answers[i]; if (a && widgetsOf(a).some(w => sideKey(w) === k)) return i }
  return -1
}

/** P148: while a chat has just opened, its cards load their own data and grow the page; the view stays on the newest
 *  message for this long unless the person scrolls first. */
export const SETTLE_MS = 3000
export const settling = (now: number, openedAt: number | null, touched: boolean) => openedAt !== null && !touched && now - openedAt < SETTLE_MS
