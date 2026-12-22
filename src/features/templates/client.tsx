// Playbooks (Templates in the code: "Playbooks" on screen): ready-made AI agents, browser agents, automations and apps, by job. Each card says what it does and which
// apps it needs (connected or not); Start with Chief opens a fresh chat that sends its ask, and Chief plans it from there.
import { useEffect, useState } from "react"
import { LayoutGrid, Plug } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Page } from "@/components/page"
import { Face, LEAD, type MKind } from "@/face"
import { useApi } from "@/lib/api"
import { CHIEF } from "@/lib/product"
import { go, replace } from "@/lib/router"
import { cn } from "@/lib/utils"
import type { ClientFeature } from "@/features/types"
import { KIND_WORD, message, type AppRef, type Job, type Template } from "./list"
import { startChief } from "@/features/chief/start"

type Card = Omit<Template, "start" | "recipe" | "apps"> & { apps: (AppRef & { connected: boolean })[] }
type Data = { jobs: { key: Job; name: string; count: number }[]; templates: Card[] }

/** Each kind's face: a crew member drawn in its kind's silhouette; a one-off is Chief's own. */
const FACE: Record<Card["kind"], { id: string; kind: MKind }> = {
  normal: { id: "writer", kind: "ai" }, browser: { id: "scout", kind: "browser" }, automation: { id: "keeper", kind: "flow" }, app: { id: "closer", kind: "ai" }, once: { id: "lead", kind: "ai" },
}
const Mark = ({ t }: { t: Card }) => <Face m={t.kind === "once" ? LEAD : { ...FACE[t.kind], name: t.title }} size={22} />

function AppChip({ a }: { a: Card["apps"][number] }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-md border px-1.5 py-0.5 text-xs">
      {a.icon ? <img src={a.icon} alt="" className="size-3.5 rounded-sm object-contain" /> : <Plug className="size-3.5" />}
      {a.name}
      <span className={cn("size-1.5 rounded-full", a.connected ? "bg-success" : "bg-muted-foreground/40")} />
      <span className="sr-only">{a.connected ? "connected" : "not connected"}</span>
    </span>
  )
}

function TemplateCard({ t }: { t: Card }) {
  const missing = t.apps.filter(a => !a.connected).map(a => a.name)
  return (
    <div className="flex flex-col gap-2 rounded-xl border p-4">
      <div className="flex items-center gap-2 text-xs text-muted-foreground"><Mark t={t} />{KIND_WORD[t.kind]}</div>
      <h2 className="font-semibold leading-snug">{t.title}</h2>
      <p className="text-sm text-muted-foreground">{t.does}</p>
      <div className="flex flex-wrap gap-1.5">
        {t.apps.length ? t.apps.map(a => <AppChip key={a.serviceId} a={a} />) : <span className="text-xs text-muted-foreground">No app needed</span>}
      </div>
      {!!missing.length && <p className="text-xs text-muted-foreground">{CHIEF} asks you to connect {missing.join(" and ")} first.</p>}
      <Button size="sm" variant="outline" className="mt-auto self-start" onClick={() => startChief({ message: message(t as Template) })}>Start with {CHIEF}</Button>
    </div>
  )
}

function TemplatesPage() {
  const q = useApi<Data>("templates")
  const [job, setJob] = useState<string>(() => new URLSearchParams(location.search).get("job") || "all")
  const pick = (k: string) => { setJob(k); replace(k === "all" ? "/playbooks" : `/playbooks?job=${k}`) }
  const jobs = [{ key: "all", name: "All", count: q.data?.templates.length ?? 0 }, ...(q.data?.jobs ?? []).filter(j => j.count)]
  const shown = (q.data?.templates ?? []).filter(t => job === "all" || t.job === job)
  const item = (on: boolean) => cn("flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm transition-colors", on ? "bg-primary font-semibold text-primary-foreground" : "hover:bg-muted")
  return (
    <Page title="Playbooks" description={`Ready-made agents, automations and apps. ${CHIEF} fits each one to your business, and nothing is built until you say so.`}>
      {q.isError ? <p className="text-sm text-muted-foreground">Playbooks did not load. Try again in a moment.</p> : !q.data ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map(i => <Skeleton key={i} className="h-44 rounded-xl" />)}</div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[190px_1fr]">
          <nav className="sticky top-4 hidden self-start rounded-xl border p-2 lg:block" aria-label="Jobs">
            {jobs.map(j => (
              <button key={j.key} className={item(job === j.key)} onClick={() => pick(j.key)}>
                <span className="flex-1">{j.name}</span><span className={cn("text-xs tabular-nums", job === j.key ? "" : "text-muted-foreground")}>{j.count}</span>
              </button>
            ))}
          </nav>
          <div className="min-w-0">
            <Tabs value={job} onValueChange={pick} className="mb-4 lg:hidden">
              <TabsList className="w-full overflow-x-auto">{jobs.map(j => <TabsTrigger key={j.key} value={j.key}>{j.name}</TabsTrigger>)}</TabsList>
            </Tabs>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{shown.map(t => <TemplateCard key={t.key} t={t} />)}</div>
          </div>
        </div>
      )}
    </Page>
  )
}

/** The old address: replaced by /playbooks (with its ?job=), so links made before the rename still work. */
function OldAddress() {
  useEffect(() => { replace(`/playbooks${location.search}`) }, [])
  return null
}

export default {
  screens: [{ path: "/playbooks", Component: TemplatesPage }, { path: "/templates", Component: OldAddress }],
  // main, beside Care (5.5) and Memory (5.6) on desktop; on a phone it falls past the tabs into More (manager, 13 Nov)
  nav: [{ label: "Playbooks", path: "/playbooks", icon: <LayoutGrid />, group: "main", order: 5.7 }],
} satisfies ClientFeature
