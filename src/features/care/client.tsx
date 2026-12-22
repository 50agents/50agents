// Care's screen, shaped like any agent's page (plan: "Care has its own screen like any agent"): a header with its three
// faces and its line, its sections on a rail (pills on a phone), and the big chat box docked at the bottom; sending opens
// its Chat. Overview: what needs you, what Care is fixing, every agent (problems first), every connection, who is inside
// Care. Changes: every fix with Undo. An issue opens the shared DetailPanel. Plus its Home row and its nav item.
import { useEffect, useRef, useState, type ReactNode } from "react"
import { ArrowUp, ChevronRight, HeartPulse, RefreshCw, Undo2 } from "lucide-react"
import { toast } from "sonner"
import { BackButton, useNeedsBack } from "@/components/back"
import { DetailBody, DetailHeader, DetailPanel, DetailSection } from "@/components/detail"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { Face, Group, type MKind, type Member } from "@/face"
import { useIsMobile } from "@/hooks/use-mobile"
import { api, refresh, useApi } from "@/lib/api"
import { go, replace } from "@/lib/router"
import { cn } from "@/lib/utils"
import type { ClientFeature } from "@/features/types"
import { NeedView, type Need } from "@/features/needs/card"
import { Dormant } from "@/features/tasks/parts"
import { CARE, CREW } from "./crew"
import { StopButton, StoppedLine, useStoppable } from "@/lib/stop"

type Health = "running" | "fixing" | "needs" | "failed" | "paused" | "building" | "waits"
type AgentHealth = { id: string; name: string; kind: string; word: string; app: string | null; face: MKind; crew: string; health: Health; note: string; lastAt: string | null; issue: number | null }
type Issue = { id: number; kind: string; agent: string | null; agentName: string | null; app: string | null; appName: string | null; title: string; detail: string | null; state: "open" | "fixing" | "asks" | "waits"; needId: string | null; createdAt: string }
type ChangeState = "kept" | "undone" | "taken back" | "done" | "failed"
type Change = { id: number; issue: number | null; agent: string | null; agentName: string | null; kind: string; what: string; why: string | null; state: ChangeState; canUndo: boolean; at: string }
type Overview = {
  line: string; tone: "success" | "warning" | "info" | "muted"; live: number; paused: number; total: number; agents: AgentHealth[]
  connections: { slug: string; name: string; label: string; works: boolean; usedBy: string[] }[]
  issues: Issue[]; changes: Change[]; checkedAt: string | null
}
type IssueFull = { id: number; kind: string; title: string; state: "open" | "fixing" | "asks" | "fixed" | "gone"; needId: string | null; agent: { id: string; name: string } | null; wrong: string; wrongAt: string; steps: { at: string; kind: string; text: string }[]; next: string; startedAt: string; canStop: boolean; noSteps?: boolean }
type Conn = { id: number; slug: string; app: string; name: string; account: string; iconUrl: string | null; status: "ok" | "expired"; access: string[] | null }
type Msg = { id: number; role: "you" | "care"; text: string; at: string; offer: { name: string; taken?: boolean } | null; link: { label: string; path: string } | null }

// every helper that is built is described (D196: nothing unbuilt is shown)
const SHOWN = CREW.filter(m => m.job)
const crew: Member[] = CREW.map(m => ({ id: m.id, name: m.name, kind: m.kind }))
const HEALTH: Record<Health, { word: string; dot: string; text: string }> = {
  running: { word: "Running", dot: "bg-success", text: "text-success" },
  waits: { word: "Waits on you", dot: "bg-warning", text: "text-warning" },
  needs: { word: "Needs you", dot: "bg-warning", text: "text-warning" },
  fixing: { word: `${CARE} is fixing it`, dot: "bg-info", text: "text-info" },
  failed: { word: "Did not work", dot: "bg-destructive", text: "text-destructive" },
  paused: { word: "Paused by you", dot: "bg-muted-foreground/40", text: "text-muted-foreground" },
  building: { word: "Being built", dot: "bg-info", text: "text-info" },
}
const CHANGE_STATE: Record<ChangeState, string | null> = { kept: null, done: null, failed: "Did not work", undone: "Undone by you", "taken back": `${CARE} took it back` }
const TONE = { success: "text-success", warning: "text-warning", info: "text-info", muted: "text-muted-foreground" }
const DOT = { success: "bg-success", warning: "bg-warning", info: "bg-info", muted: "bg-muted-foreground/40" }
const mood = (o?: Overview) => (o?.tone === "warning" ? "sad" : o?.tone === "info" ? "busy" : "")
const ago = (iso: string) => {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 6e4)
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : new Date(iso).toLocaleDateString([], { day: "numeric", month: "short" })
}
const useCare = () => useApi<Overview>("care", { every: 15_000 })
const SECTIONS = [{ key: "", label: "Overview" }, { key: "changes", label: "Changes" }, { key: "chat", label: "Chat" }] as const
type Key = (typeof SECTIONS)[number]["key"]

const Status = ({ h }: { h: Health }) => (
  <span className={cn("flex items-center gap-1.5 text-xs", HEALTH[h].text)}><span className={cn("size-2 shrink-0 rounded-full", HEALTH[h].dot)} />{HEALTH[h].word}</span>
)
/** A block: its title, one short line on what it shows, then its content (a skeleton until the data is in). */
const Section = ({ title, about, note, children }: { title: string; about?: string; note?: string; children: ReactNode }) => (
  <section className="flex flex-col gap-4">
    <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
      <div><h2 className="text-base font-semibold">{title}</h2>{about && <p className="text-sm text-muted-foreground">{about}</p>}</div>
      {note && <span className="text-sm text-muted-foreground">{note}</span>}
    </div>
    {children}
  </section>
)
const Loading = () => <Skeleton className="h-24 rounded-xl" />

function CareScreen({ params }: { params: Record<string, string> }) {
  const o = useCare().data
  const phone = useIsMobile(), needsBack = useNeedsBack()
  const section: Key = SECTIONS.some(s => s.key === params.section) ? (params.section as Key) : ""
  const to = (k: Key) => replace(k ? `/care/${k}` : "/care")
  // /care/issue/<id> opens that issue's panel (the agent page's "See in Care" lands here)
  const [issue, setIssueState] = useState<number | null>(params.id ? Number(params.id) : null)
  const setIssue = (n: number | null) => { setIssueState(n); replace(n ? `/care/issue/${n}` : "/care") }
  const runs = useStoppable()
  const [draft, setDraft] = useState(""), [pending, setPending] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)
  const check = async () => {
    setChecking(true)
    try { await api("care/watch", { body: {} }); toast(`${CARE} checked every agent and connection.`) } catch (err) { toast((err as Error).message) }
    finally { setChecking(false); refresh("care", "needs") }
  }
  const send = async () => {
    const m = draft.trim()
    if (!m || pending) return
    setPending(m); setDraft(""); to("chat")
    // stopped: the server removes the message once the run ends, so the thread is read again then
    try { if (await runs.send("care/chat", { message: m }) === null) return void refresh("care/chat") } catch { toast(`${CARE} could not answer just now.`) }
    setPending(null); refresh("care/chat")
  }
  // Stop: the message leaves the chat and goes back in the box; no fix starts; a quiet "Stopped."
  const stop = () => {
    if (!pending || !runs.stop()) return
    setDraft(pending); setPending(null)
  }
  const changes = o?.changes.length ?? 0
  const body = section === "chat" ? <Thread pending={pending} stopped={runs.stopped} /> : section === "changes" ? <Changes o={o} /> : <OverviewSection o={o} onIssue={setIssue} panel={!!issue} />
  const composer = (
    <form className="rounded-2xl border bg-background shadow-sm focus-within:border-foreground/30" onSubmit={e => { e.preventDefault(); void send() }}>
      <Textarea value={draft} onChange={e => setDraft(e.target.value)} rows={2} placeholder={`Ask ${CARE} why something stopped`} aria-label={`Message ${CARE}`}
        onKeyDown={e => { if (e.key === "Escape" && pending) { e.preventDefault(); return stop() } if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send() } }}
        className="max-h-60 min-h-16 resize-none border-0 bg-transparent px-4 pt-3.5 pb-1 text-base shadow-none focus-visible:ring-0 dark:bg-transparent" />
      <div className="flex justify-end px-2.5 pb-2.5">{pending ? <StopButton onStop={stop} />
        : <Button key="send" type="submit" size="icon-sm" className="rounded-full" disabled={!draft.trim()} aria-label="Send"><ArrowUp /></Button>}</div>
    </form>
  )
  const head = (
    <>
      {(phone || needsBack) && <BackButton fallback={phone ? "/more" : "/"} />}
      <Group crew={crew} size={phone ? 32 : 44} mood={() => mood(o)} />
      <div className="ml-1 min-w-0 flex-1">
        <h1 className={cn("truncate font-semibold", phone ? "text-lg" : "text-xl")}>{CARE}</h1>
        {o ? <p className={cn("flex items-center gap-1.5 truncate", phone ? "text-xs" : "text-sm")}><span className={cn("size-2 shrink-0 rounded-full", DOT[o.tone])} /><span className={TONE[o.tone]}>{o.line}</span></p>
          : <p className="text-sm text-muted-foreground">Checking</p>}
      </div>
      {phone ? <Button variant="outline" size="icon-sm" onClick={check} disabled={checking} aria-label="Check now"><RefreshCw className={cn(checking && "animate-spin")} /></Button>
        : <Button variant="outline" onClick={check} disabled={checking}><RefreshCw className={cn(checking && "animate-spin")} />{checking ? "Checking" : "Check now"}</Button>}
    </>
  )
  const detail = <IssueDetail id={issue} onClose={() => setIssue(null)} />

  if (phone) return (
    <div className="flex h-dvh flex-col">
      <div className="flex items-center gap-2 px-3 pt-2 pb-1">{head}</div>
      <nav className="flex gap-1.5 overflow-x-auto border-b px-3 py-2 [scrollbar-width:none]">
        {SECTIONS.map(t => <button key={t.key} onClick={() => to(t.key)} className={cn("shrink-0 rounded-full border px-3 py-1 text-sm", t.key === section ? "border-foreground bg-foreground text-background" : "text-muted-foreground")}>{t.label}{t.key === "changes" && !!changes && <span className="ml-1 opacity-70">{changes}</span>}</button>)}
      </nav>
      <div className="min-h-0 flex-1 overflow-y-auto"><div className="px-4 py-5">{body}</div></div>
      {section !== "changes" && <div className="border-t bg-background px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]">{composer}</div>}
      {detail}
    </div>
  )
  return (
    <div className="flex h-dvh min-h-0 flex-col">
      <header className="flex flex-wrap items-center gap-3 border-b px-6 py-4">{head}</header>
      <div className="flex min-h-0 flex-1">
        <nav className="flex w-44 shrink-0 flex-col gap-0.5 border-r p-3" aria-label={`${CARE}'s sections`}>
          {SECTIONS.map(t => (
            <button key={t.key} onClick={() => to(t.key)} aria-current={t.key === section ? "page" : undefined}
              className={cn("flex items-center rounded-md px-3 py-2 text-left text-sm", t.key === section ? "bg-muted font-medium" : "text-muted-foreground hover:bg-muted/50 hover:text-foreground")}>
              {t.label}{t.key === "changes" && !!changes && <span className="ml-auto text-xs text-muted-foreground">{changes}</span>}
            </button>
          ))}
          {o?.checkedAt && <p className="mt-auto px-3 text-xs text-muted-foreground">Checked {ago(o.checkedAt)}</p>}
        </nav>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto">
            <div className={cn("mx-auto w-full px-6 py-8", section === "" ? "max-w-6xl" : "max-w-4xl")}>{body}</div>
          </div>
          {section !== "changes" && <div className={cn("relative mx-auto w-full px-6 pt-2 pb-6 before:pointer-events-none before:absolute before:inset-x-0 before:-top-8 before:h-8 before:bg-gradient-to-t before:from-background before:to-transparent", section === "" ? "max-w-6xl" : "max-w-4xl")}>{composer}</div>}
        </div>
        {issue && <aside className="w-[420px] shrink-0 overflow-y-auto border-l">{detail}</aside>}
      </div>
    </div>
  )
}

function OverviewSection({ o, onIssue, panel }: { o?: Overview; onIssue: (id: number) => void; panel: boolean }) {
  const needs = (useApi<Need[]>("needs", { every: 10_000 }).data ?? []).filter(n => n.feature === "care" && n.status === "open")
  const fixing = o?.issues.filter(i => i.state === "fixing") ?? [] // only what Mend is on: one only found, or waiting for a real run, is not being fixed
  // nothing to look after yet: the whole Overview is one quiet line
  if (o && !o.agents.length && !needs.length) return <Dormant text="No agents yet" />
  return (
    <div className="flex flex-col gap-12">
      {!!needs.length && <Section title="Needs you">
        <div className={cn("grid items-start gap-4", panel ? "2xl:grid-cols-2" : "lg:grid-cols-2")}>{needs.map(n => <NeedView key={n.id} need={n} />)}</div>
      </Section>}
      {!!fixing.length && <Section title="Fixing now">
        <div className="flex flex-col divide-y overflow-hidden rounded-xl border">
          {fixing.map(i => (
            <button key={i.id} onClick={() => onIssue(i.id)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/50">
              <Face m={{ id: CREW[1].id, name: "Mend", kind: "ai" }} size={26} mood="busy" />
              <span className="min-w-0 flex-1"><span className="block truncate text-sm">{i.title}</span><span className="block truncate text-xs text-muted-foreground">{i.detail}</span></span>
              <span className="shrink-0 text-xs text-muted-foreground">{ago(i.createdAt)}</span>
            </button>
          ))}
        </div>
      </Section>}
      <Section title="Agents"
        note={o?.total ? `${o.live} of ${o.total - o.paused} running${o.paused ? `, ${o.paused} paused` : ""}` : undefined}>
        {!o ? <Loading /> : (
          <div className={cn("grid gap-3 sm:grid-cols-2", panel ? "2xl:grid-cols-3" : "lg:grid-cols-3 2xl:grid-cols-4")}>
            {o.agents.map(a => <AgentTile key={a.id} a={a} onIssue={onIssue} />)}
          </div>
        )}
      </Section>
      <Connections o={o} panel={panel} />
      <Section title={`Inside ${CARE}`}>
        <div className="grid gap-3 sm:grid-cols-3">
          {SHOWN.map(m => (
            <div key={m.id} className="flex items-start gap-3 rounded-xl border p-4">
              <Face m={{ id: m.id, name: m.name, kind: m.kind }} size={30} />
              <span className="min-w-0"><span className="block text-sm font-medium">{m.name}</span><span className="block text-sm text-muted-foreground">{m.job}</span></span>
            </div>
          ))}
        </div>
      </Section>
    </div>
  )
}

/** One agent as a tile. A healthy one shows only its state and last run; a problem says what is wrong. The tap opens the agent. */
function AgentTile({ a, onIssue }: { a: AgentHealth; onIssue: (id: number) => void }) {
  const healthy = a.health === "running" || a.health === "paused" || a.health === "building"
  // a tile with Care's work on it opens what Care is doing (P5); any other opens the agent
  return (
    <button onClick={() => a.issue ? onIssue(a.issue) : go(`/agents/${a.id}`)} className="flex flex-col gap-3 rounded-xl border p-4 text-left hover:bg-muted/40">
      <span className="flex items-center gap-3">
        <Face m={{ id: a.crew, name: a.name, kind: a.face }} size={34} mood={a.health === "failed" || a.health === "needs" ? "sad" : a.health === "fixing" ? "busy" : ""} />
        <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{a.name}</span><span className="block truncate text-xs text-muted-foreground">{a.app ? `Part of ${a.app}` : a.word}</span></span>
      </span>
      <Status h={a.health} />
      {!healthy && <span className="line-clamp-2 text-sm text-muted-foreground">{a.note}</span>}
      <span className="text-xs text-muted-foreground">{a.lastAt ? `Last run ${ago(a.lastAt)}` : "No runs yet"}</span>
    </button>
  )
}

/** The workspace's connections with their logos and who may use each, in Connections' own words. A tap opens Connections. */
function Connections({ o, panel }: { o?: Overview; panel: boolean }) {
  const list = useApi<Conn[]>("connections", { every: 30_000 }).data
  const name = (id: string) => o?.agents.find(a => a.id === id)?.name
  const who = (c: Conn) => c.access === null ? "Whole workspace" : !c.access.length ? "No agent" : `Only ${c.access.map(name).filter(Boolean).join(", ") || "some agents"}`
  return (
    <Section title="Connections">
      {!list ? <Loading /> : !list.length ? <p className="text-sm text-muted-foreground">No apps connected</p> : (
        <div className={cn("grid gap-3 sm:grid-cols-2", panel ? "2xl:grid-cols-3" : "lg:grid-cols-3 2xl:grid-cols-4")}>
          {list.map(c => { const works = c.status === "ok"; return (
            <button key={c.id} onClick={() => go("/connections")} className="flex items-center gap-3 rounded-xl border p-4 text-left hover:bg-muted/40">
              {c.iconUrl ? <img src={c.iconUrl} alt="" width={30} height={30} className="size-[30px] shrink-0 rounded-md object-contain" />
                : <span className="grid size-[30px] shrink-0 place-items-center rounded-md border bg-muted text-xs font-medium">{c.app.slice(0, 1)}</span>}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{c.app}</span>
                <span className="block truncate text-xs text-muted-foreground">{c.account || c.name}</span>
                <span className="block truncate text-xs text-muted-foreground">{who(c)}</span>
              </span>
              <span className={cn("flex shrink-0 items-center gap-1.5 text-xs", works ? "text-success" : "text-destructive")}><span className={cn("size-2 rounded-full", works ? "bg-success" : "bg-destructive")} />{works ? "Works" : "Sign in"}</span>
            </button>
          ) })}
        </div>
      )}
    </Section>
  )
}

/** Every fix, newest first: the plain result, then the agent and the time, then why in one line. */
function Changes({ o }: { o?: Overview }) {
  const [busy, setBusy] = useState<number>()
  const undo = async (c: Change) => {
    setBusy(c.id)
    try { await api(`care/changes/${c.id}/undo`, { body: {} }); toast(`Undone. ${c.agentName ?? "The agent"} works as before.`) } catch (err) { toast((err as Error).message) }
    finally { setBusy(undefined); refresh("care", "agents") }
  }
  return (
    <Section title={`What ${CARE} changed`}>
      {!o ? <Loading /> : !o.changes.length ? <Dormant text="No fixes yet" /> : (
        <div className="flex flex-col divide-y overflow-hidden rounded-xl border">
          {o.changes.map(c => {
            const off = c.state === "undone" || c.state === "taken back", word = CHANGE_STATE[c.state]
            return (
              <div key={c.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-4">
                <span className="min-w-0 flex-1">
                  <span className={cn("block text-sm font-medium", off && "text-muted-foreground line-through decoration-muted-foreground/50")}>{c.what}</span>
                  <span className="block text-xs text-muted-foreground">{[c.agentName, ago(c.at), c.kind === "grow" && "Your yes to a suggestion", word].filter(Boolean).join(" · ")}</span>
                  {c.why && <span className="mt-1 block truncate text-xs text-muted-foreground" title={c.why}>{c.why}</span>}
                </span>
                {c.canUndo && <Button size="sm" variant="outline" onClick={() => undo(c)} disabled={busy === c.id}><Undo2 />Undo</Button>}
              </div>
            )
          })}
        </div>
      )}
    </Section>
  )
}

/** An issue Care is on: what went wrong, what it did so far, and the agent to open. */
const STEP_DOT: Record<string, string> = { error: "bg-destructive", asked: "bg-warning", kept: "bg-success", done: "bg-success", undone: "bg-muted-foreground/60", stop: "bg-warning" }
const STATE_WORD = { open: "Starts at the next check", fixing: `${CARE} is fixing it`, asks: "Waits on you", fixed: "Fixed", gone: "Closed" }
/** What Care is doing about one problem (P5): what went wrong, every step with its time, what comes next, and a way out. */
function IssueDetail({ id, onClose }: { id: number | null; onClose: () => void }) {
  const i = useApi<IssueFull>(`care/issues/${id}`, { enabled: id !== null, every: 5_000 }).data
  const [busy, setBusy] = useState(false)
  const stop = async () => {
    setBusy(true)
    try { await api(`care/issues/${id}/stop`, { body: {} }); toast(`${CARE} will ask you in Needs you.`) } catch (err) { toast((err as Error).message) }
    finally { setBusy(false); refresh(`care/issues/${id}`, "care", "needs") }
  }
  return (
    <DetailPanel open={id !== null} onClose={onClose} label={i?.title ?? CARE} className="static top-0 max-h-none rounded-none border-0">
      {i && <>
        <DetailHeader icon={<Group crew={crew} size={36} mood={() => (i.state === "fixing" ? "busy" : i.state === "asks" ? "sad" : "")} />}
          title={i.agent?.name ?? i.title} subtitle={`${STATE_WORD[i.state]} · since ${ago(i.startedAt)}`}
          actions={<>
            {i.canStop && <Button variant="outline" onClick={stop} disabled={busy}>Ask me instead</Button>}
            {i.state === "asks" && <Button variant="outline" onClick={() => go("/needs")}>Open Needs you</Button>}
            {i.agent && <Button variant="outline" onClick={() => go(`/agents/${i.agent!.id}`)}>Open {i.agent.name}<ChevronRight /></Button>}
          </>} />
        <DetailBody>
          <DetailSection title="What went wrong" bare><p className="text-sm">{i.wrong} <span className="text-muted-foreground">· {ago(i.wrongAt)}</span></p></DetailSection>
          <DetailSection title={`What ${CARE} did`} bare>
            {!i.steps.length ? <p className="text-sm text-muted-foreground">{i.noSteps ? "No steps were recorded for this one. It is from before Care kept them." : "Nothing yet."}</p> : (
              <ol className="flex flex-col gap-2.5">
                {i.steps.map((st, n) => (
                  <li key={n} className="flex gap-2.5 text-sm">
                    <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", STEP_DOT[st.kind] ?? (n === i.steps.length - 1 && i.state === "fixing" ? "bg-info" : "bg-muted-foreground/40"))} />
                    <span>{st.text} <span className="text-muted-foreground">· {ago(st.at)}</span></span>
                  </li>
                ))}
              </ol>
            )}
          </DetailSection>
          <DetailSection title="Next" bare><p className="text-sm">{i.next}</p></DetailSection>
        </DetailBody>
      </>}
    </DetailPanel>
  )
}

/** Care's chat: your questions and its answers. The box is docked under every section. */
function Thread({ pending, stopped }: { pending: string | null; stopped?: boolean }) {
  const msgs = useApi<{ messages: Msg[] }>("care/chat", { every: 5000 }).data?.messages ?? [] // a fix asked for here says its result later
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }) }, [msgs.length, pending])
  return (
    <div className="flex flex-col gap-4">
      {!msgs.length && !pending && !stopped && <Dormant text={`Ask ${CARE} why something stopped`} />}
      {msgs.map(m => <Bubble key={m.id} m={m} />)}
      {pending && <><Bubble m={{ id: 0, role: "you", text: pending, at: "", offer: null, link: null }} /><p className="text-sm text-muted-foreground">{CARE} is looking…</p></>}
      {stopped && !pending && <div className="flex gap-2.5"><Group crew={crew} size={22} /><StoppedLine /></div>}
      <div ref={end} />
    </div>
  )
}
/** One message. Care's may offer Fix it (a fix starts only on that tap, audit proposal 4) and link where its result shows. */
function Bubble({ m }: { m: Msg }) {
  const [busy, setBusy] = useState(false)
  if (m.role === "you") return <p className="ml-auto max-w-[85%] rounded-2xl bg-muted px-3.5 py-2 text-sm whitespace-pre-wrap">{m.text}</p>
  const fix = async () => {
    setBusy(true)
    try { await api(`care/chat/${m.id}/fix`, { method: "POST" }) } catch (e) { toast(e instanceof Error ? e.message : `${CARE} could not start the fix just now.`) }
    setBusy(false); refresh("care/chat")
  }
  return (
    <div className="flex max-w-[92%] gap-2.5"><Group crew={crew} size={22} />
      <div className="flex min-w-0 flex-col gap-2">
        <p className="text-sm whitespace-pre-wrap">{m.text}</p>
        {(m.offer && !m.offer.taken) || m.link ? <div className="flex flex-wrap items-center gap-3">
          {m.offer && !m.offer.taken && <Button size="sm" variant="outline" disabled={busy} onClick={fix}>Fix it</Button>}
          {m.link && <button onClick={() => go(m.link!.path)} className="text-sm underline underline-offset-4 hover:text-foreground text-muted-foreground">{m.link.label}</button>}
        </div> : null}
      </div>
    </div>
  )
}

/** On Home (D217, slot side, first; on a phone right under Needs you): one row, "Every agent live and running" or the
 *  issue. Hidden on an empty workspace. */
function HomeBlock() {
  const o = useCare().data
  const agents = useApi<{ agents: unknown[] }>("agents", { every: 10_000 }).data
  if (!o || !agents?.agents.length) return null
  return (
    <button onClick={() => go("/care")} className="flex w-full items-center gap-3 rounded-[14px] border px-4 py-3.5 text-left hover:bg-muted/40">
      <Group crew={crew} size={30} mood={() => mood(o)} />
      <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{CARE}</span><span className={cn("block truncate text-sm", TONE[o.tone])}>{o.line}</span></span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
    </button>
  )
}

export default {
  screens: [{ path: "/care", Component: CareScreen, full: true }, { path: "/care/:section", Component: CareScreen, full: true }, { path: "/care/issue/:id", Component: CareScreen, full: true }],
  // Near the top: right under the main items, before Agents and its list
  nav: [{ label: CARE, path: "/care", icon: <HeartPulse />, group: "main", order: 5.5 }],
  Home: { order: 1.5, slot: "side", Component: HomeBlock },
} satisfies ClientFeature
