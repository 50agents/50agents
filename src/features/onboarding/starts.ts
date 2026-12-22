// The ready-made starts (Home's "Start here" block, the welcome's fresh-start choices) come from Templates' one list,
// so onboarding and the gallery never differ (manager, 12 Nov). Shared by the screen and the server.
export { STARTS } from "@/features/templates/list"

export type Start = {
  key: string
  /** Shown on Home: a short plain label, a few words. */
  label: string
  /** Sent to Chief as the person's message. */
  ask: string
  /** What it needs, in a few words. */
  needs: string
  /** What comes of it. */
  gets: string
  icon: "mail" | "globe" | "tag" | "list"
  /** Shown only when the workspace has this agent kind (apps come with the Apps slice). */
  kind?: string
}

/** The short plain label on Home ("make these simple one liner tasks easy to understand"). Tapping one still fills Captain's box with the full `ask`. */
export const LABEL: Record<string, string> = {
  email: "Draft replies to my email",
  website: "Ideas from my website",
  prices: "Watch competitor prices",
  leads: "Track my leads",
}
