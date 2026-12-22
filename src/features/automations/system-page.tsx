// A system's own page (D379, 30 Nov, screen 2): automations that do
// one job together. Its header acts on every part (Pause both, Make both live, Delete both) through a part's own routes, which
// switch or delete the rest together on a person's tap (D359 steps 5 and 6). The middle draws the parts with what they share
// between them; then today across every part, the latest runs of each and what setting them up cost. No chat here: a change
// goes to the part it is about.
import { useState } from "react"
import { ArrowDown, ArrowRight, MoreHorizontal } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { BackButton } from "@/components/back"
import { api, refresh, useApi } from "@/lib/api"
import { go } from "@/lib/router"
import { cn } from "@/lib/utils"
import { AgentFace, moodOf, type AgentCard } from "@/features/agents/parts"
import { groupLine, partWord, togetherWords } from "@/features/agents/group"

type Step = { say: string; app?: { name: string; icon?: string } | null; mark?: string }
type Part = { n: number; say: string; agent: string | null; name?: string; starts: string | null; steps: Step[]; today: number }
type SysRun = { n: number; agent: string; id: number; status: string; recap: string | null; at: string }
type Sys = { id: string; name: string; parts: Part[]; shared: { app: string; field: string; label: string }[]; today: { runs: number; did: number; waits: number; failed: number }; runs: SysRun[]; setup: number | null }

const toneText = (t: string) => t === "warning" ? "text-warning" : t === "success" ? "text-success" : t === "info" ? "text-info" : "text-muted-foreground"
const runWords: Record<string, { text: string; tone: string }> = { done: { text: "Done", tone: "success" }, waits: { text: "Waits on you", tone: "warning" }, failed: { text: "Did not work", tone: "warning" }, stopped: { text: "Stopped", tone: "muted" }, running: { text: "Working now", tone: "info" } }
const clock = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })

function Faces({ parts, size }: { parts: AgentCard[]; size: number }) {
  return (
    <span className="relative flex shrink-0" style={{ width: size + (Math.min(parts.length, 3) - 1) * Math.round(size * 0.55), height: size }}>
      {parts.slice(0, 3).map((p, i) => <span key={p.id} className="absolute top-0 rounded-[14px] bg-background p-0.5" style={{ left: i * Math.round(size * 0.55) }}><AgentFace a={p} size={size} mood={moodOf(p)} /></span>)}
    </span>
  )
}

/** One part, drawn: its number and name, when it starts, its steps as small chips, its state, Open it. */
function PartCard({ p, card }: { p: Part; card?: AgentCard }) {
  if (!p.agent || !card) return (
    <div className="flex min-w-0 flex-1 flex-col gap-2 rounded-2xl border border-dashed bg-card p-4">
      <span className="flex items-center gap-2"><span className="flex size-5 items-center justify-center rounded-full bg-muted text-xs font-semibold">{p.n}</span><b className="truncate">{p.say || `Part ${p.n}`}</b></span>
      <span className="text-sm text-info">Being set up</span>
      <Skeleton className="h-6 w-2/3" />
    </div>
  )
  const w = partWord(card)
  return (
    <div className={cn("flex min-w-0 flex-1 flex-col gap-2 rounded-2xl border bg-card p-4", w.tone === "warning" && "border-warning/40")}>
      <span className="flex items-center gap-2"><span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-foreground text-xs font-semibold text-background">{p.n}</span><b className="truncate">{card.name}</b></span>
      {p.starts && <span className="text-sm text-muted-foreground">{p.starts}</span>}
      <span className="flex flex-wrap items-center gap-1.5 text-xs">
        {p.steps.map((s, i) => (
          <span key={i} className="flex items-center gap-1.5">
            {i > 0 && <ArrowRight className="size-3 text-muted-foreground" aria-hidden="true" />}
            <span className="flex max-w-[14rem] items-center gap-1.5 rounded-lg border bg-muted/40 px-2 py-1">
              {s.app?.icon ? <img src={s.app.icon} alt="" className="size-3.5 rounded-sm" /> : null}
              <span className="truncate">{s.say}</span>
            </span>
          </span>
        ))}
      </span>
      <span className="mt-auto flex items-center justify-between pt-1 text-sm">
        <span className={toneText(w.tone)}>{w.text}{p.today ? ` · ${p.today} today` : ""}</span>
        <Button size="sm" variant="outline" onClick={() => go(`/agents/${card.id}`)}>Open it</Button>
      </span>
    </div>
  )
}

/** What the parts share, between them: the file, its tab, the fields; a change to it is tested against every part. */
function SharedBox({ shared }: { shared: Sys["shared"] }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-2 rounded-2xl border-2 border-dashed border-success/50 bg-success/5 p-4 md:max-w-[17rem]">
      <span className="text-xs font-semibold text-success">Shared: every part uses this</span>
      {shared.map((x, i) => <span key={i} className="text-sm"><span className="text-muted-foreground">{x.field}: </span><b className="font-medium">{x.label}</b></span>)}
      <span className="text-xs text-muted-foreground">A change to it is tested against every part.</span>
    </div>
  )
}
const Join = () => (
  <span className="flex shrink-0 items-center justify-center text-muted-foreground" aria-hidden="true">
    <ArrowDown className="size-5 md:hidden" /><ArrowRight className="hidden size-5 md:block" />
  </span>
)

export function SystemPage({ params }: { params: Record<string, string> }) {
  const q = useApi<Sys>(`automations/systems/${params.id}`, { every: 15_000 }), list = useApi<{ agents: AgentCard[] }>("agents", { every: 15_000 })
  const [renaming, setRenaming] = useState(false), [deleting, setDeleting] = useState(false), [name, setName] = useState(""), [busy, setBusy] = useState(false)
  const s = q.data
  if (q.isError) return <div className="mx-auto max-w-3xl p-6"><BackButton fallback="/agents" /><p className="mt-4 text-muted-foreground">This group is not here any more.</p></div>
  if (!s) return <div className="mx-auto flex max-w-5xl flex-col gap-4 p-6"><Skeleton className="h-10 w-72" /><Skeleton className="h-24" /><Skeleton className="h-56" /></div>
  const cards = s.parts.map(p => list.data?.agents.find(a => a.id === p.agent)).filter((a): a is AgentCard => !!a)
  const g = { id: s.id, name: s.name, path: `/automations/systems/${s.id}`, size: s.parts.length }
  const line = groupLine(g, cards), waits = cards.reduce((t, a) => t + (a.last?.waits ?? 0), 0)
  const first = cards[0], built = cards.length === s.parts.length, draft = cards.some(a => a.draft), allPaused = built && cards.every(a => a.status === "paused") && !draft
  const act = async (what: () => Promise<unknown>, ok: string) => { setBusy(true); try { await what(); toast.success(ok) } catch (err) { toast.error((err as Error).message) } finally { setBusy(false); refresh("agents", "automations") } }
  const both = s.parts.length === 2 ? "both" : "all"
  const main = !first ? null
    : draft ? <Button disabled={!built || busy} onClick={() => act(() => api(`agents/${first.id}/pause`, { body: { paused: false } }), `${s.name} is live`)}>Make {both} live</Button>
    : allPaused ? <Button disabled={busy} onClick={() => act(() => api(`agents/${first.id}/pause`, { body: { paused: false } }), `${s.name} is running again`)}>Resume {both}</Button>
    : <Button variant="outline" disabled={!built || busy} onClick={() => act(() => api(`agents/${first.id}/pause`, { body: { paused: true } }), `${s.name} is paused`)}>Pause {both}</Button>
  // the parts drawn in order, what they share after the first
  const flow: React.ReactNode[] = []
  s.parts.forEach((p, i) => {
    if (i > 0) flow.push(<Join key={`j${i}`} />)
    flow.push(<PartCard key={p.n} p={p} card={cards.find(a => a.id === p.agent)} />)
    if (i === 0 && s.shared.length && s.parts.length > 1) { flow.push(<Join key="js" />); flow.push(<SharedBox key="shared" shared={s.shared} />) }
  })
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 py-5 md:px-8">
      <header className="flex flex-wrap items-center gap-3">
        <BackButton fallback="/agents" />
        {!!cards.length && <Faces parts={cards} size={40} />}
        <div className="flex min-w-0 flex-1 flex-col">
          <h1 className="truncate text-lg font-semibold">{s.name}</h1>
          <span className={cn("truncate text-sm", toneText(line.tone))}>{line.text} · {togetherWords(cards, s.parts.length)}</span>
        </div>
        {main && <span className="order-last w-full md:order-none md:w-auto [&>button]:w-full md:[&>button]:w-auto">{main}</span>}
        <span className="flex items-center gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" aria-label="More: rename, delete"><MoreHorizontal /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => { setName(s.name); setRenaming(true) }}>Rename</DropdownMenuItem>
              <DropdownMenuItem className="text-destructive" disabled={!first} onClick={() => setDeleting(true)}>Delete {both}</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </span>
      </header>

      {!!waits && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-warning/40 bg-warning/10 px-4 py-2.5 text-sm text-warning">
          <b>{waits} {waits === 1 ? "thing waits" : "things wait"} for your OK</b>
          <span>from {cards.filter(a => a.last?.waits).map(a => a.name).join(" and ")}</span>
          <Button size="sm" variant="outline" className="ml-auto" onClick={() => go("/needs")}>Review</Button>
        </div>
      )}

      <section className="grid grid-cols-2 gap-3 md:grid-cols-4" aria-label="Today">
        {[[s.today.runs, `runs today, ${both} parts`], [s.today.did, "did something"], [s.today.waits, "wait on you"], [s.today.failed, "did not work"]].map(([n, w], i) => (
          <div key={i} className="flex flex-col rounded-xl border bg-card px-4 py-3">
            <span className={cn("text-2xl font-semibold", i === 2 && Number(n) > 0 && "text-warning", i === 3 && Number(n) > 0 && "text-warning")}>{n}</span>
            <span className="text-sm text-muted-foreground">{w}</span>
          </div>
        ))}
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold text-muted-foreground">How it works together</h2>
        <div className="flex flex-col items-stretch gap-2 md:flex-row md:items-center">{flow}</div>
      </section>

      <section className="flex flex-col rounded-2xl border bg-card px-4 py-3">
        <h2 className="pb-1 text-sm font-semibold text-muted-foreground">Latest runs</h2>
        {!s.runs.length && <span className="py-2 text-sm text-muted-foreground">No runs yet.</span>}
        {s.runs.map(r => { const w = runWords[r.status] ?? { text: r.status, tone: "muted" }; return (
          <button key={`${r.agent}-${r.id}`} onClick={() => go(`/agents/${r.agent}/work`)} className="grid min-h-11 grid-cols-[22px_minmax(0,1fr)_auto] items-center gap-3 border-t py-2 text-left text-sm first-of-type:border-t-0 hover:bg-muted/40 md:grid-cols-[22px_minmax(0,1fr)_auto_64px]">
            <span className="flex size-[18px] items-center justify-center rounded-full bg-muted text-[11px] font-semibold">{r.n}</span>
            <span className="truncate">{r.recap || "A run"}</span>
            <span className={cn("text-xs", toneText(w.tone))}>{w.text}</span>
            <span className="hidden text-right text-xs text-muted-foreground md:block">{clock(r.at)}</span>
          </button>
        ) })}
      </section>
      {s.setup !== null && <p className="text-sm text-muted-foreground">Setting it up used {s.setup.toLocaleString("en-US")} credits, {both} parts together.</p>}

      <Dialog open={renaming} onOpenChange={setRenaming}>
        <DialogContent>
          <DialogHeader><DialogTitle>Rename</DialogTitle><DialogDescription>What the {s.parts.length} parts do together, in a few words.</DialogDescription></DialogHeader>
          <label className="flex flex-col gap-1.5 text-sm"><span>Name</span><Input value={name} onChange={e => setName(e.target.value)} maxLength={60} /></label>
          <DialogFooter>
            <DialogClose asChild><Button variant="outline">Cancel</Button></DialogClose>
            <Button disabled={!name.trim() || busy} onClick={() => act(async () => { await api(`automations/systems/${s.id}`, { body: { name } }); setRenaming(false) }, "Renamed")}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={deleting} onOpenChange={setDeleting}>
        <DialogContent>
          <DialogHeader><DialogTitle>Delete {s.name}?</DialogTitle><DialogDescription>{s.parts.length === 2 ? "Both parts are" : "Every part is"} deleted and stop at once:</DialogDescription></DialogHeader>
          <ul className="flex flex-col gap-1 text-sm">{s.parts.map(p => <li key={p.n}>{p.n} · {cards.find(a => a.id === p.agent)?.name ?? p.say}</li>)}</ul>
          {!!s.shared.length && <p className="text-sm text-muted-foreground">What they share stays as it is: {s.shared.map(x => x.label).join(", ")}.</p>}
          <DialogFooter>
            <DialogClose asChild><Button variant="outline">Keep</Button></DialogClose>
            <Button variant="destructive" disabled={busy || !first} onClick={() => act(async () => { await api(`agents/${first!.id}/delete`, { body: {} }); setDeleting(false); go("/agents") }, `${s.name} deleted`)}>Delete {both}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
