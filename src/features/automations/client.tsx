// Automations on Home: the first real run finds the person (the team's walkthrough, 23 Nov, canvas frame 8: "you leave; the
// first real run finds you"). One quiet card per automation whose first real run landed in the last day, until opened
// or dismissed (kept in this browser). Nothing else here: an automation's own screens are Agents' page (agent-kind.tsx).
import { useState } from "react"
import { X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useApi } from "@/lib/api"
import { go } from "@/lib/router"
import type { ClientFeature } from "@/features/types"
import { SystemPage } from "./system-page"

type First = { id: string; name: string; at: string; runs: number }
const KEY = "50agents:first-run-seen"
const seenOf = (): string[] => { try { return JSON.parse(localStorage.getItem(KEY) ?? "[]") } catch { return [] } }

function FirstRuns() {
  const q = useApi<{ firsts: First[] }>("automations/firsts", { every: 60_000 })
  const [seen, setSeen] = useState<string[]>(seenOf)
  const shown = (q.data?.firsts ?? []).filter(f => !seen.includes(f.id))
  if (!shown.length) return null
  const done = (id: string) => { const next = [...seen, id]; setSeen(next); try { localStorage.setItem(KEY, JSON.stringify(next.slice(-50))) } catch { /* private window */ } }
  return (
    <section className="flex flex-col gap-3" aria-label="While you were away">
      {shown.map(f => (
        <div key={f.id} className="flex items-center gap-3 rounded-2xl border px-4 py-4 md:px-5">
          <span className="size-2 shrink-0 rounded-full bg-success" aria-hidden="true" />
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="truncate font-medium">{f.name}</span>
            <span className="text-sm text-muted-foreground">Ran for the first time at {new Date(f.at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}{f.runs > 1 ? ` · ${f.runs} runs so far` : ""}</span>
          </div>
          <Button size="sm" variant="outline" onClick={() => { done(f.id); go(`/agents/${f.id}`) }}>Open it</Button>
          <Button size="icon-sm" variant="ghost" aria-label="Dismiss" onClick={() => done(f.id)}><X /></Button>
        </div>
      ))}
    </section>
  )
}

// a system's own page: automations that do one job together
export default { Home: { order: 2, slot: "top", Component: FirstRuns }, screens: [{ path: "/automations/systems/:id", Component: SystemPage }] } satisfies ClientFeature
