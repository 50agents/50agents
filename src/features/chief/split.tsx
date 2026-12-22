// The chat beside its side panel (a plan, an AI agent, an app, an automation), desktop only. The divider drags (// "make the split-pane divider resizable"): the chat keeps at least 360 px and the panel 320 px, arrows move the focused
// handle, a double-click puts the chat back to its first width, and the width is kept per person in this browser.
import { useRef, type ReactNode } from "react"
import { usePanelRef } from "react-resizable-panels"
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable"
import { useMe } from "@/account"

/** The chat's first width, and the narrowest each side may get. */
export const CHAT_WIDTH = 480, CHAT_MIN = 360, SIDE_MIN = 320
const keyFor = (person?: string | null) => `50agents:chat-width:${person ?? "local"}`

/** A kept width that is still usable (a number of pixels, at least the chat's minimum), or null. */
export function readWidth(raw: string | null): number | null {
  const n = Number(raw)
  return raw && Number.isFinite(n) && n >= CHAT_MIN ? Math.round(n) : null
}

export function Split({ chat, side }: { chat: ReactNode; side: ReactNode }) {
  const me = useMe()
  const key = keyFor(me.data?.person?.id)
  const chatRef = usePanelRef()
  const group = useRef<HTMLDivElement>(null)
  const kept = useRef<number | null>(null)
  try { kept.current = readWidth(localStorage.getItem(key)) } catch { kept.current = null } // storage blocked: the first width
  const save = (px: number | null) => { try { if (px === null) localStorage.removeItem(key); else localStorage.setItem(key, String(Math.round(px))) } catch { /* see above */ } }
  return (
    // keyed by the person, so a width kept for them is used once Me has loaded
    <ResizablePanelGroup key={key} orientation="horizontal" className="min-h-0 flex-1"
      elementRef={group}
      // the new layout, in percent of the group (the panel's own size reads one step behind here)
      onLayoutChanged={(layout, meta) => { const w = group.current?.offsetWidth; if (meta.isUserInteraction && w && layout.chat) save((layout.chat / 100) * w) }}>
      <ResizablePanel id="chat" panelRef={chatRef} defaultSize={kept.current ?? CHAT_WIDTH} minSize={CHAT_MIN} className="flex min-h-0 flex-col">{chat}</ResizablePanel>
      <ResizableHandle withHandle disableDoubleClick aria-label="Resize the chat and the panel" title="Drag to resize. Double-click to reset."
        className="w-px bg-border transition-colors hover:bg-foreground/30 data-[separator=active]:bg-foreground/40 [&>div]:h-8 [&>div]:opacity-0 [&>div]:transition-opacity hover:[&>div]:opacity-100 focus-visible:[&>div]:opacity-100"
        onDoubleClick={() => { chatRef.current?.resize(CHAT_WIDTH); save(null) }} />
      <ResizablePanel id="side" minSize={SIDE_MIN} className="min-w-0">{side}</ResizablePanel>
    </ResizablePanelGroup>
  )
}
