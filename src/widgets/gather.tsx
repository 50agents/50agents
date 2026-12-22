// One answer, one message (D363, X1): when one AI message holds several question cards, their taps are collected here and
// sent together under one "Send answers", so the AI works once on every answer instead of once per tap.
import { createContext, useContext, useEffect, useState, type ReactNode } from "react"
import { Button } from "@/components/ui/button"

import { joinParts, type Part } from "./gather-join"
export type { Part }

type Ctx = { report: (slot: number, part: Part | null) => void }
const GatherCtx = createContext<Ctx | null>(null)
const SlotCtx = createContext<number>(-1)

/** Widget types that ask the person something and can be gathered. */
export const QUESTIONS = new Set(["choices", "form"])

/** Inside a Gather, a card reports its part here and hides its own Send. Returns whether it is gathered. */
export function useGather(part: Part): boolean {
  const ctx = useContext(GatherCtx), slot = useContext(SlotCtx)
  const key = `${part.done}/${part.total}/${part.text}`
  useEffect(() => { ctx?.report(slot, part) }, [ctx, slot, key]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => ctx?.report(slot, null), [ctx, slot])
  return !!ctx && slot >= 0
}

const QUIET: Ctx = { report: () => {} }
/** A card that no longer takes taps (an older answer, or one already sent): no Send of its own, no footer. */
export const Quiet = ({ children }: { children: ReactNode }) => <GatherCtx.Provider value={QUIET}>{children}</GatherCtx.Provider>

export const Slot = ({ id, children }: { id: number; children: ReactNode }) => <SlotCtx.Provider value={id}>{children}</SlotCtx.Provider>

/** Wraps one message's cards; draws one Send answers after them, on only once every question is answered. */
export function Gather({ children, onSend, label = "Send answers" }: { children: ReactNode; onSend: (text: string) => void; label?: string }) {
  const [parts, setParts] = useState<Record<number, Part>>({})
  const [sent, setSent] = useState(false)
  const [ctx] = useState<Ctx>(() => ({ report: (slot, part) => setParts(p => { const n = { ...p }; if (part) n[slot] = part; else delete n[slot]; return n }) }))
  const all = joinParts(parts)
  const ready = all.total > 0 && all.done >= all.total && !sent
  return (
    <GatherCtx.Provider value={ctx}>
      {children}
      <SendRow done={all.done} total={all.total} ready={ready} label={label} onSend={() => { setSent(true); onSend(all.text) }} />
    </GatherCtx.Provider>
  )
}

/** The one footer every question card shares: the count, then Send on the right. */
export function SendRow({ done, total, ready, label, onSend }: { done: number; total: number; ready: boolean; label: string; onSend?: () => void }) {
  return (
    <div className="flex items-center justify-end gap-3 pt-1">
      {total > 0 && <span className="text-xs text-muted-foreground">{done} of {total} answered</span>}
      <Button type={onSend ? "button" : "submit"} size="sm" disabled={!ready} onClick={onSend}>{label}</Button>
    </div>
  )
}
