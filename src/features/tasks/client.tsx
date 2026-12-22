// Tasks: what Chief (and later every agent) does for the person, as a board by status: Needs you, Up
// next, Didn't work, Done, each column scrolling on its own; on a phone, one column at a time behind a status switcher.
// Every task has its own page with everything about it.
import { useState } from "react"
import { AtSign, Clock, ListChecks, MessageSquare, RotateCcw, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DangerButton, DetailBody, DetailHeader, DetailPanel, DetailRow, DetailSection } from "@/components/detail"
import { Input } from "@/components/ui/input"
import { Page } from "@/components/page"
import { Face, LEAD } from "@/face"
import { useIsMobile } from "@/hooks/use-mobile"
import { useWide } from "@/hooks/use-wide"
import { api, refresh, useApi } from "@/lib/api"
import { CHIEF } from "@/lib/product"
import { go, replace } from "@/lib/router"
import { cn } from "@/lib/utils"
import type { ClientFeature } from "@/features/types"
import { AppIcon, ByFace, CHIEF_BY, KindLine, phrase, STATUS, StatusMark, StatusPill, TaskCard, Dormant, byWord, taskKind, useChatTitle, when, type Event, type Status, type Task } from "./parts"

const recent = (t: Task) => Date.now() - +new Date(t.doneAt || t.createdAt) < 7 * 864e5
type Col = { key: string; title: string; s: Status; of: (t: Task) => boolean; empty: string }
const COLS: Col[] = [
  { key: "next", title: "Up next", s: "scheduled", of: t => t.status === "running" || t.status === "scheduled" || t.status === "held", empty: "None" },
  { key: "failed", title: "Didn't work", s: "failed", of: t => t.status === "failed" && recent(t), empty: "None" },
  { key: "done", title: "Done", s: "done", of: t => ["done", "declined", "cancelled"].includes(t.status) || (t.status === "failed" && !recent(t)), empty: "None" },
]
/** Running first, then the soonest; everything else newest first (the server's order). */
const sorted = (col: Col, list: Task[]) => col.key === "next" ? [...list].sort((a, b) => (a.status === "running" ? -1 : b.status === "running" ? 1 : (a.runAt ?? "").localeCompare(b.runAt ?? ""))) : list
/** A column's header is tinted only for a real alert: something waits, or something failed. */
const alert = (col: Col, n: number) => n > 0 && col.key === "failed"

/** Who asked, in words: "Chief · asked by you in “Quote for Ravi”". */
function WhoLine({ t }: { t: Task }) {
  const title = useChatTitle(t.chat)
  return <p className="flex min-w-0 items-center gap-1.5"><Face m={LEAD} size={14} /><span className="truncate">{CHIEF}{t.chat ? ` · asked by you in ${title ? `“${title}”` : "a chat"}` : ""}</span></p>
}

/** One task on the board: its app and kind, what, what for, who it reaches, who asked, when; a failure in the app's words. */
/** `compact` (a task is open beside the board): the app and kind, the title, when, and the one button; the panel has the rest. */
function Tile({ t, selected, compact }: { t: Task; selected?: boolean; compact?: boolean }) {
  const [busy, setBusy] = useState(false), phone = useIsMobile()
  const open = () => (phone ? go : replace)(`/tasks/${t.id}`)
  async function retry(e: React.MouseEvent) {
    e.stopPropagation(); setBusy(true)
    try { await api(`tasks/${t.id}/retry`, { body: {} }) } catch { /* the card shows the new error */ } finally { setBusy(false); refresh("tasks", "activity") }
  }
  return (
    <div role="link" tabIndex={0} onClick={open} onKeyDown={e => e.key === "Enter" && open()}
      aria-current={selected || undefined}
      className={cn("flex cursor-pointer flex-col gap-2.5 rounded-xl border bg-card p-4 text-left hover:bg-muted/30", selected && "ring-2 ring-foreground")}>
      <div className="flex items-center gap-2">
        <KindLine icon={t.icon} app={t.app ?? (t.kind === "ask" ? CHIEF : null)} label={taskKind(t)} face={t.kind === "ask" ? <Face m={LEAD} size={16} /> : undefined} />
        <span className="ml-auto"><StatusMark s={t.status} /></span>
      </div>
      <p className="line-clamp-2 text-sm font-medium">{t.title}</p>
      {t.purpose && !compact && <p className="line-clamp-2 text-xs"><span className="text-muted-foreground">For: </span>{t.purpose}</p>}
      <div className="flex flex-col gap-1 text-xs text-muted-foreground">
        {t.to && !compact && <p className="flex min-w-0 items-center gap-1.5"><AtSign className="size-3.5 shrink-0" /><span className="truncate">{t.to}</span></p>}
        {!compact && <WhoLine t={t} />}
        <p className={cn("flex items-center gap-1.5", (t.status === "running" || t.status === "scheduled") && "text-info")}><Clock className="size-3.5 shrink-0" />{phrase(t)}</p>
      </div>
      {t.status === "failed" && !compact && <p className="line-clamp-2 rounded-md bg-destructive/10 px-2 py-1.5 text-xs text-destructive">{t.result || "No reason was given."}</p>}
      {t.status === "needs" && <Button size="sm" className="self-start" onClick={e => { e.stopPropagation(); open() }}>Review</Button>}
      {t.status === "failed" && <Button size="sm" variant="outline" className="self-start" disabled={busy} onClick={retry}><RotateCcw />{busy ? "Trying…" : "Try again"}</Button>}
    </div>
  )
}

/** One plain header for every column: its status icon, its name, its count; a red count only when something failed. */
function ColumnHead({ col, n }: { col: Col; n: number }) {
  return (
    <div className="flex items-center gap-2 px-1 pb-1">
      <StatusMark s={col.s} />
      <h2 className="text-sm font-semibold">{col.title}</h2>
      <span className={cn("ml-auto min-w-6 rounded-full px-2 py-0.5 text-center text-xs font-medium tabular-nums", alert(col, n) ? "bg-destructive text-white" : "bg-background text-muted-foreground")}>{n}</span>
    </div>
  )
}

function Tasks({ params }: { params: Record<string, string> }) {
  const phone = useIsMobile(), wide = useWide()
  const q = useApi<Task[]>("tasks", { every: 5_000 })
  const [find, setFind] = useState("")
  const needle = find.trim().toLowerCase()
  const all = (q.data ?? []).filter(t => !needle || [t.title, t.purpose, t.to, t.app, t.action, t.ask].some(v => v?.toLowerCase().includes(needle)))
  const cols = COLS.map(c => ({ c, list: sorted(c, all.filter(c.of)) }))
  const [pick, setPick] = useState<string | null>(() => new URLSearchParams(location.search).get("col"))
  const current = pick ?? cols.find(x => x.list.length)?.c.key ?? "next"
  const sel = params.id ? Number(params.id) : null

  // every hook before the phone's early return: a tap from the board to a task on a phone crashed the screen (P130)
  const waiting = useApi<{ n: number }>("needs/count", { every: 10_000 }).data?.n ?? 0
  if (phone && sel) return <TaskDetail id={sel} />
  const search = (
    <label className="relative block"><Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input type="search" value={find} onChange={e => setFind(e.target.value)} placeholder="Search tasks" aria-label="Search tasks" className="h-8 w-full pl-8 sm:w-60" /></label>
  )
  // on a phone the search sits in the page, full width, so the header never runs off the screen
  const actions = <>
    {waiting > 0 && <Button size="sm" variant="outline" className="border-warning/40 text-warning" onClick={() => go("/needs")}><StatusMark s="needs" />{waiting} wait{waiting === 1 ? "s" : ""} on you</Button>}
    {!phone && search}
    <Button size="sm" variant="outline" onClick={() => go("/chief/new")}>Ask {CHIEF}</Button>
  </>
  const description = undefined
  if (q.isLoading || q.isError) return (
    <Page title="Tasks" description={description} actions={actions}>
      {q.isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : <p className="text-sm text-muted-foreground">This could not be loaded. <button className="underline" onClick={() => q.refetch()}>Try again</button></p>}
    </Page>
  )

  // nothing at all yet: one quiet line, no empty board
  if (!q.data?.length && !sel) return <Page title="Tasks" actions={<Button size="sm" variant="outline" onClick={() => go("/chief/new")}>Ask {CHIEF}</Button>}><Dormant text="No tasks yet" /></Page>

  if (phone) {
    const col = cols.find(x => x.c.key === current)!
    return (
      <Page title="Tasks" description={description} actions={actions}>
        <div className="flex flex-col gap-4">
          {search}
          <div className="grid grid-cols-3 gap-2" role="tablist" aria-label="Task status">
            {cols.map(({ c, list }) => (
              <button key={c.key} role="tab" aria-selected={c.key === current} onClick={() => setPick(c.key)}
                className={cn("flex flex-col gap-1.5 rounded-xl border p-3 text-left", c.key === current && "border-foreground")}>
                <span className="flex items-center justify-between"><StatusMark s={c.s} /><span className={cn("min-w-6 rounded-full px-1.5 text-center text-sm font-medium tabular-nums", alert(c, list.length) && "bg-destructive text-white")}>{list.length}</span></span>
                <span className={cn("text-sm whitespace-nowrap", c.key === current && "font-semibold")}>{c.title}</span>
              </button>
            ))}
          </div>
          <div className="flex flex-col gap-3">
            {col.list.map(t => <Tile key={t.id} t={t} />)}
            {!col.list.length && <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">{needle ? "No match" : col.c.empty}</p>}
          </div>
        </div>
      </Page>
    )
  }
  // the board is the screen even with a task open beside it: no Back here (the panel closes with its own button)
  return (
    <Page title="Tasks" description={description} actions={actions} width="full" back={false}>
      <div className={cn("grid h-[calc(100dvh-11rem)] min-h-[440px] gap-4", sel && wide && "grid-cols-[minmax(0,1fr)_400px]")}>
        <div className={cn("grid min-h-0 min-w-0 grid-flow-col gap-5 overflow-x-auto pb-1", sel && wide ? "auto-cols-[minmax(190px,1fr)]" : "auto-cols-[minmax(260px,1fr)]")}>
          {cols.map(({ c, list }) => (
            <section key={c.key} className="flex min-h-0 flex-col gap-3 rounded-2xl border bg-muted p-3" aria-label={c.title}>
              <ColumnHead col={c} n={list.length} />
              <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-0.5">
                {list.map(t => <Tile key={t.id} t={t} selected={t.id === sel} compact={!!sel && wide} />)}
                {!list.length && <p className="rounded-xl border border-dashed bg-background p-3 text-xs text-muted-foreground">{needle ? "No match" : c.empty}</p>}
              </div>
            </section>
          ))}
        </div>
        {/* held to the board's height, so it scrolls inside it */}
        <DetailPanel open={!!sel} onClose={() => replace("/tasks")} label="The selected task" className="max-h-full">{sel && <TaskBody id={sel} />}</DetailPanel>
      </div>
    </Page>
  )
}

// ---------- one task ----------

const CHANGE: Record<Task["change"], string> = { read: "Reads only", reach: "Sends to someone", delete: "Deletes something", change: "Changes something", ask: `${CHIEF} works on it at the set time` }
/** One step of a task's history, from its receipts. */
const step = (e: Event) => e.person ? e.what.replace(/\s*"[^"]*"/, "").trim() : e.ok ? "Ran it: done" : `Ran it: didn't work${e.detail ? `. ${e.detail}` : ""}`
const dot = (e: Event) => !e.ok ? "bg-destructive" : e.person ? "bg-muted-foreground" : "bg-success"


function useTask(id: number) {
  const q = useApi<Task & { history: Event[] }>(`tasks/${id}`, { every: 3_000 })
  const conns = useApi<{ app: string; status: string; account: string }[]>("connections")
  const t = q.data
  return { q, t, chatTitle: useChatTitle(t?.chat), account: t?.app ? conns.data?.find(c => c.app === t.app && c.status === "ok")?.account : undefined }
}

/** Cancel a scheduled task: the danger action, alone at the bottom, asking once more (it cannot be undone). */
function CancelTask({ t }: { t: Task }) {
  const [sure, setSure] = useState(false), [busy, setBusy] = useState(false)
  async function cancel() {
    if (!sure) return setSure(true)
    setBusy(true)
    try { await api(`tasks/${t.id}/cancel`, { body: {} }) } finally { setBusy(false); setSure(false); refresh("tasks", "activity") }
  }
  return <div className="flex flex-col gap-1.5"><DangerButton onClick={cancel} disabled={busy}>{busy ? "Cancelling…" : sure ? "Tap again to cancel it for good" : "Cancel this task"}</DangerButton>{sure && <p className="text-center text-xs text-muted-foreground">Nothing will run. This cannot be undone.</p>}</div>
}

/** Everything about one task, in the shared detail parts: the task (its card and actions), about it, its history. */
function TaskSections({ t, chatTitle, account }: { t: Task & { history: Event[] }; chatTitle?: string; account?: string }) {
  return (
    <DetailBody>
      <DetailSection title="The task" bare><TaskCard task={t} inPanel /></DetailSection>
      <DetailSection title="About">
        <DetailRow label="What it does">{CHANGE[t.change]}</DetailRow>
        {t.app && <DetailRow label="Where"><span className="inline-flex items-center gap-1.5"><AppIcon src={t.icon} />{t.app}{account ? ` · ${account}` : ""}</span></DetailRow>}
        {t.to && <DetailRow label="Who it reaches">{t.to}</DetailRow>}
        {t.purpose && <DetailRow label="What it's for">{t.purpose}</DetailRow>}
        <DetailRow label="Asked by">{t.chat ? <button className="underline" onClick={() => go(`/chief/${t.chat}`)}>You, in “{chatTitle ?? "a chat"}”</button> : CHIEF}</DetailRow>
        <DetailRow label="Done by"><span className="inline-flex items-center gap-1.5"><ByFace by={CHIEF_BY} size={18} />{CHIEF} · {byWord(CHIEF_BY)}</span></DetailRow>
        <DetailRow label="Asked">{when(t.createdAt)}</DetailRow>
        {t.settledAt && <DetailRow label="Decided">{when(t.settledAt)}</DetailRow>}
        {t.runAt && ["scheduled", "held"].includes(t.status) && <DetailRow label="Runs"><span className="text-info">{when(t.runAt)}</span></DetailRow>}
        {t.doneAt && <DetailRow label="Ran">{when(t.doneAt)}</DetailRow>}
        {t.link && <DetailRow label="Result"><a className="underline" href={t.link} target="_blank" rel="noreferrer">Open in {t.app}</a></DetailRow>}
      </DetailSection>
      <DetailSection title="History" bare>
        <ol className="flex flex-col gap-3 text-sm">
          <li className="flex items-start gap-2.5"><span className="mt-1.5 size-2 shrink-0 rounded-full bg-warning" /><p><span className="font-medium">{CHIEF}</span> {t.kind === "ask" ? `set it for ${t.runAt ? when(t.runAt) : "later"}` : t.needId || t.why ? "asked you first" : t.runAt ? `set it for ${when(t.runAt)}` : "ran it"} <span className="text-muted-foreground">· {when(t.createdAt)}</span></p></li>
          {t.history.map(e => <li key={e.id} className={cn("flex items-start gap-2.5", !e.ok && "text-destructive")}><span className={cn("mt-1.5 size-2 shrink-0 rounded-full", dot(e))} /><p><span className="font-medium">{e.agent}</span> {step(e).replace(/^./, c => c.toLowerCase())} <span className="text-muted-foreground">· {when(e.at)}</span></p></li>)}
        </ol>
      </DetailSection>
      {t.chat && <Button variant="outline" onClick={() => go(`/chief/${t.chat}`)}><MessageSquare />Open the chat it came from</Button>}
      {t.status === "scheduled" && <CancelTask t={t} />}
    </DetailBody>
  )
}

const TaskIcon = ({ t, size }: { t: Task; size: number }) => t.kind === "ask" ? <Face m={LEAD} size={size} /> : <AppIcon src={t.icon} size={size} className="rounded-md" />

/** A task in the detail panel beside the board (or its sheet). */
function TaskBody({ id }: { id: number }) {
  const { q, t, chatTitle, account } = useTask(id)
  if (!t) return <p className="p-6 text-sm text-muted-foreground">{q.isLoading ? "Loading…" : "This task is not here."}</p>
  return <>
    <DetailHeader icon={<TaskIcon t={t} size={40} />} title={t.title} subtitle={`${t.app ?? CHIEF} · ${taskKind(t)} · task #${t.id}`} state={<StatusPill s={t.status} />} />
    <TaskSections t={t} chatTitle={chatTitle} account={account} />
  </>
}

/** A task as its own screen on a phone, with the shared Back. */
function TaskDetail({ id }: { id: number }) {
  const { q, t, chatTitle, account } = useTask(id)
  return (
    <Page title={t?.title ?? "Task"} back="/tasks" description={t && <span className="flex flex-wrap items-center gap-2"><StatusPill s={t.status} />{t.app ?? CHIEF} · {taskKind(t)} · task #{t.id}</span>}>
      {t ? <div className="[&>div]:px-0"><TaskSections t={t} chatTitle={chatTitle} account={account} /></div> : <p className="text-sm text-muted-foreground">{q.isLoading ? "Loading…" : "This task is not here."}</p>}
    </Page>
  )
}

export default {
  screens: [{ path: "/tasks", Component: Tasks }, { path: "/tasks/:id", Component: Tasks }],
  nav: [{ label: "Tasks", path: "/tasks", icon: <ListChecks />, group: "main", order: 3 }],
} satisfies ClientFeature
