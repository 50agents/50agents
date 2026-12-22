// The widget kit's contract, shared by the chats and the app builder. Owned by the manager.
import type { ComponentType } from "react"

/** What the AI (or an app screen) asks to show: a widget type and its props. */
export type WidgetSpec = { type: string; props: Record<string, unknown>; id?: string }

/** One widget's description for the AI: server-safe, no React. Lives in src/widgets/kit/<type>/schema.ts. */
export type WidgetSchema = {
  type: string
  /** When to use it, for the AI, in a sentence or two. */
  description: string
  /** JSON Schema of its props. */
  props: Record<string, unknown>
}

/** A tap inside a widget: the host (a chat, an app screen) decides what it does. */
export type WidgetAct = (action: string, payload?: unknown) => void | Promise<void>

/** The screen part, in src/widgets/kit/<type>/view.tsx, default export. */
export type WidgetView<P = Record<string, unknown>> = ComponentType<{ props: P; act: WidgetAct }>

/** Optional, a named export `Canvas` in the same view.tsx: a large view of the widget that Chief's chat shows on desktop,
 *  right of the chat, for the latest answer's first widget that has one (an agent taking shape while it is built). */
export type WidgetCanvas<P = Record<string, unknown>> = ComponentType<{ props: P }>

/** Optional, a named export `useBuild` in the same view.tsx: makes the widget a build. A hook: true while the
 *  thing it builds or changes is still being built (not yet live or saved). While the latest build widget in a chat
 *  says true, Chief is in build mode: its hat on, and on desktop the chat docks left and that widget's `Canvas` fills
 *  the right; on a phone the build opens full screen from the chat. */
export type WidgetBuild<P = Record<string, unknown>> = (props: P) => boolean

// X7 (D362, 30 Nov): the transfer card. An ask that is outside the scope of the chat it was typed in becomes a card that carries the
// ask, untyped again, to the chat it belongs to (Captain, or one thing's own chat). The tap is the person's; nothing sends without it.

/** Where the ask goes: Captain, or the chat of one thing in this workspace. A thing's `id` is only ever used after the server has
 *  checked it exists, is this workspace's and may be seen by this person (P70): a model's id is never trusted as it is. */
export type TransferTarget = { kind: "captain" } | { kind: "thing"; thing: "agent" | "automation" | "app"; id: string }

/** Where the ask came from, shown as "From <name>" in the chat it lands in. */
export type TransferFrom = { kind: "captain" | "agent" | "automation" | "app"; id?: string; name?: string }

/** The `transfer` widget's props. `ask` is the person's own words (at most 4,000 characters, the limit of a thing's chat); `why` is one
 *  line, shown on the card, of why it is not answered here. */
export type TransferProps = { ask: string; to: TransferTarget; /** the target's own name from its record (our code fills it; Captain for Captain) */ toName?: string; from: TransferFrom; why: string }
