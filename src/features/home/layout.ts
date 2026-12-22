// Where each feature's Home block sits: pure, so a test can read it.
import type { HomeSlot } from "@/features/types"

type Block<C> = { order: number; slot?: HomeSlot; Component: C }

/** Desktop: top, then two columns (main, side). A phone: top, then main and side merged by order in one column. */
export function placeHome<C>(blocks: Block<C>[]) {
  const by = (s: HomeSlot) => blocks.filter(b => (b.slot ?? "main") === s).sort((a, b) => a.order - b.order)
  const top = by("top"), main = by("main"), side = by("side")
  return { top, main, side, phone: [...main, ...side].sort((a, b) => a.order - b.order) }
}
