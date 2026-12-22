// The blueprint look ("When the blueprint appears, it looks like the app is completed ... show that it's
// getting scanned, like the loading animation of Instagram ... It's the blueprint, after all"): until Build it, an app's
// parts are sketched, not drawn: dashed, light, with a slow scan sweeping across and grey bars where its contents will
// be. Building shows how far along it is. Only a live app looks like the app.
import type { ReactNode } from "react"
import { cn } from "@/lib/utils"

const SWEEP = `@keyframes bp-sweep { from { transform: translateX(-100%) } to { transform: translateX(100%) } }
@media (prefers-reduced-motion: reduce) { .bp-sweep { animation: none !important; opacity: 0 } }`

/** A sketched part: dashed, with a scan sweeping across it. */
export function Sketch({ children, className, delay = 0 }: { children: ReactNode; className?: string; delay?: number }) {
  return (
    <div className={cn("relative overflow-hidden rounded-2xl border border-dashed bg-muted/20 p-4", className)}>
      <style>{SWEEP}</style>
      {children}
      <div aria-hidden className="bp-sweep pointer-events-none absolute inset-0 bg-gradient-to-r from-transparent via-info/15 to-transparent"
        style={{ animation: `bp-sweep 1.8s ease-in-out ${delay}ms infinite` }} />
    </div>
  )
}

/** Grey bars where words will be. */
export const Bars = ({ widths = [70, 45, 60] }: { widths?: number[] }) => (
  <div className="flex flex-col gap-2">{widths.map((w, i) => <div key={i} className="h-2.5 rounded-full bg-muted-foreground/15" style={{ width: `${w}%` }} />)}</div>
)

/** The label every blueprint wears. */
export const BlueprintTag = ({ className }: { className?: string }) => (
  <span className={cn("inline-flex items-center rounded-full border border-dashed border-info/50 bg-info/10 px-2 py-0.5 text-xs font-medium text-info", className)}>Blueprint</span>
)

/** Building: how far along, step by step. */
export function Progress({ done, total, label }: { done: number; total: number; label: string }) {
  const pct = total ? Math.round((done / total) * 100) : 0
  return (
    <div className="flex flex-col gap-1.5" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      <div className="flex justify-between text-sm"><span className="font-medium">{label}</span><span className="tabular-nums">{done} of {total}</span></div>
      <div className="h-2.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-info transition-all duration-700" style={{ width: `${Math.max(pct, 6)}%` }} /></div>
    </div>
  )
}
