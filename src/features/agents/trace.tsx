// A run's steps in plain words, folded. Used by a run's outcome (page.tsx) and, for Try it first, by the plan's panel
// (parts.tsx, A9): the trace route keeps a trial's steps after its hidden agent is removed.
import { useState } from "react"
import { ChevronRight } from "lucide-react"
import { useApi } from "@/lib/api"
import { cn } from "@/lib/utils"

export type TraceStep = { n: number; tool: string; input: string; ms: number; ok: boolean; note: string | null }
const human = (s: string) => s.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim().toLowerCase()
/** One trace row in plain words. */
export function stepWords(s: TraceStep): string {
  let inp: Record<string, unknown> = {}
  try { inp = JSON.parse(s.input) } catch { /* cut or not JSON */ }
  const app = typeof inp.app === "string" ? inp.app.replace(/[_-]+/g, " ").replace(/\b\w/g, c => c.toUpperCase()) : ""
  const said: Record<string, string> = { todo: "Wrote its to-do", find_action: `Found the right step${app ? ` in ${app}` : ""}`, look_up: "Checked what it knows", remember: "Noted something to remember", note: "Noted something to remember", follow_up: "Set a time to come back", run_code: "Counted and sorted records" }
  if (s.tool === "run_action") return `${app ? `${app}: ` : ""}${human(String(inp.action ?? "a step")).replace(/^./, c => c.toUpperCase())}`
  return said[s.tool] ?? human(s.tool).replace(/^./, c => c.toUpperCase())
}
const secs = (ms: number) => ms < 1000 ? "under 1 s" : `${Math.round(ms / 1000)} s`

export function StepByStep({ run }: { run: number }) {
  const [open, setOpen] = useState(false)
  const q = useApi<{ steps: TraceStep[] }>(`agents/runs/${run}/trace`, { enabled: open }), steps = q.data?.steps ?? []
  return (
    <div className="flex flex-col gap-2">
      <button className="flex items-center gap-1.5 self-start text-sm text-muted-foreground hover:text-foreground" onClick={() => setOpen(o => !o)} aria-expanded={open}>
        <ChevronRight className={cn("size-4 transition-transform", open && "rotate-90")} />Step by step
      </button>
      {open && (q.isLoading ? <p className="pl-6 text-sm text-muted-foreground">Reading its steps…</p>
        : !steps.length ? <p className="pl-6 text-sm text-muted-foreground">No steps in your apps were kept for this run.</p>
        : <ol className="flex flex-col gap-1 pl-6 text-sm">{steps.map(s => <li key={s.n} className="flex items-baseline gap-3"><span className={cn("min-w-0 flex-1", !s.ok && "text-destructive")}>{stepWords(s)}{!s.ok && s.note ? `: ${s.note}` : ""}</span><span className="shrink-0 text-xs text-muted-foreground tabular-nums">{secs(s.ms)}</span></li>)}</ol>)}
    </div>
  )
}

