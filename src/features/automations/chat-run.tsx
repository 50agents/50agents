// An automation on a phone is its chat (canvas frames D and E, D319, D321): its runs land in the chat as short cards
// (Agents' KindScreens.ChatRun), a failure with Try again and Fix it, and the line under its name says how today went
// (KindScreens.phone.status). A run with nothing to do stays out of the chat (Runs still lists it).
import { useState } from "react"
import { toast } from "sonner"
import { AlertCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { api, refresh, useApi } from "@/lib/api"
import { go } from "@/lib/router"
import { cn } from "@/lib/utils"
import type { AgentFull, Run } from "@/features/agents/parts"
import { failedToday } from "./counts"

/** A run that did no real work, or one its read found nothing for (the same rule as the Nothing to do filter). */
export const nothing = (r: { real?: boolean | null; recap?: string | null }) => r.real === false || /(^|: )(Nothing found|No real one has come in yet)|did nothing/.test(r.recap ?? "")

export const at = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
export const sameDay = (iso: string) => new Date(iso).toDateString() === new Date().toDateString()

/** The line under its name on a phone: "Live · 14 today · 1 did not work". */
export function phoneStatus(a: AgentFull): string {
  const state = a.held ? a.held : a.draft ? "Draft: not live yet" : a.status === "paused" ? "Paused" : a.status === "building" ? "Being built" : "Live"
  const today = a.runs.filter(r => sameDay(r.startedAt)), failed = failedToday(a.runs, sameDay)
  return [state, ...(today.length ? [`${today.length} today`] : []), ...(failed ? [`${failed} did not work`] : [])].join(" · ")
}

export function ChatRun({ a, run }: { a: AgentFull; run: Run }) {
  const [busy, setBusy] = useState<"again" | "fix" | null>(null), [tried, setTried] = useState(false)
  // the run's log knows if it was tried again (server `triedAgain`); the card read nothing of it, so it kept offering a
  // Try again the route refuses (live proofs, 25 Nov). Only a failed run asks.
  const triedBefore = useApi<{ again?: boolean }>(`automations/${a.id}/runs/${run.id}/log`, { enabled: run.status === "failed" }).data?.again
  if (run.status === "running" || nothing(run as Run & { real?: boolean | null })) return null
  // runs that went fine gather (canvas frame D): on each day only the newest gets a card, with how many more went fine that
  // day; a failure or one that waits on you always has its own
  const quiet = (r: Run) => r.status === "done" && !nothing(r as Run & { real?: boolean | null })
  const day = (r: Run) => new Date(r.startedAt).toDateString()
  const others = run.status === "done" ? a.runs.filter(r => r.id !== run.id && quiet(r) && day(r) === day(run)) : []
  if (others.some(r => r.startedAt > run.startedAt)) return null
  const more = others.length, when2 = sameDay(run.startedAt) ? "today" : "that day"
  const title = run.item?.title || run.recap?.split(/(?<=\.)\s/)[0] || "A run"
  const said = run.item?.summary || run.recap || ""
  const when = at(run.endedAt ?? run.startedAt)
  if (run.status === "failed") {
    const again = async () => {
      setBusy("again")
      try { const r = await api<{ next: string }>(`automations/${a.id}/runs/${run.id}/again`, { body: {} }); toast.success(r.next); setTried(true); refresh("agents"); refresh(`automations/${a.id}/runs/${run.id}/log`) }
      catch (err) { toast.error((err as Error).message) } finally { setBusy(null) }
    }
    const fix = async () => {
      setBusy("fix")
      try { await api(`agents/${a.id}/chat`, { body: { message: `The run at ${when} did not work: ${(run.recap ?? title).slice(0, 300)}. Please fix it.` } }); refresh(`agents/${a.id}/chat`) }
      catch (err) { toast.error((err as Error).message) } finally { setBusy(null) }
    }
    return (
      <div role="status" className="flex gap-2.5 rounded-xl border border-warning/40 bg-warning/5 p-3 text-sm">
        <AlertCircle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <p className="font-medium break-words">{title} did not work <span className="font-normal text-muted-foreground">· {when}</span></p>
          {said && <p className="line-clamp-3 break-words text-muted-foreground">{said}</p>}
          <div className="flex flex-wrap gap-2">
            {tried || triedBefore ? <span className="self-center text-xs text-muted-foreground">Tried again already</span>
              : <Button size="sm" variant="outline" disabled={!!busy} onClick={again}>{busy === "again" ? "Trying again…" : "Try again"}</Button>}
            <Button size="sm" variant="outline" disabled={!!busy} onClick={fix}>Fix it</Button>
          </div>
        </div>
      </div>
    )
  }
  return (
    <div className={cn("flex flex-col gap-0.5 rounded-xl border px-3 py-2 text-sm", run.status === "waits" && "border-warning/40")}>
      <p className="font-medium break-words">{title}</p>
      <p className="line-clamp-2 break-words text-xs text-muted-foreground">{run.status === "waits" ? "Waits on you · " : ""}{said ? `${said} · ` : ""}{when}</p>
      {more > 0 && <button type="button" className="self-start text-xs text-muted-foreground underline" onClick={() => go(`/agents/${a.id}/work`)}>{more === 1 ? `and 1 more ${when2} went fine` : `and ${more} more ${when2} went fine`}</button>}
    </div>
  )
}
