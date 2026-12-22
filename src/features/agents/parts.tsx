// What every agent screen, list row and widget shares: the face (the kind is only in its shape), the status line, the
// build steps, and the plan card. The widgets in src/widgets/kit/agent_plan and kit/agent are drawn from these.
import { Fragment, useEffect, useState, type ComponentType, type ReactNode } from "react"
import { AlertCircle, AlertTriangle, Check, Circle, Clock, Globe, Loader2, MoreHorizontal, Plug, Square, Undo2 } from "lucide-react"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Rich } from "@/widgets/Rich"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { type MKind, type Mood } from "@/face"
import { api, refresh, useApi } from "@/lib/api"
import { CHIEF } from "@/lib/product"
import { announceBuilt, markBuilding } from "@/features/chief/start"
import { go } from "@/lib/router"
import { cn } from "@/lib/utils"
import { useIsMobile } from "@/hooks/use-mobile"

export type Step = { key: string; label: string; state: "todo" | "doing" | "done" | "needs" | "failed"; note?: string; app?: string; grant?: { agent: string; name: string } }
export type Wait = { taskId: number; title: string; needId: string | null; status: string }
export type Last = { status: "running" | "done" | "waits" | "failed" | "stopped"; recap: string | null; at: string; waits: number; output: string | null; needs: string[]; /** the person pressed Stop; it ends at its next step */ stopping?: boolean; /** false when it did no real work (RunResult.real) */ real?: boolean | null } | null
export type AgentCard = { id: string; kind: string; /** why its kind holds it (D214, "Paused: out of credits"), or null */ held?: string | null; /** built and tested, not live yet (an automation) */ draft?: boolean; face: MKind; crew: string; name: string; job: string; status: "building" | "live" | "paused" | "broken"; when: string; nextRunAt: string | null; last: Last; /** the group it is a part of, only when its kind keeps several agents as one job */ group?: { id: string; name: string; path: string; size: number } }
export type WorkItem = { title: string; summary: string; body: string }
export type Run = { id: number; status: "running" | "done" | "waits" | "failed" | "stopped"; why: string; recap: string | null; output: string | null; /** what it went through, "Looked at 20 of 75 unread; 1 needs you" */ covered?: string | null; item: WorkItem | null; rating: "useful" | "not_useful" | null; ratingNote: string | null; whyText?: string | null; waits: Wait[]; startedAt: string; endedAt: string | null; /** what it cost; null without Settings */ credits?: number | null; /** the person pressed Stop; it ends at its next step */ stopping?: boolean; /** the run as an outcome, from our records */ outcome?: Outcome }
/** What a run found, did and left waiting (server/outcome.ts). */
export type Outcome = { found: number | null; names: string[]; rows: { what: string; did: string; why: string }[]; rest: string[]; done: number; waiting: number; failed: number; sources: string[] }
/** Credits as people read them: "1,234" or, below 10, "0.26" (Settings' rule). */
export const creditWords = (n: number) => { const s = Math.abs(n) < 10 ? Math.round(n * 100) / 100 : Math.round(n); return Math.abs(s) < 10 && s % 1 ? s.toFixed(2) : s.toLocaleString("en-US") }
export type Glance = { strip: { status: Run["status"]; rating: Run["rating"] }[]; judged: { rated: number; useful: number } }
export type Version = { id: number; n: number; what: string; by: string; undone: boolean; at: string }
export type AgentFull = AgentCard & Glance & { /** an AI agent's own web address when it has one (D417: only here, never in Captain's list) */ address?: string | null; /** the Captain chat it was drafted in, when there was one */ madeIn?: string | null; /** when it was made (its createdAt, ISO), for "Made 23 Nov" in the page header */ madeAt?: string; /** D387: its work continues from run to run; its last good state (read only) */ ongoing?: boolean; state?: { body: string; at: string } | null; facts: { steps?: string[]; alone: string; asks: string }; build: Step[]; runs: Run[]; needs: string[]; instructions: string; missing: string[]; word: string; apps: { slug: string; name: string; status: string }[]; versions: Version[]
  /** What its AI calls run on (AI agents only; null for other kinds), and what it can be changed to. */
  model: AgentModel | null; models: AgentModel[]
  /** this week in numbers; How it works from its plan; what it asks an OK before (D300, AI agents only) */
  week?: { runs: number; found: number; done: number; credits: number | null }; how?: Draft["how"]; askBefore?: ("sends" | "changes")[] | null; /** A8: what an unanswered card of its unattended runs does after a day (AI agents only) */ ifNoAnswer?: "skip" | "wait" | null; /** A12: the app its quick check reads first at a scheduled wake (AI agents only) */ checks?: string | null }
export type AgentModel = { id: string; label: string; note: string }
/** What another kind adds to an agent's page, from `agent-kind.tsx` in its own folder (default export): its own
 *  sections on the rail (after a section's key, else at the end), sections it has no use for, words for ours, and a
 *  block on Overview under what waits on you. */
export type KindScreens = {
  kind: string
  sections?: { key: string; label: string; after?: string; count?: (a: AgentFull) => number | undefined; Component: ComponentType<{ a: AgentFull }> }[]
  hide?: ("work" | "setup" | "memory")[]
  rename?: Partial<Record<"work" | "setup" | "memory", string>>
  Overview?: ComponentType<{ a: AgentFull; openRun?: (id: number) => void }>
  /** Its Overview is the whole Overview: ours shows only Care's line, Being built, Waits on you and apps it cannot use
   *  above it (Automations' dashboard, 23 Nov: the team, "a proper dashboard as the home"). */
  overviewOnly?: boolean
  /** More run filters after All, Waits on you and Did not work (Automations: Handed to the AI agent, Nothing to do). */
  runFilters?: { key: string; label: string; match: (r: Run) => boolean }[]
  /** Drawn at the bottom of its chat thread while it works (a browser agent's live browser, as Chief shows it); render
   *  nothing when there is nothing live. */
  ChatLive?: ComponentType<{ a: AgentFull }>
  /** The whole page instead of ours, for /agents/:id and /agents/:id/:section (an app: its own rail and full-width
   *  boards). `section` is "" on the first one. Everything above is then unused. */
  Page?: ComponentType<{ a: AgentFull; section: string }>
  /** Its own face wherever an agent is drawn (sidebar, Home, the board, its page, its chat, a plan card: there `a` is the
   *  plan, with kind, crew, face, name). Without it, the crew member in the kind's silhouette. */
  Face?: ComponentType<{ a: AgentFull | AgentCard; size: number; mood?: Mood }>
  /** In the agent page's header before Run now, desktop and phone (a browser agent's "Solve it" while a check waits);
   *  render nothing when there is nothing. */
  HeaderAction?: ComponentType<{ a: AgentFull }>
  /** Its own plan view, in place of our plan's parts on the plan card (`big` false) and the canvas (`big` true), from
   *  the moment draft_agent answers until it is built (Automations' track, spec automations-ui). Our header, Build it,
   *  Stop, Connect mid-build and Open stay ours. */
  PlanView?: ComponentType<{ d: Draft; big?: boolean }>
  /** On a phone: the section it opens on (a section key, e.g. "chat"), its tabs in order (section keys; ours are
   *  "", "work", "chat", "setup", "memory", plus its own), and its own status line under its name. Each optional. */
  phone?: { home?: string; tabs?: string[]; status?: (a: AgentFull) => string | null }
  /** A run drawn as a card in its chat, placed among the messages by when it ended (D319: an automation's runs land in
   *  its chat). Called for its last 20 runs; render nothing to leave one out. */
  ChatRun?: ComponentType<{ a: AgentFull; run: Run }>
  /** Its own part of Setup, at the top of the right column (a browser agent's signed-in sites, D318). */
  SetupPart?: ComponentType<{ a: AgentFull }>
  /** Its own part of a run's detail, above our work item (Automations: the run step by step, its log and any error). */
  RunSteps?: ComponentType<{ a: AgentFull; run: Run }>
  /** Under a version in its chat, after our VersionLine (which keeps Undo): what that version changed, in the kind's own
   *  terms (Automations: which steps, old struck through, canvas frame 11). Render nothing when there is nothing to add. */
  VersionView?: ComponentType<{ a: AgentFull; v: { n: number; what: string; undone: boolean } }>
}
export type Draft = { /** How it works in Captain's words: where it looks, what it decides, its own choices */ how?: { looks?: string; decides?: string; mine?: string[] } | null; id: string; status: "open" | "built" | "dropped"; kind: string; face: MKind; crew: string; name: string; job: string; instructions: string; steps: string[]; apps: string[]; asksFirst: string[]; /** D300: what the person asked an OK before ("sends", "changes") */ askBefore?: string[]; /** works only when asked: no run at build */ onAsk?: boolean; when: string; agent: (AgentCard & { build: Step[]; /** Stop during Build it is possible now */ stoppable?: boolean }) | null
  /** Still being worked out (Automations' builder): what it did so far, its one question, or why it failed. */
  planning?: { state: "working" | "asking" | "failed"; progress: string[]; question?: string; error?: string } | null
  /** Places (agents v2 Slice B): an AI agent plan's set-up card (Automations' cards), and what the person picked on it. */
  setup?: unknown; places?: { thing: string; app: string; picked: string[] }[]
  /** Stage 7: its trial before Build it (an AI agent's plan), when the person tapped Try it first. */
  trial?: { state: "running" | "done" | "failed"; run?: number; item?: { title: string; summary: string } | null; held: string[]; steps: number; seconds: number; credits: number | null; error?: string } | null }

import { goesShort } from "@/widgets/short"
import { AgentFace } from "./face"
import { limitsLine } from "./limits"
import { StepByStep } from "./trace"
export { AgentFace, setKindFaces } from "./face"
/** client.tsx hands over the kinds' own plan views once loaded (a glob here would import the kinds in a cycle, as faces). */
let planViewOf: (kind: string) => KindScreens["PlanView"] = () => undefined
export const setPlanViews = (fn: (kind: string) => KindScreens["PlanView"]) => { planViewOf = fn }

export { moodOf, statusLine, when, whenIn, clock, boardOrder } from "./status"
import { byYou, moodOf, statusLine, when, whenIn } from "./status"
export const TONE = { success: "bg-success", warning: "bg-warning", destructive: "bg-destructive", info: "bg-info", muted: "bg-muted-foreground/40" }
export const Dot = ({ tone }: { tone: keyof typeof TONE }) => <span className={cn("inline-block size-2 shrink-0 rounded-full", TONE[tone])} />

/** The build, one line per step, filled in as each is really done. `gentle` (a kind with its own PlanView, today
 *  automations, proven in the team's walkthrough, 23 Nov): a failed step is an amber note saying nothing is half-made, with
 *  Try again inside it when `onRetry` is given (the plan card and panel; its page's Overview has its own). */
export function Steps({ steps, onConnected, gentle }: { steps: Step[]; onConnected?: () => void; gentle?: { onRetry?: () => void } }) {
  return (
    <ul className="flex flex-col gap-2">
      {steps.map(s => (
        <li key={s.key} className="flex flex-col gap-1">
          <span className={cn("flex items-center gap-2 text-sm", s.state === "todo" && "text-muted-foreground")}>
            {s.state === "done" ? <Check className="size-4 text-success" /> : s.state === "doing" ? <Loader2 className="size-4 animate-spin text-info" />
              : s.state === "failed" ? <AlertCircle className={cn("size-4", gentle ? "text-warning" : "text-destructive")} /> : s.state === "needs" ? <Plug className="size-4 text-warning" /> : <Circle className="size-4 text-muted-foreground/50" />}
            {s.label}{s.key === "first" && s.state === "doing" && <span className="text-muted-foreground">: working…</span>}
          </span>
          {/* a step that did not work says so gently, in words, with what to do */}
          {s.note && !(s.key === "first" && s.state === "done") && (s.state === "failed" && gentle
            ? <span className="ml-6 flex flex-col gap-2 rounded-lg border border-warning/40 bg-warning/5 px-3 py-2.5 text-xs">{s.note}<span className="text-muted-foreground">Nothing is half-made. Try again, or tell {CHIEF} what to change.</span>
              {gentle.onRetry && <Button size="sm" variant="outline" className="self-start" onClick={gentle.onRetry}>Try again</Button>}</span>
            : <span className={cn("pl-6 text-xs", s.state === "failed" ? "text-destructive" : "text-muted-foreground")}>{s.note}</span>)}
          {s.state === "needs" && s.app && (s.grant ? <div className="pl-6"><GrantButton slug={s.app} agent={s.grant} onDone={onConnected} /></div> : <ConnectStep slug={s.app} onDone={onConnected} />)}
        </li>
      ))}
    </ul>
  )
}

// Connections lends the popup (connect.ts); found by path so this works with or without it.
type ConnectMod = { connectApp: (a: { slug: string }) => Promise<{ connected: boolean; name?: string; error?: string }>; prepareConnect: (a: { slug: string }) => Promise<unknown> }
const connectMod = Object.values(import.meta.glob<ConnectMod>("../connections/connect.ts", { eager: true }))[0]
function ConnectStep({ slug, onDone }: { slug: string; onDone?: () => void }) {
  const [busy, setBusy] = useState(false)
  useEffect(() => { connectMod?.prepareConnect({ slug }).catch(() => {}) }, [slug])
  return (
    <div className="pl-6">
      <Button size="sm" disabled={busy || !connectMod} onClick={async () => {
        setBusy(true)
        const r = await connectMod!.connectApp({ slug })
        setBusy(false)
        if (r.connected) { toast.success(`${r.name ?? slug} is connected.`); onDone?.() } else if (r.error) toast.error(r.error)
      }}><Plug />{busy ? "Waiting for sign-in" : `Connect ${slug}`}</Button>
    </div>
  )
}

/** The app is connected, but only for other agents: one tap lets this agent use it (Connections' grant). Outline. */
export function GrantButton({ slug, agent, label, onDone }: { slug: string; agent: { agent: string; name: string }; label?: string; onDone?: () => void }) {
  const [busy, setBusy] = useState(false)
  return (
    <Button size="sm" variant="outline" disabled={busy} onClick={async () => {
      setBusy(true)
      try { await api("connections/grant", { body: { slug, agent: agent.agent } }); toast.success(`${agent.name} can use ${label ?? slug} now.`); refresh(`agents/${agent.agent}`); onDone?.() }
      catch (err) { toast.error((err as Error).message) }
      setBusy(false)
    }}><Plug />Give {agent.name} access</Button>
  )
}

/** Built and its first run over. */
const done = (a: { status: string; build: Step[] }) => a.status !== "building" && !a.build.some(s => s.state === "doing")

/** Watches one plan: every second while it is being built, slower once it is live. */
export function useDraft(id: string) {
  const [fast, setFast] = useState(true)
  const q = useApi<Draft>(`agents/drafts/${id}`, { every: fast ? 1200 : 15_000 })
  const live = q.data?.status === "dropped" || q.data?.planning?.state === "asking" || q.data?.planning?.state === "failed" || (q.data?.agent && q.data.agent.status !== "building" && !q.data.agent.build.some(s => s.state === "doing")) // a replaced plan is settled too
  useEffect(() => { setFast(!live) }, [live])
  return q
}

export async function build(id: string) {
  try { await api(`agents/drafts/${id}/build`, { body: {} }); refresh(`agents`) } catch (err) { toast.error((err as Error).message) }
}
/** Drop on the plan card: a plan the person will not build. */
/** Run it now, from the built card: the build kept the trial's result, so this is the person's own extra run. */
export async function runNow(agent: string) {
  try { await api(`agents/${agent}/run`, { body: {} }); toast.success("Running now. Its result shows on its page.") } catch (err) { toast.error((err as Error).message) }
}
export async function drop(id: string) {
  try { await api(`agents/drafts/${id}/drop`, { body: {} }); refresh(`agents/drafts/${id}`) } catch (err) { toast.error((err as Error).message) }
}
/** Stop during Build it: the half-built agent goes and the plan is open again, to change and build again. */
export async function stopBuild(agent: string, draft: string) {
  try { await api(`agents/${agent}/build/stop`, { body: {} }); await refresh(`agents/drafts/${draft}`, "agents") } catch (err) { toast.error((err as Error).message) }
}
export async function resume(agent: string) {
  try { await api(`agents/${agent}/build`, { body: {} }); refresh("agents") } catch (err) { toast.error((err as Error).message) }
}

// Connections' list gives each app its name and logo; Needs you lends its card. Both found by path.
type Conn = { slug: string; app: string; iconUrl: string; status: string }
export function useApps() {
  const q = useApi<Conn[]>("connections")
  return (slug: string) => { const c = q.data?.find(x => x.slug === slug); return { name: c?.app ?? slug, icon: c?.iconUrl ?? "", connected: c?.status === "ok" } }
}
export function AppList({ slugs }: { slugs: string[] }) {
  const app = useApps()
  if (!slugs.length) return <span className="text-muted-foreground">No apps</span>
  return <span className="flex flex-wrap items-center gap-x-3 gap-y-1">{slugs.map(x => { const a = app(x); return (
    <span key={x} className="flex items-center gap-1.5">{a.icon ? <img src={a.icon} alt="" className="size-4 rounded-sm object-contain" /> : <Plug className="size-4 text-muted-foreground" />}{a.name}</span>
  ) })}</span>
}
type NeedMod = { NeedView: ComponentType<{ need: any; compact?: boolean }> }
// places: an AI agent plan's set-up card is Automations' own (loaded when it is in this copy, as the Connect and Needs you parts are)
type SetupMod = { SetupCards: ComponentType<{ draft: string; setup: never; to?: string; after?: string[]; onPick?: (answers: Record<string, never>) => void }> }
const setupMod = Object.values(import.meta.glob<SetupMod>("../automations/setup.tsx", { eager: true }))[0]
const needMod = Object.values(import.meta.glob<NeedMod>("../needs/card.tsx", { eager: true }))[0]
/** One Needs you item, answered right here (the same card as on Needs you). */
export function NeedHere({ id, compact }: { id: string; compact?: boolean }) {
  const q = useApi<{ id: string }>(`needs/${id}`, { every: 3000 })
  if (!needMod) return <Button variant="outline" onClick={() => go("/needs")}>Review in Needs you</Button>
  return q.data ? <needMod.NeedView need={q.data} compact={compact} /> : null
}

/** Facts of a plan or an agent, label on the left (no run-on meta strings). */
export function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
      {rows.map(([k, v]) => <Fragment key={k}><dt className="text-muted-foreground">{k}</dt><dd className="min-w-0">{v}</dd></Fragment>)}
    </dl>
  )
}
const planFacts = (d: Draft): [string, ReactNode][] => [
  ["When", d.when], ["Uses", <AppList slugs={d.apps} />],
  // D268: an AI agent's send to the person's own address runs on its own, so the card says so (stage 10 tester: the card said
  // it asked first for an email to the person, and Build it's first run sent it)
  // D300: what the person asked an OK before moves off "On its own" (and Captain lists it under asks first)
  ...(d.kind === "agent" && d.apps.length ? [["On its own", ["reads", !d.askBefore?.includes("changes") && "saves drafts, labels", !d.askBefore?.includes("sends") && "emails you"].filter(Boolean).join(", ")] as [string, ReactNode]] : []),
  // its default matches D268 for an AI agent (stage 10 real job: "any change in your apps" sat beside "saves drafts, labels")
  ["Asks first", d.apps.length ? (d.asksFirst.length ? d.asksFirst.join(", ") : d.kind === "agent" ? "messages to others, deletes, money" : "any change in your apps") : "nothing: it changes nothing in your apps"],
  // Build it runs it once at once (the first run): said before the tap, not after
  // an AI agent that works only when asked does not run at build (no empty first run); Try it first shows it working
  ...(d.kind === "agent" ? [["Build it", d.onAsk ? "makes it ready; ask it in its chat" : "runs it once now, so you see it work"] as [string, ReactNode]]
    : d.kind === "browser" ? [["Build it", "runs it once now, so you see it work"] as [string, ReactNode]] : []),
]
// ---------- agents UI, screens 1 to 3 (D309 to D311): the plan card, How it works, the trial, built ----------
/** What waits for the person's OK, in one line (the amber line on the card), or null when nothing does. */
export const asksLine = (d: Draft) => !d.apps.length ? null : d.asksFirst.length ? d.asksFirst.join(", ") : d.kind === "agent" ? "Messages to anyone else, deletes and money" : "Any change in your apps"
/** What it does on its own, in a few words (D268, minus what the person asked an OK before, D300). */
const aloneLine = (d: Draft) => !d.apps.length ? "Reads only" : d.kind === "agent" ? ["Reads", !d.askBefore?.includes("changes") && "saves drafts and labels", !d.askBefore?.includes("sends") && "emails you"].filter(Boolean).join(", ") : "Changes in your apps it was made for"
/** Where it looks: Captain's words, else its apps. */
/** An app's slug in plain words ("google-sheets" is "Google Sheets"): the screen cannot read the server's `appWords`. */
const appNamesIn = (slugs: string[]) => { const n = slugs.map(x => x.replace(/[-_]/g, " ").replace(/\b\w/g, c => c.toUpperCase())); return n.length > 1 ? `${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}` : n[0] ?? "" }
const looksLine = (d: Draft) => d.how?.looks || (d.apps.length ? `In ${appNamesIn(d.apps)}` : "What you give it in its chat")
/** P192 (A6): a pick on an AI agent plan's card is kept on the plan as it is made, not only on Continue, so a change to the plan
 *  keeps it. Best effort: a failed save never blocks the person, who can still tap Continue. */
const keepPick = (draft: string) => (answers: Record<string, unknown>) => { void api(`agents/drafts/${draft}/places`, { body: { answers, partial: true } }).catch(() => {}) }
/** Where it works, as picked on its card (Slice B): "Bench Leads (the Leads sheet)". Null until picked. One wording for the
 *  card's line and the panel's row: with the panel open the card goes short, so the row is the only place it shows. */
const placesLine = (d: Pick<Draft, "places">) => d.places?.length ? d.places.map(p => `${p.picked.join(", ")} (${p.thing})`).join("; ") : null
/** The three short facts on the card (when, where it looks, its apps). */
function PlanChips({ d }: { d: Draft }) {
  const chip = "inline-flex items-center gap-1.5 rounded-lg bg-muted/70 px-2.5 py-1 text-xs"
  return (
    <div className="flex flex-wrap gap-1.5">
      <span className={chip}><Clock className="size-3.5 text-muted-foreground" aria-hidden="true" />{d.when}</span>
      {d.how?.looks && <span className={chip}><Globe className="size-3.5 text-muted-foreground" aria-hidden="true" />{d.how.looks}</span>}
      {!!d.apps.length && <span className={chip}><AppList slugs={d.apps} /></span>}
    </div>
  )
}
/** The amber "waits for your OK" line. */
function AsksStrip({ d }: { d: Draft }) {
  const line = asksLine(d)
  if (!line) return null
  return <p className="flex items-start gap-2 rounded-lg bg-warning/10 px-3 py-2 text-sm"><AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" /><span>Waits for your OK: {line.replace(/^./, c => c.toLowerCase())}</span></p>
}
const clock2 = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`
/** Built and live: what is true now. */
function BuiltLine({ a }: { a: AgentCard }) {
  const live = a.status === "live"
  return (
    <div className="flex flex-col gap-2">
      <p className="flex items-center gap-2 text-sm font-medium"><Dot tone={live ? "success" : "muted"} />{a.draft ? "Built and tested, not live yet" : live ? `Live${a.nextRunAt ? ` · next run ${whenIn(a.nextRunAt)}` : ""}` : statusLine(a).text}</p>
      {!!a.last?.needs.length && <p className="rounded-lg bg-warning/10 px-3 py-2 text-sm">{a.last.needs.length} {a.last.needs.length === 1 ? "thing waits" : "things wait"} for your OK</p>}
    </div>
  )
}
const faceMood = (d: Draft): Mood => {
  const a = d.agent, first = a?.build.find(s => s.key === "first")
  return !a ? "ghost" : a.status === "building" || first?.state === "doing" ? "busy" : first?.state === "failed" || a.build.some(s => s.state === "failed") ? "sad" : "happy"
}

/** What its first run wrote, folded to a few lines. */
export function Output({ text: raw, lines = 4 }: { text: string; lines?: number }) {
  const [open, setOpen] = useState(false)
  const text = raw.replace(/\n\s*\n+/g, "\n").trim()
  const long = text.split("\n").length > lines || text.length > lines * 90
  return (
    <div className="flex flex-col gap-1">
      <p className={cn("rounded-lg bg-muted/60 px-3 py-2 text-sm whitespace-pre-wrap", !open && "line-clamp-4")} style={!open ? { WebkitLineClamp: lines } : undefined}>{text}</p>
      {long && <button className="self-start text-xs text-muted-foreground underline underline-offset-2" onClick={() => setOpen(!open)}>{open ? "Show less" : "Show all"}</button>}
    </div>
  )
}

/** The plan Chief drafted, then the same card showing the build, then its first result: one card, drawn from our server. */
/** A plan still being worked out: each thing it did, the one question it needs answered, or why it failed. */
function Planning({ p }: { p: NonNullable<Draft["planning"]> }) {
  return (
    <div className="flex flex-col gap-2 text-sm">
      <ul className="flex flex-col gap-1">
        {p.progress.map((line, i) => <li key={i} className="flex items-start gap-2 text-muted-foreground"><Check className="mt-0.5 size-4 shrink-0 text-success" />{line}</li>)}
        {p.state === "working" && <li className="flex items-center gap-2"><Loader2 className="size-4 animate-spin" />Planning it now. This takes about a minute.</li>}
      </ul>
      {p.state === "asking" && <p className="rounded-lg border p-3">{p.question}<span className="mt-1 block text-xs text-muted-foreground">Answer in the chat and the plan continues.</span></p>}
      {p.state === "failed" && <p className="flex items-start gap-2 text-destructive"><AlertCircle className="mt-0.5 size-4 shrink-0" />{p.error ?? "It could not be planned."}</p>}
    </div>
  )
}

/** `short` (X2b, D364): the plan is open in the panel beside the chat, so an open plan says it in a line here. Captain's chat passes it. */
export function PlanCard({ id, onChange, short }: { id: string; onChange?: () => void; short?: boolean }) {
  const q = useDraft(id), d = q.data, phone = useIsMobile()
  const [busy, setBusy] = useState(false)
  const ready = !!d?.agent && done(d.agent)
  useEffect(() => { if (d?.agent && ready) announceBuilt(d.id, { name: d.agent.name, path: `/agents/${d.agent.id}` }) }, [ready]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!d) return <Card size="sm"><CardContent className="text-sm text-muted-foreground">{q.isError ? "This plan could not be loaded." : "Loading the plan…"}</CardContent></Card>
  const a = d.agent, PV = planViewOf(d.kind)
  // P144: a kind's own card body (automations: the set-up picks, the question, Build it) or a planning question may wait on
  // the person, so those cards never go short
  const brief = goesShort({ beside: !!short, open: d.status === "open", building: !!a, holdsAsk: !!PV || !!d.planning })
  return (
    <Card size="sm">
      <CardHeader>
        <div className="flex items-center gap-3">
          <AgentFace a={a ?? d} size={34} mood={faceMood(d)} />
          <div className="min-w-0"><CardTitle>{d.name}</CardTitle><CardDescription>{d.job}</CardDescription></div>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {brief ? <><PlanChips d={d} /><p className="text-sm text-muted-foreground">The full plan is open on the right.</p></>
        : PV ? <><PV d={d} />{a && !done(a) && <Steps steps={a.build.filter(s => s.state !== "done")} onConnected={() => resume(a.id)} gentle={{ onRetry: () => resume(a.id) }} />}</>
        : !a && d.planning ? (d.kind === "agent" && d.setup && setupMod && d.planning.state === "asking" ? <setupMod.SetupCards draft={d.id} setup={d.setup as never} to={`agents/drafts/${d.id}/places`} after={[`agents/drafts/${d.id}`]} onPick={keepPick(d.id)} /> : <Planning p={d.planning} />) : a ? (done(a) ? <BuiltLine a={a} /> : <Steps steps={a.build} onConnected={() => resume(a.id)} />) : <>
          {/* D309: a few facts, one line for what waits, the rest in How it works (the panel on desktop) */}
          <PlanChips d={d} />
          {placesLine(d) && <p className="text-sm text-muted-foreground">Works in {placesLine(d)}</p>}
          <AsksStrip d={d} />
        </>}
        {!PV && a && done(a) && phone && <FirstResult a={a} compact />}
        {!brief && d.status === "open" && !a && d.trial && <TrialResult t={d.trial} />}
      </CardContent>
      {d.status === "open" && !a && <CardFooter className="gap-2">
        {/* Build it stays in the chat too: every major action is on the left as well */}
        {/* D309/D310: for an AI agent Try it first leads until a good trial, then Build it does; Change and Drop under ⋯ */}
        {(() => {
          const trialFirst = d.kind === "agent" && d.trial?.state !== "done"
          const buildBtn = !d.planning && <Button key="b" variant={trialFirst ? "outline" : "default"} disabled={busy || d.trial?.state === "running"} onClick={async () => { setBusy(true); markBuilding(d.id); await build(d.id); setBusy(false) }}>{busy ? "Building…" : "Build it"}</Button>
          const tryBtn = d.kind === "agent" && !d.planning && <Button key="t" variant={trialFirst ? "default" : "outline"} disabled={busy || d.trial?.state === "running"} onClick={() => tryIt(d.id)}>{d.trial?.state === "running" ? "Trying it…" : d.trial ? "Try it again" : "Try it first"}</Button>
          return trialFirst ? <>{tryBtn}{buildBtn}</> : <>{buildBtn}{tryBtn}</>
        })()}
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" className="ml-auto text-muted-foreground" aria-label="Change or drop" disabled={busy}><MoreHorizontal /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {onChange && !d.planning && <DropdownMenuItem onSelect={onChange}>Change something</DropdownMenuItem>}
            <DropdownMenuItem onSelect={() => drop(d.id)}>Drop</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </CardFooter>}
      {d.status === "dropped" && <CardFooter className="text-muted-foreground">Dropped, or replaced by a newer plan.</CardFooter>}
      {a && a.stoppable && !done(a) && <CardFooter className="flex-wrap items-center gap-2">
        <Button variant="outline" disabled={busy} onClick={async () => { setBusy(true); await stopBuild(a.id, d.id); setBusy(false) }}><Square className="fill-current" />Stop</Button>
        <span className="text-xs text-muted-foreground">Nothing stays half-built: the plan comes back to change and build again.</span>
      </CardFooter>}
      {a && done(a) && <CardFooter className="gap-2"><Button onClick={() => go(`/agents/${a.id}`)}>Open it</Button>{a.status === "live" && !a.draft && <Button variant="outline" onClick={() => runNow(a.id)}>Run it now</Button>}</CardFooter>}
    </Card>
  )
}

/** Stage 7: "Try it first" runs the plan once on the person's real data with every change and send held. */
async function tryIt(id: string) {
  try { await api(`agents/drafts/${id}/trial`, { body: {} }); refresh(`agents/drafts/${id}`) } catch (err) { toast.error((err as Error).message) }
}
/** What the trial did: its result, what it would have changed or sent (held), and about what a run costs. */
function TrialResult({ t }: { t: NonNullable<Draft["trial"]> }) {
  // D310: one live line while it runs (what it has done, the clock); at the end what it found and about what a run costs
  if (t.state === "running") return <div className="flex flex-col gap-1 text-sm text-muted-foreground">
    <p className="flex items-center gap-2"><Loader2 className="size-4 animate-spin" aria-hidden="true" />Trying it once, nothing is sent{t.held.length ? ` · ${t.held.length} held for you` : ""}<span className="ml-auto tabular-nums">{clock2(t.seconds)}</span></p>
    {t.seconds >= 60 && <p className="text-xs">Reading the web can take a few minutes. It stops at 4.</p>}
  </div>
  if (t.state === "failed") return <div className="flex flex-col gap-1 rounded-xl bg-warning/10 p-3 text-sm"><p className="font-medium">The trial did not finish</p><p className="text-muted-foreground">{t.error ?? "Try again, or change the plan."}</p></div>
  return <div className="flex flex-col gap-1 rounded-xl border p-3 text-sm">
    <p className="font-medium">{t.item?.title ?? "Tried on your latest items"}</p>
    {t.item?.summary && <p className="text-muted-foreground line-clamp-2">{t.item.summary}</p>}
    <p className="text-xs text-muted-foreground">{t.held.length ? `${t.held.length} held, nothing sent · ` : "Nothing sent · "}{t.credits !== null ? `about ${t.credits} credits a run` : `${t.seconds} s`}</p>
  </div>
}

/** After the first run: what it wrote and what waits on the person, to answer right here. */
/** After the first run: its work item, with any send waiting on the person answered right there. */
function FirstResult({ a, compact }: { a: AgentCard; compact?: boolean }) {
  const full = useApi<AgentFull>(`agents/${a.id}`, { every: 4000 }).data
  const run = full?.runs.find(r => r.why === "first") ?? full?.runs[0]
  if (!full || !run || run.status === "running") return null
  return <WorkItem a={full} run={run} compact={compact} />
}

// ---------- the work item: one template every agent fills its own way ----------

const RUN_TONE = { running: "info", done: "success", waits: "warning", failed: "destructive", stopped: "warning" } as const
const RUN_WORD = { running: "Working now", done: "Done", waits: "Waits on you", failed: "Did not work", stopped: "Stopped" } // its recap says why: by you, or a spending limit
export const runTone = (r: { status: Run["status"]; recap?: string | null }) => r.status === "stopped" && byYou(r.recap) ? "muted" as const : RUN_TONE[r.status] // your own Stop is quiet
export const runWord = (r: { status: Run["status"] }) => RUN_WORD[r.status]
const WHY: Record<string, string> = { first: "first run", schedule: "on schedule", now: "you ran it" }
export const whyWord = (w: string) => WHY[w] ?? w
/** A run's why: its kind's words when it has them, else ours. */
export const runWhy = (r: { why: string; whyText?: string | null }) => r.whyText ?? whyWord(r.why)

/** What a run did in your apps (reads and sends), as quiet rows. */
export function DidList({ waits }: { waits: Wait[] }) {
  if (!waits.length) return null
  const word: Record<string, string> = { needs: "Waits on you", done: "Done", held: "Approved", scheduled: "Approved", declined: "You declined", failed: "Did not work", running: "Running", cancelled: "Cancelled" }
  return (
    <ul className="flex flex-col gap-1.5 text-sm">
      {[...waits].reverse().map(w => <li key={w.taskId} className="flex items-baseline justify-between gap-3"><span className="min-w-0 truncate">{w.title}</span><span className={cn("shrink-0 text-xs", w.status === "needs" ? "text-warning" : w.status === "failed" ? "text-destructive" : "text-muted-foreground")}>{word[w.status] ?? w.status}</span></li>)}
    </ul>
  )
}

/** One run's work item: its title and summary, the body it chose (text and widgets), what waits on the person
 *  (answered here) and what it did. A run with no item shows its recap. Judging is ours, from the person's answers and
 *  corrections (shown as lessons in its Memory), never a rating asked of them. */
/** `bare`: no header of its own (the run's detail already names it, its time and why: no repeat, the team's check 19 Nov). */
export function WorkItem({ a, run, compact, full, hideNeeds, bare }: { a: { id: string; name: string; crew: string; face: MKind }; run: Run; compact?: boolean; full?: boolean; hideNeeds?: boolean; bare?: boolean }) {
  const [did, setDid] = useState(!!full)
  const item = run.item, needs = run.waits.filter(w => w.status === "needs" && w.needId)
  if (run.status === "running") return (
    <div className="flex items-center gap-3 rounded-xl border border-dashed px-4 py-3">
      <AgentFace a={a} size={26} mood="busy" /><div className="min-w-0"><p className="text-sm font-medium">{run.stopping ? "Stopping" : "Working now"}</p><p className="text-xs text-muted-foreground">{run.stopping ? "Finishing the step it was on" : `Started ${whenIn(run.startedAt)}, ${runWhy(run).toLowerCase()}`}</p></div>
    </div>
  )
  return (
    <article className={cn("overflow-hidden rounded-xl border bg-background", run.status === "failed" && "border-destructive/40")}>
      {!bare && <header className="flex items-start gap-3 px-4 pt-4">
        <AgentFace a={a} size={26} mood={run.status === "failed" ? "sad" : ""} />
        <div className="min-w-0 flex-1">
          <h3 className="font-medium">{run.status === "failed" ? "This run did not work" : item?.title || run.recap || "Run"}</h3>
          <p className="text-xs text-muted-foreground">{when(run.startedAt)}, {runWhy(run).toLowerCase()}</p>
        </div>
        <span className="flex shrink-0 items-center gap-1.5 text-xs"><Dot tone={runTone(run)} />{runWord(run)}</span>
      </header>}
      <div className="flex flex-col gap-3 px-4 py-3">
        {run.status === "failed" ? <p className="text-sm text-destructive">{run.recap}</p> : <>
          {item?.summary && <p className="text-sm">{item.summary}</p>}
          {run.covered && <p className="text-xs text-muted-foreground">{run.covered}</p>}
          {item?.body && <Rich content={item.body} act={act} quiet />}
          {!item && run.output && <Output text={run.output} />}
        </>}
        {!hideNeeds && needs.length > 1 && <p className="pt-1 text-xs font-medium text-muted-foreground">{needs.length} for you to approve, edit or decline</p>}
        {!hideNeeds && needs.map(w => <NeedHere key={w.taskId} id={w.needId!} compact={compact} />)}
        {!!run.waits.length && (did
          ? <div className="flex flex-col gap-2 rounded-lg bg-muted/40 px-3 py-2.5"><p className="text-xs font-medium text-muted-foreground">What it did in your apps</p><DidList waits={run.waits} /></div>
          : <button className="self-start text-xs text-muted-foreground underline underline-offset-2" onClick={() => setDid(true)}>What it did in your apps ({run.waits.length})</button>)}
      </div>
    </article>
  )
}
/** Taps inside an agent's widgets: links open; nothing else goes anywhere (asking is Needs you's). */
const act = (action: string, payload?: unknown) => { if (action === "open" && typeof payload === "string" && payload.startsWith("/")) go(payload) }

/** One part of the agent on the canvas: outlined and faint until its step is really done, then solid, as v6 built things. */
function Part({ title, state, note, children }: { title: string; state?: Step["state"]; note?: string; children: ReactNode }) {
  const done = state === "done", doing = state === "doing"
  return (
    <section className={cn("flex flex-col gap-2 rounded-xl border p-4 transition-colors duration-500", done ? "bg-background" : "border-dashed", state === "failed" && "border-destructive/50", state === "needs" && "border-warning/60")}>
      <h3 className={cn("flex items-center gap-2 text-sm font-medium", !done && "text-muted-foreground")}>
        {done && <Check className="size-4 text-success" />}{state === "failed" && <AlertCircle className="size-4 text-destructive" />}{state === "needs" && <Plug className="size-4 text-warning" />}
        {title}{doing && <span className="font-normal">, now</span>}
      </h3>
      <div className={cn("text-sm transition-opacity duration-500", !done && state !== "needs" && state !== "failed" && "opacity-45")}>{children}</div>
      {note && <p className={cn("text-xs", state === "failed" ? "text-destructive" : "text-muted-foreground")}>{note}</p>}
    </section>
  )
}

/** The big view right of Chief's chat on desktop: the agent itself, its parts filling in as each real step finishes,
 *  then its first result with any send waiting on the person, answered right here. */
export function PlanCanvas({ id }: { id: string }) {
  const d = useDraft(id).data
  if (!d) return null
  const a = d.agent, st = (k: string) => a?.build.find(s => s.key === k)
  const doing = a?.build.find(s => s.state === "doing" || s.state === "needs" || s.state === "failed")
  const NOW: Record<string, string> = { instructions: "Writing its instructions", apps: "Checking its apps", rules: "Setting its rules", schedule: "Setting its schedule", first: "Doing its first run in your apps" }
  const apps = st("apps"), PV = planViewOf(d.kind)
  if (PV) return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-5 py-2">
      <div className="flex items-center gap-4">
        <AgentFace a={a ?? d} size={44} mood={faceMood(d)} />
        <div className="min-w-0"><h2 className="text-xl font-semibold tracking-tight">{d.name}</h2><p className="text-sm text-muted-foreground">{d.job}</p></div>
      </div>
      {a && !done(a) && <Steps steps={a.build.filter(s => s.state !== "done")} onConnected={() => resume(a.id)} gentle={{ onRetry: () => resume(a.id) }} />}
      <PV d={d} big />
      {a && done(a) && <Button className="self-start" variant="outline" onClick={() => go(`/agents/${a.id}`)}>Open {a.name}</Button>}
    </div>
  )
  // agents UI (D309 to D311): the panel shows only what the chat card cannot: How it works, then what a trial found and
  // held (drawn as a test), then once built its first result. Never the plan's text again.
  const t = !a ? d.trial : null
  const line = !a ? (d.status === "dropped" ? "Dropped, or replaced by a newer plan." : t?.state === "running" ? `Trying it · ${clock2(t.seconds)} · nothing is sent` : t?.state === "done" ? "Tried on your latest items" : "Try it first, or Build it")
    : doing ? `${NOW[doing.key] ?? doing.label}${doing.state === "doing" ? "…" : ""}` : done(a) ? (a.draft ? "Built and tested, not live yet" : a.status === "live" ? `Live${a.nextRunAt ? ` · next run ${whenIn(a.nextRunAt)}` : ""}` : statusLine(a).text) : d.job
  const rows: [string, ReactNode, boolean?][] = [
    ["Wakes", d.when], ["Looks", looksLine(d)], ...(placesLine(d) ? [["Works in", placesLine(d)] as [string, ReactNode]] : []),
    ["Decides", d.how?.decides || d.job], ["On its own", aloneLine(d)],
    ...(asksLine(d) ? [["Asks you", asksLine(d), true] as [string, ReactNode, boolean]] : []),
  ]
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-6 py-2">
      <div className="flex items-center gap-4">
        <AgentFace a={a ?? d} size={48} mood={t?.state === "running" ? "busy" : faceMood(d)} />
        <div className="min-w-0">
          <h2 className="text-lg font-semibold tracking-tight">{d.name}</h2>
          <p className="flex items-center gap-2 text-sm text-muted-foreground">{t?.state === "running" && <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />}{line}</p>
        </div>
      </div>
      {a && !done(a) && <Steps steps={a.build} onConnected={() => resume(a.id)} />}
      <section className="flex flex-col gap-2" aria-label="How it works">
        <h3 className="text-xs font-medium text-muted-foreground">How it works</h3>
        <ol className="flex flex-col gap-1.5">
          {rows.map(([k, v, ask]) => <li key={k} className="grid grid-cols-[6.5rem_1fr] gap-3 rounded-xl border bg-background px-3.5 py-2.5 text-sm"><span className={cn("text-muted-foreground", ask && "text-warning")}>{k}</span><span className="min-w-0">{v}</span></li>)}
        </ol>
        {!!d.how?.mine?.length && <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">I chose for you:{d.how.mine.map((m, i) => <span key={i} className="rounded-md border border-dashed px-1.5 py-0.5">{m}</span>)}</p>}
      </section>
      {t && t.state !== "failed" && !!t.held.length && <section className="flex flex-col gap-2" aria-label="What it would do">
        <h3 className="text-xs font-medium text-muted-foreground">It would do <span className="text-warning">· only a test: nothing written or sent</span></h3>
        <ul className="flex flex-col gap-1">{t.held.slice(0, 8).map((h, i) => <li key={i} className="rounded-lg border border-dashed bg-background px-3 py-2 text-sm">{h}</li>)}</ul>
      </section>}
      {t?.state === "done" && t.item && <section className="flex flex-col gap-1.5 rounded-xl border bg-background p-4 text-sm" aria-label="What it found">
        <p className="font-medium">{t.item.title}</p>{t.item.summary && <p className="text-muted-foreground">{t.item.summary}</p>}
        <p className="text-xs text-muted-foreground">{limitsLine(t.credits)}</p>
      </section>}
      {t?.state === "failed" && <p className="rounded-xl bg-warning/10 p-3 text-sm">{t.error ?? "The trial did not finish."}</p>}
      {t && t.state !== "running" && !!t.run && <StepByStep run={t.run} />}
      {a?.draft ? <Part title="Make it live"><p>It was tested on your latest items, with every send held back. It is a draft: nothing runs until you make it live.</p><MakeLive id={a.id} /></Part>
        : a && done(a) && <section className="flex flex-col gap-2" aria-label="First result"><h3 className="text-xs font-medium text-muted-foreground">First result</h3><FirstResult a={a} /></section>}
      {a && done(a) && <div className="flex gap-2"><Button onClick={() => go(`/agents/${a.id}`)}>Open it</Button>{a.status === "live" && !a.draft && <Button variant="outline" onClick={() => runNow(a.id)}>Run it now</Button>}</div>}
    </div>
  )
}

/** An agent as a card, with the change just made and its Undo (Chief's change_agent shows this). */
export function AgentChip({ id, version }: { id: string; version?: number }) {
  const q = useApi<AgentFull>(`agents/${id}`)
  const a = q.data
  if (!a) return <Card size="sm"><CardContent className="text-sm text-muted-foreground">{q.isError ? "This agent is gone." : "Loading…"}</CardContent></Card>
  const v = version ? a.versions.find(x => x.n === version) : undefined
  const s = statusLine(a)
  return (
    <Card size="sm">
      <CardContent className="flex flex-col gap-3">
        <button className="flex items-center gap-3 text-left" onClick={() => go(`/agents/${a.id}`)}>
          <AgentFace a={a} size={30} mood={moodOf(a)} />
          <span className="min-w-0 flex-1"><b className="block font-medium">{a.name}</b><span className="flex items-center gap-1.5 text-xs text-muted-foreground"><Dot tone={s.tone} />{s.text}</span></span>
        </button>
        {v && <VersionLine agent={a} v={v} />}
      </CardContent>
    </Card>
  )
}

/** "Version 3 · Stripe emails first · Undo". Only the latest change that is not undone can be undone. */
export function VersionLine({ agent, v, plain }: { agent: { id: string; versions: Version[] }; v: { n: number; what: string; undone: boolean; by?: string }; plain?: boolean }) {
  const latest = agent.versions.find(x => !x.undone)
  const [busy, setBusy] = useState(false)
  return (
    <div className={cn("flex items-center gap-2 text-sm", !plain && "rounded-lg border px-3 py-2", v.undone && "opacity-60")}>
      <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs">Version {v.n}</span>
      <span className="min-w-0 flex-1">{v.what}{v.by === "care" ? <span className="text-muted-foreground"> · by Care</span> : v.by === "chief" ? <span className="text-muted-foreground"> · by {CHIEF}</span> : null}</span>
      {v.undone ? <span className="text-xs text-muted-foreground">Undone</span>
        : latest?.n === v.n && v.n > 1 && <Button size="sm" variant="outline" disabled={busy} onClick={async () => {
          setBusy(true)
          try { await api(`agents/${agent.id}/undo`, { body: { n: v.n } }); refresh("agents"); toast.success(`Undid version ${v.n}.`) } catch (err) { toast.error((err as Error).message) }
          setBusy(false)
        }}><Undo2 />Undo</Button>}
    </div>
  )
}

/** Make it live on a plan's card: a refusal (its flow could not be switched on) shows its reason right under the button, not
 *  only as a toast in a corner (automations rerun, 22 Nov: the person saw nothing happen). */
export function MakeLive({ id }: { id: string }) {
  const [busy, setBusy] = useState(false), [why, setWhy] = useState("")
  const go = async () => {
    setBusy(true); setWhy("")
    try { await api(`agents/${id}/pause`, { body: { paused: false } }); refresh("agents"); toast.success("Live: it runs on its own now.") }
    catch (err) { const m = (err as Error).message; setWhy(m); toast.error(m) }
    finally { setBusy(false) }
  }
  return <div className="mt-3 flex flex-col gap-2">
    <Button className="self-start" disabled={busy} onClick={go}>{busy ? "Switching it on…" : "Make it live"}</Button>
    {why && <p role="alert" className="rounded-lg border border-warning/40 bg-warning/5 px-3 py-2 text-sm">{why}<span className="mt-1 block text-xs text-muted-foreground">It stays switched off, so nothing runs. Try again in a minute.</span></p>}
  </div>
}
