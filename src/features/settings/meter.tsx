// Credits outside Settings ("we need to show the credit counter in the builder mode ... a usage limit in the
// side panel above the settings ... How else am I going to know that I don't have usage left or that it's burning?").
// The sidebar meter (desktop footer, above Settings; a ring in the collapsed rail; a row on the phone's More page) and
// useSpentSince, which had build mode's live "N credits used" (no callers since 23 Nov, "no cost mentioning").
import { useSidebar } from "@/components/ui/sidebar"
import { useApi } from "@/lib/api"
import { go } from "@/lib/router"
import { cn } from "@/lib/utils"
import { creditWords } from "./pricing"

/** `left`, `of`, `share` and `plan` come only from a billing feature (not in this repo); without one the meter shows
 *  this month's spend. */
type Meter = { spent: number; out?: boolean; left?: number; of?: number; share?: number; plan?: boolean }
const billed = (m: Meter): m is Meter & { left: number; share: number } => typeof m.left === "number" && typeof m.share === "number"
const useMeter = () => useApi<Meter>("settings/meter", { every: 15_000 }).data

/** Credits spent since `iso` (a build's start), refreshed every 5 s: `{ credits }`, undefined until the first answer. */
export function useSpentSince(iso: string | null | undefined) {
  const q = useApi<{ credits: number }>(`settings/spent?since=${encodeURIComponent(iso ?? "")}`, { every: 5_000, enabled: !!iso })
  return { credits: q.data?.credits }
}

const low = (m: Meter) => billed(m) && m.share < 0.1
const label = (m: Meter) => billed(m) ? `${creditWords(m.left)} credits left${m.left <= 0 ? ": work waits" : ""}. ${creditWords(m.spent)} spent this month. Open Usage.` : `${creditWords(m.spent)} credits spent this month. Open Usage.`

/** The slot's component: the desktop sidebar (`phone` unset) or the phone's More page. */
export function CreditsMeter({ phone }: { phone?: boolean }) {
  return phone ? <MeterRow className="mb-3 rounded-xl border px-4 py-3" /> : <DeskMeter />
}

function DeskMeter() {
  const collapsed = useSidebar().state === "collapsed"
  const m = useMeter()
  if (!m) return null
  if (collapsed) return (
    <button onClick={() => go("/settings/usage")} title={label(m)} aria-label={label(m)} className="mx-auto grid size-8 place-items-center rounded-md hover:bg-sidebar-accent">
      <Ring m={m} />
    </button>
  )
  return <MeterRow className="rounded-md px-2 py-1.5 hover:bg-sidebar-accent" />
}

function MeterRow({ className }: { className?: string }) {
  const m = useMeter()
  if (!m) return null
  return (
    <button onClick={() => go("/settings/usage")} aria-label={label(m)} className={cn("flex w-full flex-col gap-1.5 text-left text-xs", className)}>
      <span className="flex items-baseline justify-between gap-2">
        <span className="text-muted-foreground">Credits</span>
        <span className={cn("font-medium tabular-nums", low(m) && "text-destructive")}>{billed(m) ? `${creditWords(m.left)} left` : `${creditWords(m.spent)} this month`}</span>
      </span>
      {billed(m) && <span className="h-1 w-full overflow-hidden rounded-full bg-muted" aria-hidden>
        <span className={cn("block h-full rounded-full", low(m) ? "bg-destructive" : "bg-primary")} style={{ width: `${Math.round(m.share * 100)}%` }} />
      </span>}
    </button>
  )
}

function Ring({ m }: { m: Meter }) {
  const r = 9, c = 2 * Math.PI * r, share = billed(m) ? m.share : 0
  return (
    <svg viewBox="0 0 24 24" className="size-5 -rotate-90" aria-hidden>
      <circle cx="12" cy="12" r={r} fill="none" strokeWidth="3" className="stroke-muted" />
      <circle cx="12" cy="12" r={r} fill="none" strokeWidth="3" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - share)}
        className={low(m) ? "stroke-destructive" : "stroke-primary"} />
    </svg>
  )
}
