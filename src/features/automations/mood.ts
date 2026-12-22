// Captain's face while an automation is built ("the captains expressions can change"; face.tsx's
// working moods, D-board K): one face at the top of the build panel, following what the builder is doing. Pure; tested.
import type { CaptainMood } from "@/face"

export type BuildSeen = { state?: string; working: boolean; waiting: boolean; ready: boolean; built: boolean; line?: string }

/** The mood for where the build stands: its own line while it works, then waiting, ready or failed. */
export function buildMood(b: BuildSeen): CaptainMood {
  if (b.state === "failed") return "failed"
  if (b.waiting) return "waiting"
  if (b.ready || b.built) return "ready"
  const l = b.line ?? ""
  if (/^(Testing|Trying)/i.test(l)) return "testing"
  if (/^(Finding|Looking|Getting)/i.test(l)) return "finding"
  return "reading" // reading what an app needs, the latest one, the person's message: eyes down to it
}
