// The chat's checklist above the box (Captain step 8, D329, canvas board 3): while a chat holds two or more asks and one is
// still to do (a whole solution's pieces, or several asks in one message), each shows as a line with its state, read from
// the chat's ledger (`GET /api/chief/threads/:id/ledger`). It goes once every ask is done. Hide folds it to one line.
import { useState } from "react"
import { ChevronDown, ChevronUp, CircleCheck, Circle, Loader2, CircleDot } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useApi } from "@/lib/api"
import { go } from "@/lib/router"
import { cn } from "@/lib/utils"
import { showsChecklist, type ChecklistAsk } from "./checklist-rule"

type Ask = ChecklistAsk

const STATE: Record<Ask["status"], { word: string; icon: typeof Circle; tone: string }> = {
  done: { word: "Done", icon: CircleCheck, tone: "text-success" },
  working: { word: "Working", icon: Loader2, tone: "text-info" },
  waiting: { word: "Waits on you", icon: CircleDot, tone: "text-warning" },
  open: { word: "Next", icon: Circle, tone: "text-muted-foreground" },
  parked: { word: "Later", icon: Circle, tone: "text-muted-foreground" },
  dropped: { word: "Dropped", icon: Circle, tone: "text-muted-foreground" },
}

export function Checklist({ chat, working }: { chat: string; working: boolean }) {
  const l = useApi<{ asks: Ask[]; focus: string | null }>(`chief/threads/${chat}/ledger`, { every: working ? 5_000 : undefined })
  const [hidden, setHidden] = useState(false)
  const asks = (l.data?.asks ?? []).filter(a => a.status !== "dropped")
  if (!showsChecklist(asks)) return null
  const done = asks.filter(a => a.status === "done").length
  return (
    <section aria-label="This chat's asks" className="mb-2 rounded-xl border bg-card text-sm">
      <div className="flex items-center gap-2 py-1 pr-1 pl-3">
        <p className="flex-1 font-medium">This chat, {done} of {asks.length} done</p>
        <Button type="button" variant="ghost" size="sm" className="h-9 text-muted-foreground" aria-expanded={!hidden} onClick={() => setHidden(h => !h)}>
          {hidden ? <>Show<ChevronUp /></> : <>Hide<ChevronDown /></>}
        </Button>
      </div>
      {!hidden && (
        <ul className="flex max-h-44 flex-col overflow-y-auto border-t px-3 py-1.5">
          {asks.map(a => {
            const s = STATE[a.status], Icon = s.icon
            return (
              <li key={a.id} className={cn("flex min-h-9 items-center gap-2.5", a.id === l.data?.focus && a.status !== "done" && "font-medium")}>
                <Icon className={cn("size-4 shrink-0", s.tone, a.status === "working" && "animate-spin")} aria-hidden="true" />
                <span className={cn("min-w-0 flex-1 truncate", a.status === "done" && "text-muted-foreground")}>{a.title}</span>
                {a.status === "done" && a.link
                  ? <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={() => /^\/(?![/\\])/.test(a.link!) ? go(a.link!) : /^https:\/\//.test(a.link!) && window.open(a.link, "_blank", "noopener")}>Open</Button>
                  : <span className={cn("shrink-0 text-xs", s.tone)}>{s.word}</span>}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
