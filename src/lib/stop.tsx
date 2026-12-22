// Stop, the same in every chat: a send carries a run id the screen makes; Stop tells the server
// (POST /api/runs/stop), which ends the run at its next step, charges only up to the stop and hides the message
// (src/server/runs.ts). Here: the answer that comes back for a stopped send is never shown, and one square Stop button.
// Captain's chat has its own (features/chief), on the same server mechanism.
import { useRef, useState } from "react"
import { Square } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { api } from "./api"

/** A run id for one send: `run-` and plain characters (the server checks it). */
export const newRunId = () => `run-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`

/**
 * One chat's sends, stoppable. `send` posts with a fresh run id and resolves to the answer, or to null when the send was
 * stopped (by `stop`, or the server says so). `stopped` is true from a stop until the next send, for the quiet "Stopped." line.
 */
export function useStoppable() {
  const cur = useRef<string | null>(null)
  const [stopped, setStopped] = useState(false)
  async function send<T>(path: string, body: Record<string, unknown>): Promise<T | null> {
    const id = newRunId()
    cur.current = id; setStopped(false)
    try {
      const r = await api<T & { stopped?: boolean }>(path, { body: { ...body, runId: id } })
      return cur.current !== id || r?.stopped ? null : r
    } catch (err) {
      if (cur.current !== id) return null // stopped while it was out: its error is not the person's either
      throw err
    } finally { if (cur.current === id) cur.current = null }
  }
  /** Stops the send in flight. True when there was one. */
  function stop(): boolean {
    const id = cur.current
    if (!id) return false
    cur.current = null; setStopped(true)
    void api("runs/stop", { body: { runId: id } }).catch(() => {})
    return true
  }
  return { send, stop, stopped, clear: () => setStopped(false) }
}

/** The square Stop that takes Send's place while an answer is coming (Esc too, in the box). Its own key and
 *  preventDefault: React would otherwise reuse one button, a Send again by the time the click's default action runs. */
export function StopButton({ onStop, className, size = "icon-sm" }: { onStop: () => void; className?: string; size?: "icon-sm" | "icon" }) {
  return (
    <Button key="stop" type="button" size={size} className={cn("rounded-full", className)} aria-label="Stop" title="Stop (Esc)"
      onClick={e => { e.preventDefault(); onStop() }}><Square className="fill-current" /></Button>
  )
}

/** The quiet line a stopped answer leaves. */
export const StoppedLine = ({ className }: { className?: string }) => <p className={cn("text-sm text-muted-foreground", className)}>Stopped.</p>
