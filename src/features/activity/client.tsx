// Activity: the log of everything done (what we have, what we need, problems visible). On top, today's
// numbers from real rows: done, didn't work, your decisions, what waits on you. Then the log by day, filterable by
// what didn't work, who did it and which app: a table on desktop, a list on a phone. A row opens its task.
import { createContext, useContext, useState } from "react"
import { ChevronRight, CircleCheck, CircleDot, CircleX, ExternalLink, History, Search, UserRound } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Page } from "@/components/page"
import { DetailBody, DetailHeader, DetailPanel, DetailRow, DetailSection } from "@/components/detail"
import { useWide } from "@/hooks/use-wide"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Face, Group, LEAD, type Member } from "@/face"
import { useIsMobile } from "@/hooks/use-mobile"
import { useApi, useSend } from "@/lib/api"
import { CHIEF, SHOW_CREDITS } from "@/lib/product"
import { go } from "@/lib/router"
import { cn } from "@/lib/utils"
import { AppIcon, clock, dayName, Dormant, STATUS, TaskCard, when, type Event, type Task } from "@/features/tasks/parts"
import type { ClientFeature } from "@/features/types"

/** Each row is one of three: work done, work that didn't work, or a decision of the person's. */
const RESULT = {
  done: { icon: CircleCheck, word: "Done", text: "text-success", soft: "bg-success/10" },
  failed: { icon: CircleX, word: "Didn't work", text: "text-destructive", soft: "bg-destructive/10" },
  decision: { icon: CircleDot, word: "Decision", text: "text-muted-foreground", soft: "bg-muted" },
}
const resultOf = (e: Event) => (!e.ok ? "failed" : e.person ? "decision" : "done") as keyof typeof RESULT
function Result({ e }: { e: Event }) {
  const r = RESULT[resultOf(e)]
  return <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap", r.text, r.soft)}><r.icon className="size-3.5" />{r.word}</span>
}
// Care's three faces, from Care's own crew.ts, found by path: Activity works with or without Care.
const careMod = Object.values(import.meta.glob<{ CARE: string; CREW_IDS: string[] }>("../care/crew.ts", { eager: true }))[0]
/** Who wrote each name, from the server: Captain, Care, a person, an agent with its face, or gone (deleted or unknown). */
type WhoInfo = { who: "captain" | "care" | "person" | "agent" | "gone"; face?: string; kind?: string }
const Faces = createContext<Record<string, WhoInfo>>({})
const AGENT_LOOK: Record<string, Member["kind"]> = { browser: "browser", automation: "flow" }
/** Every row has a face: Captain's, an agent's own, Care's three, a person, or a quiet dot for a deleted agent. */
function AuthorFace({ name, size = 22, info }: { name: string; size?: number; info?: WhoInfo }) {
  const known = useContext(Faces)[name]
  const w = info ?? known ?? (name === CHIEF || name === "Chief" ? { who: "captain" } : careMod && name === careMod.CARE ? { who: "care" } : name === "You" ? { who: "person" } : { who: "gone" })
  if (w.who === "captain") return <Face m={LEAD} size={size} />
  if (w.who === "care" && careMod) return <Group crew={careMod.CREW_IDS.map(id => ({ id, name: id }) as Member)} size={size} />
  if (w.who === "agent") return <Face m={{ id: w.face ?? name, name, kind: AGENT_LOOK[w.kind ?? ""] ?? "ai" }} size={size} />
  const box = { width: size, height: size }
  if (w.who === "person") return <span className="grid shrink-0 place-items-center rounded-full bg-muted" style={box}><UserRound className="size-3.5 text-muted-foreground" /></span>
  return <span className="grid shrink-0 place-items-center rounded-full border border-dashed" style={box} title="No longer here"><span className="size-1.5 rounded-full bg-muted-foreground/60" /></span>
}
const Who = ({ e, size = 22 }: { e: Event; size?: number }) => <AuthorFace name={e.agent} size={size} />
/** The name as the receipt wrote it; a deleted agent's is faded beside its dashed dot (and "A deleted agent" if it had none). */
function WhoName({ e }: { e: Event }) {
  const gone = useContext(Faces)[e.agent]?.who === "gone"
  return <span className={cn("min-w-0 break-words", gone && "text-muted-foreground/70")} title={gone ? "No longer here" : undefined}>{e.agent || "A deleted agent"}</span>
}
const where = (e: Event) => e.app && (e.to ? `${e.app} → ${e.to}` : e.app)
const open = (e: Event) => e.taskId && go(`/tasks/${e.taskId}`)

/** The selected row, in the shared detail panel: beside the log on desktop, a sheet on a phone. */
function EventDetail({ e }: { e: Event }) {
  const task = useApi<Task>(`tasks/${e.taskId}`, { enabled: !!e.taskId, every: 5_000 }).data
  return <>
    <DetailHeader icon={<Who e={e} size={40} />} title={e.what} subtitle={`${e.agent || "A deleted agent"} · ${when(e.at)}`} state={<Result e={e} />} />
    <DetailBody>
      {!e.ok && e.detail && <p className="rounded-xl bg-destructive/10 p-3 text-sm text-destructive">{e.detail}</p>}
      <DetailSection title="Details">
        <DetailRow label="Who"><WhoName e={e} /></DetailRow>
        {e.app && <DetailRow label="Where"><span className="inline-flex items-center gap-1.5"><AppIcon src={e.icon} />{e.app}</span></DetailRow>}
        {e.to && <DetailRow label="Who it reached">{e.to}</DetailRow>}
        <DetailRow label="When">{when(e.at)}</DetailRow>
        {e.link && <DetailRow label="Result"><a className="inline-flex items-center gap-1 underline" href={e.link} target="_blank" rel="noreferrer">Open in {e.app}<ExternalLink className="size-3.5" /></a></DetailRow>}
      </DetailSection>
      {task && <DetailSection title="The task" bare><div className="flex flex-col gap-2"><TaskCard task={task} /><Button variant="outline" onClick={() => open(e)}>Open the task</Button></div></DetailSection>}
    </DetailBody>
  </>
}

function Stat({ n, label, tone, onClick, on }: { n: number | undefined; label: string; tone?: "success" | "failed" | "needs"; onClick?: () => void; on?: boolean }) {
  const alert = !!n && tone && tone !== "success"
  const look = tone === "failed" ? STATUS.failed : tone === "needs" ? STATUS.needs : tone === "success" ? STATUS.done : null
  return (
    <button onClick={onClick} disabled={!onClick} className={cn("flex flex-col items-start gap-0.5 rounded-xl border p-3 text-left", alert && look?.soft, on && "border-foreground", !onClick && "cursor-default")}>
      <span className={cn("text-2xl font-semibold tabular-nums", look && n ? look.text : "")}>{n ?? "…"}</span>
      <span className={cn("text-xs text-muted-foreground", alert && look?.text)}>{label}</span>
    </button>
  )
}

type Recap = {
  week: "this" | "last"; since: string; until: string; done: number; failed: number; decisions: number; care: number
  byWho: { name: string; who?: WhoInfo["who"]; kind: string | null; face: string | null; done: number; failed: number; examples: string[] }[]
  needs: { asked: number; answered: number; waiting: number; avgMinutes: number | null }; credits: number | null
}
type Range = { since: string; until: string; agent?: string; problems?: boolean; label: string }
const fmt = (n: number) => n.toLocaleString("en-US")
const minutes = (m: number) => (m < 60 ? `${m} min` : `${Math.round(m / 6) / 10} h`)

/** "This week" (or last): every number from real rows, and a tap narrows the log below to the rows behind it. */
function RecapStrip({ week, setWeek, show }: { week: "this" | "last"; setWeek: (w: "this" | "last") => void; show: (r: Range) => void }) {
  const r = useApi<Recap>(`activity/recap?week=${week}`, { every: 30_000 }).data
  const span = r ? `${new Date(r.since).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })} to ${week === "this" ? "now" : new Date(+new Date(r.until) - 1).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}` : ""
  const range = (extra: Partial<Range> & { label: string }) => r && show({ since: r.since, until: r.until, ...extra })
  return (
    <section className="flex flex-col gap-3" aria-label="Recap">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{week === "this" ? "This week" : "Last week"} <span className="text-sm font-normal text-muted-foreground">{span}</span></h2>
        <div className="flex rounded-lg border p-0.5" role="tablist" aria-label="Week">
          {(["this", "last"] as const).map(w => <button key={w} role="tab" aria-selected={week === w} onClick={() => setWeek(w)} className={cn("rounded-md px-3 py-1 text-sm", week === w ? "bg-foreground text-background" : "text-muted-foreground")}>{w === "this" ? "This week" : "Last week"}</button>)}
        </div>
      </div>
      <div className={cn("grid grid-cols-2 gap-2", SHOW_CREDITS && r?.credits != null ? "md:grid-cols-4" : "md:grid-cols-3")}>
        <Stat n={r?.done} label="Done" tone="success" onClick={() => range({ label: "Done" })} />
        <Stat n={r?.failed} label={r?.care ? `Didn't work · Care fixed ${r.care}` : "Didn't work"} tone="failed" onClick={() => range({ problems: true, label: "Didn't work" })} />
        <Stat n={r?.needs.asked} label={r ? `Waited on you${r.needs.avgMinutes !== null ? ` · ${minutes(r.needs.avgMinutes)} avg` : ""}${r.needs.waiting ? ` · ${r.needs.waiting} open` : ""}` : "Waited on you"} tone={r?.needs.waiting ? "needs" : undefined} onClick={() => (r?.needs.waiting ? go("/needs") : range({ agent: "You", label: "Your decisions" }))} />
        {SHOW_CREDITS && r?.credits != null && <Stat n={r.credits} label="Credits spent" onClick={() => go("/settings")} />}
      </div>
      {!!r?.byWho.length && (
        <div className="flex flex-col divide-y overflow-hidden rounded-xl border">
          {r.byWho.map(w => (
            <button key={w.name} onClick={() => range({ agent: w.name, label: w.name })} className="flex items-center gap-3 p-3 text-left hover:bg-muted/40">
              {w.face ? <Face m={{ id: w.face, name: w.name, kind: w.kind === "browser agent" ? "browser" : w.kind === "automation" ? "flow" : "ai" }} size={26} /> : <AuthorFace name={w.name} size={26} info={w.who ? { who: w.who } : undefined} />}
              <div className="min-w-0 flex-1">
                <p className="text-sm"><span className="font-medium">{w.name}</span>{w.kind && <span className="text-muted-foreground"> · {w.kind}</span>}</p>
                {w.examples.length > 0 && <p className="truncate text-xs text-muted-foreground">{w.examples.join(", ")}</p>}
              </div>
              <span className="shrink-0 text-sm tabular-nums">{fmt(w.done)} done{w.failed ? <span className="text-destructive"> · {w.failed} didn't work</span> : null}</span>
            </button>
          ))}
        </div>
      )}
      {r && !r.done && !r.failed && !r.needs.asked && <p className="text-sm text-muted-foreground">Nothing {week === "this" ? "this week" : "last week"}</p>}
    </section>
  )
}

/** One-time, the first workspace's Owner only: entries our automatic checks left in the log, counted, then hidden on a tap. */
function CheckCleanup() {
  const q = useApi<{ count: number }>("activity/cleanup")
  const hide = useSend<{ hidden: number }>("activity/cleanup", ["activity"])
  const n = q.data?.count ?? 0
  if (!n && !hide.data) return null
  if (hide.data) return <p className="rounded-xl border p-4 text-sm text-muted-foreground">Hid {hide.data.hidden.toLocaleString()} {hide.data.hidden === 1 ? "entry" : "entries"} from our automatic checks.</p>
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4">
      <p className="text-sm">{n.toLocaleString()} {n === 1 ? "entry" : "entries"} from automatic checks</p>
      <div className="flex items-center gap-2">
        {hide.error && <span className="text-sm text-destructive">{hide.error.message}</span>}
        <Button size="sm" variant="outline" disabled={hide.isPending} onClick={() => hide.mutate(undefined)}>Hide {n === 1 ? "it" : `all ${n.toLocaleString()}`}</Button>
      </div>
    </div>
  )
}

function Activity() {
  const phone = useIsMobile(), wide = useWide()
  const [agent, setAgent] = useState("all"), [app, setApp] = useState("all"), [problems, setProblems] = useState(false)
  const [find, setFind] = useState(""), [picked, setPicked] = useState<number | null>(null)
  const [week, setWeek] = useState<"this" | "last">(() => (new URLSearchParams(location.search).get("week") === "last" ? "last" : "this"))
  const [range, setRange] = useState<Range | null>(null)
  const query = new URLSearchParams({ ...(agent !== "all" && { agent }), ...(app !== "all" && { app }), ...(problems && { problems: "1" }), ...(range && { since: range.since, until: range.until }) }).toString()
  const show = (r: Range) => { setRange(r); setAgent(r.agent ?? "all"); setProblems(!!r.problems); setPicked(null) }
  const q = useApi<{ agents: string[]; apps: { name: string; icon: string | null }[]; events: Event[]; faces?: Record<string, WhoInfo> }>(`activity${query ? `?${query}` : ""}`, { every: 15_000 })
  const needle = find.trim().toLowerCase()
  const shown = (q.data?.events ?? []).filter(e => !needle || [e.what, e.agent, e.app, e.to, e.detail].some(v => v?.toLowerCase().includes(needle)))
  const selected = shown.find(e => e.id === picked)
  const days: [string, Event[]][] = []
  for (const e of shown) { const d = dayName(e.at); if (days.at(-1)?.[0] === d) days.at(-1)![1].push(e); else days.push([d, [e]]) }
  const filtered = agent !== "all" || app !== "all" || problems || !!needle || !!range

  return (
    <Faces.Provider value={q.data?.faces ?? {}}>
    <Page title="Activity" width="full"
      actions={<label className="relative"><Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input type="search" value={find} onChange={e => setFind(e.target.value)} placeholder="Search activity" aria-label="Search activity" className="h-8 w-full pl-8 sm:w-64" /></label>}>
    {q.data && !q.data.events.length && !filtered && !q.data.agents.length ? <Dormant text="Nothing done yet" /> :
    <div className="flex flex-col gap-4">
      <CheckCleanup />
      <RecapStrip week={week} setWeek={w => { setWeek(w); setRange(null) }} show={show} />
      <h2 className="mt-2 text-base font-semibold">The log</h2>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-lg border p-0.5" role="tablist" aria-label="Show">
          {[["All", false], ["Didn't work", true]].map(([label, v]) => (
            <button key={String(label)} role="tab" aria-selected={problems === v} onClick={() => setProblems(v as boolean)} className={cn("rounded-md px-3 py-1 text-sm", problems === v ? "bg-foreground text-background" : "text-muted-foreground")}>{label as string}</button>
          ))}
        </div>
        {(q.data?.agents.length ?? 0) > 1 && (
          <Select value={agent} onValueChange={setAgent}>
            <SelectTrigger size="sm" className="w-36" aria-label="Who did it"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="all">Everyone</SelectItem>{q.data!.agents.map(a => <SelectItem key={a} value={a}><span className="flex items-center gap-2"><AuthorFace name={a} size={16} />{a}</span></SelectItem>)}</SelectContent>
          </Select>
        )}
        {(q.data?.apps.length ?? 0) > 1 && (
          <Select value={app} onValueChange={setApp}>
            <SelectTrigger size="sm" className="w-36" aria-label="Which app"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="all">Every app</SelectItem>{q.data!.apps.map(a => <SelectItem key={a.name} value={a.name}>{a.name}</SelectItem>)}</SelectContent>
          </Select>
        )}
        {range && <span className="rounded-full bg-muted px-2.5 py-1 text-xs">{week === "this" ? "This week" : "Last week"}: {range.label}</span>}
        {filtered && <Button size="sm" variant="ghost" onClick={() => { setAgent("all"); setApp("all"); setProblems(false); setFind(""); setRange(null) }}>Clear</Button>}
      </div>
      {q.isLoading && <p className="text-sm text-muted-foreground">Loading…</p>}
      {q.isError && <p className="text-sm text-muted-foreground">This could not be loaded. <button className="underline" onClick={() => q.refetch()}>Try again</button></p>}
      {q.data && !shown.length && <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">{filtered ? (problems ? "Nothing failed" : "Nothing matches") : "Nothing yet"}</p>}

      {!phone && days.length > 0 && (
        <div className={cn("grid items-start gap-4", selected && wide && "grid-cols-[minmax(0,1fr)_400px]")}>
        <div className="min-w-0 overflow-hidden rounded-xl border">
          <Table>
            <TableHeader><TableRow><TableHead className="w-16">Time</TableHead><TableHead className="w-28">Who</TableHead><TableHead>What</TableHead>{!(selected && wide) && <TableHead className="w-64">Where</TableHead>}<TableHead className="w-32">Result</TableHead></TableRow></TableHeader>
            <TableBody>
              {days.map(([d, list]) => [
                <TableRow key={d} className="bg-muted/40 hover:bg-muted/40"><TableCell colSpan={selected && wide ? 4 : 5} className="py-1.5 text-xs font-medium text-muted-foreground">{d}</TableCell></TableRow>,
                ...list.map(e => (
                  <TableRow key={e.id} onClick={() => setPicked(p => (p === e.id ? null : e.id))} data-state={e.id === picked ? "selected" : undefined} className={cn("cursor-pointer", !e.ok && "bg-destructive/5")}>
                    <TableCell className="align-top text-xs text-muted-foreground tabular-nums">{clock(e.at)}</TableCell>
                    <TableCell className="align-top"><span className="flex items-center gap-2"><Who e={e} /><WhoName e={e} /></span></TableCell>
                    <TableCell className="align-top whitespace-normal"><p className={cn(e.person && "text-muted-foreground")}>{e.what}</p>{!e.ok && e.detail && <p className="mt-0.5 text-xs text-destructive">{e.detail}</p>}</TableCell>
                    {!(selected && wide) && <TableCell className="align-top whitespace-normal"><span className="flex items-start gap-1.5 text-sm"><AppIcon src={e.icon} className="mt-0.5" /><span className="min-w-0 break-words">{where(e) ?? <span className="text-muted-foreground">·</span>}</span></span></TableCell>}
                    <TableCell className="align-top"><span className="flex items-center gap-2"><Result e={e} />{e.link && <a href={e.link} target="_blank" rel="noreferrer" onClick={ev => ev.stopPropagation()} aria-label="Open in the app"><ExternalLink className="size-3.5" /></a>}</span></TableCell>
                  </TableRow>
                )),
              ])}
            </TableBody>
          </Table>
        </div>
        {wide && <DetailPanel open={!!selected} onClose={() => setPicked(null)} label="The selected entry">{selected && <EventDetail e={selected} />}</DetailPanel>}
        </div>
      )}
      {!wide && <DetailPanel open={!!selected} onClose={() => setPicked(null)} label="The selected entry">{selected && <EventDetail e={selected} />}</DetailPanel>}

      {phone && days.map(([d, list]) => (
        <section key={d} className="flex flex-col gap-1.5">
          <h2 className="text-sm font-medium text-muted-foreground">{d}</h2>
          <div className="flex flex-col divide-y overflow-hidden rounded-xl border">
            {list.map(e => (
              <div key={e.id} role="button" tabIndex={0} onClick={() => setPicked(e.id)} onKeyDown={k => k.key === "Enter" && setPicked(e.id)} className={cn("flex cursor-pointer items-start gap-3 p-3.5", !e.ok && "bg-destructive/5")}>
                <Who e={e} size={26} />
                <div className="min-w-0 flex-1">
                  <p className={cn("text-sm break-words", e.person && "text-muted-foreground")}>{e.what}</p>
                  <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground"><AppIcon src={e.icon} size={14} /><span className="truncate">{[clock(e.at), e.agent || "A deleted agent", where(e)].filter(Boolean).join(" · ")}</span></p>
                  {!e.ok && e.detail && <p className="mt-1 line-clamp-2 text-xs text-destructive">{e.detail}</p>}
                  <div className="mt-1.5"><Result e={e} /></div>
                </div>
                {e.link ? <a href={e.link} target="_blank" rel="noreferrer" onClick={ev => ev.stopPropagation()} className="flex shrink-0 items-center gap-1 pt-0.5 text-xs underline">Open<ExternalLink className="size-3" /></a>
                  : <ChevronRight className="mt-1 size-4 shrink-0 text-muted-foreground" />}
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>}
    </Page>
    </Faces.Provider>
  )
}

/** On Home (D217, slot side): "Done for you", the last five results every day, with who did each. On Mondays last week's
 *  numbers are the heading's line. Nothing on an empty workspace; a quiet line while nothing is done yet. */
function HomeBlock() {
  const q = useApi<{ events: Event[]; faces: Record<string, WhoInfo> }>("activity?results=5", { every: 30_000 })
  const agents = useApi<{ agents: unknown[] }>("agents", { every: 10_000 }).data
  const monday = new Date().getDay() === 1
  const r = useApi<Recap>("activity/recap?week=last", { enabled: monday }).data
  if (!q.data || !agents?.agents.length) return null
  const list = q.data.events.slice(0, 5)
  const week = monday && r && (r.done || r.failed || r.needs.asked)
    ? `Last week: ${[`${fmt(r.done)} done`, `${r.needs.answered} decision${r.needs.answered === 1 ? "" : "s"}`, ...(r.failed ? [`${r.failed} didn't work`] : [])].join(", ")}` : null
  return (
    <section>
      <h2 className="mb-2.5 flex items-center gap-2 text-[15px] font-semibold">Done for you
        {list.length > 0 && <button onClick={() => go("/activity")} className="ml-auto text-sm font-normal text-muted-foreground hover:text-foreground">See all in Activity</button>}</h2>
      {week && <button onClick={() => go("/activity?week=last")} className="-mt-1.5 mb-2.5 block text-left text-[13px] text-muted-foreground hover:text-foreground">{week}</button>}
      {list.length ? (
        <Faces.Provider value={q.data.faces}>
          <div className="divide-y overflow-hidden rounded-[14px] border">
            {list.map(e => (
              <button key={e.id} onClick={() => go(`/activity`)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/40">
                <Who e={e} size={22} />
                <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{e.what}</span><span className="block truncate text-[13px] text-muted-foreground">{e.agent}</span></span>
                <span className="shrink-0 text-xs text-muted-foreground">{doneWhen(e.at)}</span>
              </button>
            ))}
          </div>
        </Faces.Provider>
      ) : <p className="px-0.5 text-sm text-muted-foreground">What your crew finishes shows here.</p>}
    </section>
  )
}
/** "11:20 AM" today, "Yesterday", else the day. */
function doneWhen(iso: string) {
  const d = new Date(iso), days = Math.round((new Date(new Date().toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 86_400_000)
  return days === 0 ? d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : days === 1 ? "Yesterday" : d.toLocaleDateString([], { day: "numeric", month: "short" })
}

export default {
  Home: { order: 4, slot: "side", Component: HomeBlock },
  screens: [{ path: "/activity", Component: Activity }],
  nav: [{ label: "Activity", path: "/activity", icon: <History />, group: "main", order: 4 }],
} satisfies ClientFeature
