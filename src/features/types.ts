// What a feature's `client.tsx` exports by default. The shell finds every src/features/*/client.tsx by itself.
import type { ComponentType, ReactNode } from "react"

export type Screen = {
  /** "/connections", "/agents/:id". */
  path: string
  Component: ComponentType<{ params: Record<string, string> }>
  /** Phone: hide the tab bar (chats). */
  full?: boolean
  /** No shell at all: no sidebar, no tab bar (Onboarding's welcome: "the first thing the user sees should be the onboarding"). */
  bare?: true
}
export type NavItem = {
  label: string
  path: string
  icon: ReactNode
  /** "main": phone tab and top of the desktop sidebar. "more": phone More page and desktop sidebar footer. */
  group: "main" | "more"
  order: number
  /** Highlight only on this exact path, not on the screens under it (Agents: the agent's own row lights up instead). */
  exact?: true
  /** false keeps it out of the phone tab bar (Chief: the phone Home opens it). Default: in. */
  phone?: false
  /** false keeps it out of the desktop sidebar's options, when the feature's own Sidebar block reaches it (Agents: its
   *  "Your agents" heading opens /agents; the team, 13 Nov, D212). It stays a root screen. Default: in. */
  desk?: false
  /** A hook returning a count to show (Needs you). */
  useBadge?: () => number | undefined
}
export type ClientFeature = {
  /** On a fresh load, before anything paints: the path this workspace must start on, or null (Onboarding: /welcome on a new workspace). */
  start?: () => Promise<string | null>
  screens?: Screen[]
  nav?: NavItem[]
  /** Desktop sidebar section between the main items and the footer (the agents list). */
  Sidebar?: ComponentType
  /** Desktop sidebar footer, above the "more" items (Settings' credits meter); also at the top of the phone's More page, with `phone`. */
  SidebarFooter?: ComponentType<{ phone?: boolean }>
  /** A block on Home, under Captain's box, lowest order first; render nothing when empty. `slot` (default "main"):
   *  "top" sits right under the box (Captain's thread line, the starts); "main" is the wide left column and "side" the
   *  right one on desktop. A phone reads top, then main and side merged by order (so Care, side 1.5, sits under Needs you, main 1). */
  Home?: { order: number; slot?: HomeSlot; Component: ComponentType }
}
export type HomeSlot = "top" | "main" | "side"

/** What a feature's end-to-end journey gets. Journeys live in `src/features/<feature>/smoke.ts` (default export:
 *  `SmokeJourney[]`) and run with `npm run smoke` against the hosted app after every deploy. */
export type Smoke = {
  /** GET /api/<path>; throws on an error status. */
  get: <T = any>(path: string) => Promise<T>
  /** POST /api/<path> with a JSON body; throws on an error status. */
  post: <T = any>(path: string, body?: unknown) => Promise<T>
  /** One message to Chief in a fresh chat (hidden afterwards); resolves with Chief's answer. Web off unless asked. */
  ask: (message: string, opts?: { web?: boolean }) => Promise<string>
  /** When viaSocket last called each of our tool endpoints (`/hooks/<feature>/<tool>` to an ISO time), to prove a round trip. */
  hookHits: () => Promise<Record<string, string>>
  /** Fails the journey with `what` when `condition` is falsy. */
  ok: (condition: unknown, what: string) => void
}
export type SmokeJourney = { name: string; run: (t: Smoke) => Promise<void> }
