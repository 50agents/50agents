// Quiet pastels ("subtle pastel and nice colors"): each stage of a list gets a light tint from the crew's
// palette, the same on its pill, its board column and its chips, so the colour means "where it stands". Nothing else is
// coloured (DESIGN.md: the crew is the only colour). Stage order picks the colour, so it never changes under a person.
import { crewColour } from "@/face"

// a calm order: blue, violet, amber, green, rose, teal, then round again; a last stage that means "lost" or "cancelled" is grey
const ORDER = ["pilot", "sorter", "chaser", "sprout", "rosa", "ledger", "booker", "closer"]
const DONE_BAD = /^(lost|cancel|rejected|written off|closed lost|declined|spam)/i
export type Tint = { bg: string; border: string; dot: string }
export function tintOf(option: string, options: string[]): Tint | null {
  const i = options.indexOf(option)
  if (i < 0) return null
  if (DONE_BAD.test(option)) return { bg: "var(--muted)", border: "var(--border)", dot: "var(--muted-foreground)" }
  const c = crewColour(ORDER[i % ORDER.length])
  return { bg: `color-mix(in oklab, ${c} 12%, white)`, border: `color-mix(in oklab, ${c} 28%, white)`, dot: c }
}
