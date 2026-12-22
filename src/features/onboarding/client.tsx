// Onboarding on Home (no screen of its own, D172): "Start here" while the workspace is new, a one-time "<agent> is live"
// once the first agent goes live, then nothing. Each start is sent to Chief as the person's own words.
import { Globe, List, Mail, Tag, X } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { CHIEF } from "@/lib/product"
import { fillComposer } from "@/features/chief/start"
import { go } from "@/lib/router"
import { api, queryClient, refresh, useApi } from "@/lib/api"
import { cn } from "@/lib/utils"
import type { ClientFeature } from "@/features/types"
import type { Start } from "./starts"
import { useEffect } from "react"
import { replace } from "@/lib/router"
import Welcome from "./welcome"
import { welcomeDoneHere } from "./welcome-key"

type View = {
  status: string
  show: boolean
  steps: { connected: boolean; result: boolean; live: boolean } | null
  agent: { id: string; name: string } | null
  starts: Omit<Start, "kind">[]
  welcome?: boolean
  workspace?: string
}
const ICON = { mail: Mail, globe: Globe, tag: Tag, list: List }


function HomeBlock() {
  const v = useApi<View>("onboarding", { every: 15_000 }).data
  const agents = useApi<{ agents: unknown[] }>("agents", { every: 10_000 }).data?.agents.length
  // a new workspace's first visit: the welcome chat with Chief, once
  // never back to the welcome once it was finished or skipped in this tab, even on a stale answer (the team saw a loop, 13 Nov)
  const doneHere = v ? welcomeDoneHere(v.workspace) : false
  useEffect(() => { if (v?.welcome && !doneHere) replace("/welcome") }, [v?.welcome, doneHere])
  if (!v?.show || (v.welcome && !doneHere)) return null

  if (v.status === "live" && v.agent) {
    const close = () => {
      queryClient.setQueryData<View>(["onboarding"], x => x && { ...x, status: "closed", show: false })
      api("onboarding/close", { body: {} }).catch(() => toast.error("That did not go through. Try again.")).finally(() => refresh("onboarding"))
    }
    return (
      <section className="flex items-center gap-3 rounded-xl border p-3.5">
        <span className="size-2 shrink-0 rounded-full bg-success" />
        <button onClick={() => go(`/agents/${v.agent!.id}`)} className="min-w-0 flex-1 text-left">
          <span className="block truncate text-sm font-medium">{v.agent.name} is live.</span>
          <span className="block truncate text-sm text-muted-foreground">From here, ask {CHIEF} for anything.</span>
        </button>
        <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={close}><X /></Button>
      </section>
    )
  }

  // "Start with one thing" only while the workspace is empty: no agent yet, not even one being built.
  // A tap fills Captain's box; nothing is sent.
  if (v.status !== "new" || agents !== 0) return null
  return (
    <section className="@container mt-4">
      <h2 className="mb-2.5 flex items-center text-[15px] font-semibold">Start with one thing</h2>
      <div className="grid overflow-hidden rounded-[14px] border @2xl:grid-cols-2">
        {v.starts.map((s, i) => {
          const Icon = ICON[s.icon]
          return (
            <button key={s.key} onClick={() => fillComposer(s.ask)}
              className={cn("flex items-center gap-3 border-t px-4 py-2.5 text-left hover:bg-muted/40 first:border-t-0", i === 1 && "@2xl:border-t-0", i % 2 === 1 && "@2xl:border-l")}>
              <span className="grid size-[30px] shrink-0 place-items-center rounded-lg bg-muted"><Icon className="size-4" /></span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">{s.label}</span>
                <span className="block text-xs text-muted-foreground">{s.needs} · {s.gets}</span>
              </span>
            </button>
          )
        })}
      </div>
    </section>
  )
}

export default {
  // a new workspace starts on the welcome, before anything paints (App waits for this on a fresh load)
  start: async () => { const f = await api<{ welcome: boolean; workspace: string }>("onboarding/first"); return f.welcome && !welcomeDoneHere(f.workspace) ? "/welcome" : null },
  screens: [{ path: "/welcome", Component: Welcome, full: true, bare: true }],
  // Right under Captain's box: on a new workspace it is the one thing to do.
  Home: { order: 1, slot: "top", Component: HomeBlock },
} satisfies ClientFeature
