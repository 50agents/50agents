// An AI agent's own page, agents UI base batch 2 (D312, D314, D315/D316's chat parts, D317; the team's internal notes (not in this repo)).
// Home: what waits, the latest run as an outcome, this week, How it works, what it knows. Runs: one line per run with its
// outcome, a run opened as an outcome with step by step folded. Setup: How it works, its rules as switches, what it knows,
// its apps and documents, how carefully it thinks, instructions and versions folded, Pause and Delete.
// Other kinds keep their own Overview and Setup (client.tsx); these parts are for AI agents.
import { useState, type ComponentType, type ReactNode } from "react"
import { AlertTriangle, ChevronRight, Pause, Play, RotateCcw } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { api, refresh, useApi } from "@/lib/api"
import { SHOW_CREDITS } from "@/lib/product"
import { cn } from "@/lib/utils"
import { go } from "@/lib/router"
import { StepByStep } from "./trace"
import { AppList, creditWords, DidList, VersionLine, when, whenIn, runWhy, WorkItem, type AgentFull, type Outcome, type Run } from "./parts"

const OwnerMemory = Object.values(import.meta.glob<{ OwnerMemory?: ComponentType<{ owner: string; embedded?: boolean }> }>("../memory/client.tsx", { eager: true }))[0]?.OwnerMemory

// ---------- small shared parts ----------

export const Card = ({ title, link, onLink, children, className }: { title?: string; link?: string; onLink?: () => void; children: ReactNode; className?: string }) => (
  <section className={cn("flex min-w-0 flex-col gap-2.5 rounded-xl border bg-background px-4 py-3.5", className)}>
    {title && <div className="flex items-baseline gap-3"><h2 className="text-xs font-semibold text-muted-foreground">{title}</h2>{link && <button className="ml-auto text-xs text-muted-foreground hover:text-foreground hover:underline" onClick={onLink}>{link}</button>}</div>}
    {children}
  </section>
)

const pill = "rounded-md bg-muted px-2 py-0.5 text-xs"
/** A run's outcome as pills: found N, N done in your apps, N wait, or Didn't work. */
export function OutcomePills({ r, small }: { r: Run; small?: boolean }) {
  const o = r.outcome, cls = cn(pill, "self-start", small && "px-1.5 text-[11px]")
  if (r.status === "running") return <span className={cls}>Working now</span>
  if (r.status === "failed") return <span className={cn(cls, "bg-destructive/10 text-destructive")}>Didn't work</span>
  if (r.status === "stopped") return <span className={cls}>Stopped</span>
  const parts: [string, string?][] = []
  if (o?.found != null) parts.push([`Found ${o.found}`])
  if (o?.done) parts.push([`${o.done} done`])
  if (o?.waiting) parts.push([`${o.waiting} wait`, "bg-warning/10 text-warning"])
  if (o?.failed) parts.push([`${o.failed} didn't go`, "bg-destructive/10 text-destructive"])
  if (!parts.length) parts.push([r.status === "waits" ? "Waits on you" : "Done"])
  return <span className="flex flex-wrap gap-1">{parts.map(([t, c]) => <span key={t} className={cn(cls, c)}>{t}</span>)}</span>
}

const took = (r: Run) => { if (!r.endedAt) return null; const s = Math.max(1, Math.round((+new Date(r.endedAt) - +new Date(r.startedAt)) / 1000)); return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60 ? `${s % 60} s` : ""}`.trim() }
const sourcesLine = (o?: Outcome) => !o?.sources.length ? null : `From ${o.sources.length > 1 ? `${o.sources.slice(0, -1).join(", ")} and ${o.sources.at(-1)}` : o.sources[0]}`

/** The amber strip for what waits on the person, with Review, which opens Needs you's review screen, one at a time. */
export function WaitStrip({ ids, from }: { ids: string[]; from?: string }) {
  if (!ids.length) return null
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-3 rounded-xl border border-warning/30 bg-warning/10 px-4 py-2.5 text-sm">
        <AlertTriangle className="size-4 shrink-0 text-warning" aria-hidden="true" />
        <span className="min-w-0 flex-1"><b className="font-semibold">{ids.length} {ids.length === 1 ? "thing waits" : "things wait"} on you</b>{from && <span className="text-muted-foreground"> from {from}</span>}</span>
        <Button size="sm" variant="outline" onClick={() => go(`/needs/review?ids=${ids.slice(0, 40).join(",")}`)}>Review</Button>
      </div>
    </div>
  )
}

/** How it works, the same five rows everywhere. */
export function howRows(a: AgentFull): [string, string, string][] {
  const looks = a.how?.looks || (a.apps.length ? `Your ${a.apps.map(x => x.name).join(", ")}` : "What you give it in its chat")
  return [["Wakes", a.checks ? `${a.when}, checks ${a.checks} first and stops when there is nothing new` : a.when, "when you run"], ["Looks", looks, "where you look"], ["Decides", a.how?.decides || a.job, "how you decide"], ["On its own", a.facts.alone, "what you do on your own"], ["Asks you", a.facts.asks, "what you ask me first"]]
}
export function HowItWorks({ a, ask, each }: { a: AgentFull; ask: (text: string) => void; each?: boolean }) {
  return (
    <ol className="flex flex-col divide-y text-sm">
      {howRows(a).map(([k, v, about]) => (
        <li key={k} className="grid grid-cols-[5.5rem_1fr_auto] items-baseline gap-3 py-2 first:pt-0 last:pb-0">
          <span className={cn("text-muted-foreground", k === "Asks you" && "text-warning")}>{k}</span><span className="min-w-0">{v}</span>
          {each ? <button className="text-xs text-muted-foreground hover:text-foreground hover:underline" onClick={() => ask(`Change ${about}: `)}>Change</button> : <span />}
        </li>
      ))}
    </ol>
  )
}

type MemItem = { id: string; text: string; title: string | null }
type Mem = { facts: MemItem[]; lessons: MemItem[]; docs: { id: string; title: string; allowed: boolean }[] }
const useMem = (a: AgentFull) => useApi<Mem>(`memory/owners/${a.id}`, { enabled: !!OwnerMemory && !a.missing.includes("memory") })
const known = (m?: Mem) => [...(m?.lessons ?? []), ...(m?.facts ?? [])]

// ---------- Home ----------

export function AgentHome({ a, openRun, to, ask, phone }: { a: AgentFull; openRun: (id: number) => void; to: (k: string) => void; ask: (t: string) => void; phone: boolean }) {
  const mem = useMem(a), facts = known(mem.data)
  const latest = a.runs[0], waitFrom = a.runs.find(r => r.waits.some(w => w.status === "needs" && w.needId))
  const w = a.week
  return (
    <div className="flex flex-col gap-4">
      <WaitStrip ids={a.needs} from={waitFrom ? `${when(waitFrom.startedAt).toLowerCase()}'s run` : undefined} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          {latest ? latest.status === "running" ? <WorkItem a={a} run={latest} /> : <LatestRun r={latest} onOpen={() => openRun(latest.id)} />
            : a.status !== "building" && <Card><p className="py-4 text-center text-sm text-muted-foreground">No runs yet. {a.nextRunAt ? `Its first run is ${whenIn(a.nextRunAt)}.` : "Run it now, or ask it in its chat."}</p></Card>}
          {w && !!a.runs.length && <Card title="This week">
            <div className="grid grid-cols-4 divide-x text-center sm:text-left">
              {([[w.runs, w.runs === 1 ? "run" : "runs"], [w.found, "found"], [w.done, "done in your apps"], ...(SHOW_CREDITS && w.credits != null ? [[creditWords(w.credits), "credits"]] : [])] as [number | string, string][]).map(([n, l]) => <div key={l} className="flex flex-col px-2 first:pl-0"><span className="text-xl font-semibold tabular-nums">{n}</span><span className="text-xs text-muted-foreground">{l}</span></div>)}
            </div>
          </Card>}
          {phone && <div />}
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <Card title="How it works" link="Change" onLink={() => ask("Change how you work: ")}><HowItWorks a={a} ask={ask} /></Card>
          {!!facts.length && <Card title="What it knows" link="All it knows" onLink={() => to("setup")}>
            <ul className="flex flex-col gap-1.5 text-sm">{facts.slice(0, 3).map(x => <li key={x.id} className="flex gap-2"><span className="text-muted-foreground">·</span>{x.title || x.text}</li>)}</ul>
          </Card>}
        </div>
      </div>
    </div>
  )
}

export function LatestRun({ r, onOpen }: { r: Run; onOpen: () => void }) {
  const o = r.outcome, src = sourcesLine(o), t = took(r)
  return (
    <Card title={`${when(r.startedAt)}${t ? ` · ${t}` : ""}`} link="See the run" onLink={onOpen}>
      <OutcomePills r={r} />
      {r.status === "failed" ? <p className="text-sm text-destructive">{r.recap}</p>
        : <>
          {!!o?.names.length && <div className="flex flex-wrap gap-1.5">{o.names.map(n => <span key={n} className="rounded-lg border px-2.5 py-1 text-sm font-medium">{n}</span>)}</div>}
          {(r.item?.summary || (!o?.names.length && r.recap)) && <p className="text-sm">{r.item?.summary || r.recap}</p>}
        </>}
      {src && <p className="text-xs text-muted-foreground">{src}</p>}
    </Card>
  )
}

// ---------- a run, opened as an outcome ----------

export { stepWords } from "./trace"

function Fold({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="flex flex-col gap-2">
      <button className="flex items-center gap-1.5 self-start text-sm text-muted-foreground hover:text-foreground" onClick={() => setOpen(o => !o)} aria-expanded={open}><ChevronRight className={cn("size-4 transition-transform", open && "rotate-90")} />{label}</button>
      {open && <div className="pl-6">{children}</div>}
    </div>
  )
}

/** One run as an outcome: what waits, what it found (with sources), what it did, step by step folded; a failure as the
 *  amber box with Try again. */
export function RunOutcome({ a, r }: { a: AgentFull; r: Run }) {
  const o = r.outcome, needs = r.waits.filter(w => w.status === "needs" && w.needId).map(w => w.needId!), did = r.waits.filter(w => w.status !== "needs")
  const [busy, setBusy] = useState(false)
  async function again() {
    setBusy(true)
    try { await api(`agents/${a.id}/run`, { body: {} }); refresh("agents"); toast.success(`${a.name} is running again.`) } catch (err) { toast.error((err as Error).message) }
    setBusy(false)
  }
  const t = took(r)
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <h2 className="text-lg font-semibold">{when(r.startedAt)}</h2>
        <p className="text-xs text-muted-foreground">{runWhy(r)}{t ? ` · ${t}` : ""}{SHOW_CREDITS && r.credits != null ? ` · ${creditWords(r.credits)} credits` : ""}</p>
        <OutcomePills r={r} />
      </div>
      {r.status === "running" && <WorkItem a={a} run={r} />}
      {r.status === "failed" && <div className="flex flex-col gap-2 rounded-xl border border-warning/30 bg-warning/10 p-4 text-sm">
        <p className="font-medium">This run didn't work</p>
        <p>{r.recap || "It stopped before it finished."}</p>
        {!!did.length && <p className="text-muted-foreground">Before that it did {did.length} {did.length === 1 ? "thing" : "things"} in your apps (below).</p>}
        <Button size="sm" variant="outline" className="self-start" disabled={busy || a.status === "building"} onClick={again}><RotateCcw />Try again</Button>
      </div>}
      {!!needs.length && <WaitStrip ids={needs} />}
      {r.status !== "failed" && r.status !== "running" && (r.item?.summary || r.recap) && <p className="text-sm">{r.item?.summary || r.recap}</p>}
      {r.status !== "failed" && !!o?.rows.length && <Card title="What it found">
        <div className="-mx-1 overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-muted-foreground"><th className="px-1 pb-1.5 font-medium">What</th><th className="px-1 pb-1.5 font-medium">What it did</th><th className="hidden px-1 pb-1.5 font-medium sm:table-cell">Why</th></tr></thead>
            <tbody className="divide-y">{o.rows.map((x, i) => <tr key={i}><td className="px-1 py-1.5 font-medium">{x.what}</td><td className="px-1 py-1.5">{x.did}</td><td className="hidden px-1 py-1.5 text-muted-foreground sm:table-cell">{x.why}</td></tr>)}</tbody>
          </table>
        </div>
        {!!o.rest.length && <p className="text-xs text-muted-foreground">{o.rest.join(". ")}.</p>}
      </Card>}
      {!!o?.sources.length && <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">Where it looked:{o.sources.map(s => <span key={s} className="rounded-md border bg-background px-1.5 py-0.5">{s}</span>)}</div>}
      {!!did.length && <Card title="What it did"><DidList waits={did} /></Card>}
      {r.status !== "running" && <StepByStep run={r.id} />}
      {r.status !== "running" && (r.item || r.output) && <Fold label="Its own write-up"><WorkItem a={a} run={{ ...r, status: r.status === "failed" ? "done" : r.status }} full bare hideNeeds /></Fold>}
    </div>
  )
}

// ---------- Setup ----------

const STANDARD = "gpt-6-luna", CAREFUL = "gpt-5.6-luna"

/** What it knows, with Forget on each line and Memory's whole view folded; on a phone its own screen. */
export function AgentKnows({ a, all }: { a: AgentFull; all?: boolean }) {
  const mem = useMem(a), facts = known(mem.data)
  async function forget(id: string) {
    try { await api("memory/forget", { body: { id, owner: a.id } }); await refresh(`memory/owners/${a.id}`); toast.success("Forgotten. Memory keeps it 30 days, if you want it back.") } catch (err) { toast.error((err as Error).message) }
  }
  return (
    <Card title="What it knows">
      {!OwnerMemory ? <p className="text-sm text-muted-foreground">What it knows shows here once Memory is in this copy of the app.</p>
        : !facts.length ? (a.state ? null : <p className="text-sm text-muted-foreground">Nothing yet. It notes what it learns after each run, and what you tell it in its chat.</p>)
        : <ul className="flex flex-col divide-y text-sm">{facts.slice(0, all ? 40 : 8).map(x => <li key={x.id} className="flex items-baseline gap-3 py-2 first:pt-0"><span className="min-w-0 flex-1">{x.title || x.text}</span><button className="min-h-11 shrink-0 px-1 text-xs text-muted-foreground hover:text-destructive hover:underline sm:min-h-0" onClick={() => forget(x.id)}>Forget</button></li>)}</ul>}
      {a.state && <div className="mt-3 border-t pt-3"><div className="text-xs font-medium text-muted-foreground">Where it stands, {new Date(a.state.at).toLocaleDateString(undefined, { day: "numeric", month: "short" })}</div><p className="mt-1 whitespace-pre-wrap text-sm">{a.state.body}</p></div>}
      {OwnerMemory && <Fold label="Everything it knows, and its instructions"><OwnerMemory owner={a.id} embedded /></Fold>}
    </Card>
  )
}

export function AgentSetup({ a, ask, Delete, short }: { a: AgentFull; ask: (t: string) => void; Delete: ComponentType<{ a: AgentFull }>; /** a phone's Setup: How it works, rules, how carefully; the rest behind one row */ short?: boolean }) {
  const mem = useMem(a), docs = (mem.data?.docs ?? []).filter(d => d.allowed)
  const ab = a.askBefore ?? []
  const [busy, setBusy] = useState(false)
  async function post(path: string, body: unknown, ok?: string) {
    setBusy(true)
    try { await api(`agents/${a.id}/${path}`, { body }); await refresh(`agents/${a.id}`); if (ok) toast.success(ok) } catch (err) { toast.error((err as Error).message) }
    setBusy(false)
  }
  const std = a.models.find(m => m.id === STANDARD), car = a.models.find(m => m.id === CAREFUL), cur = a.model
  const level = cur?.id === STANDARD ? "standard" : cur?.id === CAREFUL ? "careful" : null
  const parts = {
    how: <>
        <Card title="How it works"><HowItWorks a={a} ask={ask} each /></Card>
    </>,
    rules: <>
        <Card title="Its rules">
          <div className="flex flex-col gap-3 text-sm">
            <label className="flex items-center gap-3 text-muted-foreground"><Switch checked disabled aria-label="Ask before emails to anyone else" />Ask before emails to anyone else</label>
            <label className="flex items-center gap-3"><Switch checked={ab.includes("sends")} disabled={busy} onCheckedChange={v => post("rules", { sends: v }, v ? "It asks before emails to you now." : "It emails you on its own now.")} aria-label="Ask before emails to me" />Ask before emails to me</label>
            <label className="flex items-center gap-3"><Switch checked={ab.includes("changes")} disabled={busy} onCheckedChange={v => post("rules", { changes: v }, v ? "It asks before changes in your apps now." : "It changes things in your apps on its own now.")} aria-label="Ask before changes in my apps" />Ask before changes in my apps <span className="text-muted-foreground">(rows, drafts, labels)</span></label>
            <p className="text-xs text-muted-foreground">Deletes, money and access always ask. So do more than 10 changes at once, and a forward outside your own addresses, when it runs on its own.</p>
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="If no one answers in a day">
              <span>If no one answers in a day:</span>
              {([["skip", "Skip it"], ["wait", "Keep waiting"]] as const).map(([v, label]) => <Button key={v} size="sm" variant={(a.ifNoAnswer ?? "skip") === v ? "default" : "outline"} disabled={busy} aria-pressed={(a.ifNoAnswer ?? "skip") === v} onClick={() => (a.ifNoAnswer ?? "skip") !== v && post("rules", { ifNoAnswer: v }, v === "skip" ? "It skips a card nobody answers in a day." : "It keeps a card waiting until you answer.")}>{label}</Button>)}
            </div>
          </div>
        </Card>
    </>,
    address: <>
        {a.address && <Card title="Its web address">
          <input readOnly value={a.address} aria-label={`Web address: ${a.address}`} onFocus={e => e.currentTarget.select()} className="h-9 min-w-0 rounded-md border bg-muted/40 px-3 font-mono text-xs" />
          <p className="text-xs text-muted-foreground">Anything sent here starts it, so share it only with systems you trust. It takes a set number of calls a day.</p>
        </Card>}
    </>,
    apps: <>
        <Card title="Its apps and documents">
          {a.apps.length ? <ul className="flex flex-col gap-2 text-sm">{a.apps.map(x => <li key={x.slug} className="flex items-center gap-2"><span className="min-w-0 flex-1"><AppList slugs={[x.slug]} /></span><span className={cn("text-xs", x.status === "works" ? "text-muted-foreground" : "text-warning")}>{x.status === "works" ? "Works" : x.status === "limited" ? "For other agents only" : "Not connected"}</span></li>)}</ul>
            : <p className="text-sm text-muted-foreground">No apps: it reads only what you give it.</p>}
          <p className="text-sm text-muted-foreground">Documents: {docs.length ? docs.map(d => d.title).join(", ") : "none yet"} · <button className="hover:text-foreground hover:underline" onClick={() => ask("Use this document: ")}>Give it one</button></p>
        </Card>
    </>,
    thinks: <>
        {cur && std && car && <Card title="How carefully it thinks">
          <div className="flex self-start overflow-hidden rounded-lg border text-sm" role="radiogroup" aria-label="How carefully it thinks">
            {([["standard", "Standard", std], ["careful", "Careful", car]] as const).map(([k, l, m]) => <button key={k} role="radio" aria-checked={level === k} disabled={busy} onClick={() => level !== k && post("model", { model: m.id }, `${l}: ${m.label}.`)} className={cn("px-3.5 py-1.5", level === k ? "bg-foreground text-background" : "hover:bg-muted")}>{l}</button>)}
          </div>
          <p className="text-xs text-muted-foreground">Standard: {std.label}, the cheapest. Careful: {car.label}, a little dearer, better judgement.{!level && ` Now on ${cur.label}.`}</p>
        </Card>}
    </>,
    instr: <>
        <Card>
          <Fold label="Its full instructions"><p className="text-sm leading-relaxed whitespace-pre-wrap">{a.instructions || a.job}</p></Fold>
          {!!a.versions.length && <Fold label={`Versions (${a.versions.length})`}><div className="flex flex-col gap-2">{a.versions.map(v => <VersionLine key={v.n} agent={a} v={v} plain />)}</div></Fold>}
        </Card>
    </>,
    danger: <>
        <div className="flex flex-col gap-2">
          {a.status === "paused" ? <Button variant="outline" disabled={busy} onClick={() => post("pause", { paused: false }, "Running on its schedule again.")}><Play />Resume</Button>
            : a.status === "live" && <Button variant="outline" disabled={busy} onClick={() => post("pause", { paused: true }, "Paused")}><Pause />Pause</Button>}
          <Delete a={a} />
        </div>
    </>,
  }
  // a phone: How it works, the rules and how carefully it thinks; the rest behind two rows
  if (short) return (
    <div className="flex flex-col gap-4">
      {parts.how}{parts.rules}{parts.address}{parts.thinks}
      <Card><Fold label="Apps, documents, instructions and versions"><div className="flex flex-col gap-4">{parts.apps}{parts.instr}</div></Fold></Card>
      <Card><Fold label="Pause or delete">{parts.danger}</Fold></Card>
    </div>
  )
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="flex min-w-0 flex-col gap-4">
        {parts.how}{parts.rules}{parts.address}
        <AgentKnows a={a} />
      </div>
      <div className="flex min-w-0 flex-col gap-4">
        {parts.apps}{parts.thinks}{parts.instr}{parts.danger}
      </div>
    </div>
  )
}
