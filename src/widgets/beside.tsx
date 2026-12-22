// X2b (D364: "why show the same info twice"): which widget Captain's chat shows in the panel beside it on desktop, so a
// plan card in the chat can say it short while its own plan is spelled out on the right. Captain's client.tsx provides it.
import { createContext, useContext } from "react"
import type { WidgetSpec } from "./types"

export const Beside = createContext<WidgetSpec | null>(null)

/** True while the panel beside the chat shows this widget type with this id (a plan's own Canvas). */
export function useShownBeside(type: string, id: string): boolean {
  const w = useContext(Beside)
  return !!w && w.type === type && (w.props as { id?: unknown }).id === id
}
