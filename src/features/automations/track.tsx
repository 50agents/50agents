// The track on screen (spec automations-ui, 19 Nov): one card per start and step, each with its app's own icon (or the
// step's mark: AI, a condition, a calculation, a wait), the data it hands on between cards, its settings, and once
// tested what it did with the real item, sends held. Used by the plan card and canvas (PlanView) and, later, the
// automation's home and its runs. Screens only: the shapes mirror server/track.ts.
import { Fragment, useEffect, useRef, useState } from "react"
import { cardState, questionShows, questionText } from "./question"
import { AlertCircle, Calculator, Check, Clock, ExternalLink, GitBranch, Globe, Loader2, Play, Sparkles, Timer } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet"
import { api, refresh, useApi } from "@/lib/api"
import { go, replace } from "@/lib/router"
import { cn } from "@/lib/utils"
import { toast } from "sonner"
import { MakeLive, build, type Draft } from "@/features/agents/parts"
import { markBuilding } from "@/features/chief/start"
import { useIsMobile } from "@/hooks/use-mobile"
import { SetupCards, SetupDone, picksWords, usePicksLeft, type Setup } from "./setup"
import { Face, LEAD } from "@/face"
import { buildMood } from "./mood"
import { failedToday } from "./counts"
import { testedOn } from "./testedon"
import { sameDay } from "./chat-run"

export type Mark = "app" | "ai" | "if" | "set" | "delay" | "clock" | "call" | "web"
export type AppRef = { slug: string; name: string; icon?: string; color?: string }
type KV = { label: string; value: string }
export type Station = { key: string; mark: Mark; app?: AppRef; say: string; state: "todo" | "done"; passes: string[]; settings: KV[]; asks?: boolean; /** a tool step: its tool and whether the person marked it their own service */ tool?: string; own?: boolean; writes?: boolean; test?: { did: string; values?: KV[]; found?: string; held?: { app: string; action: string; inputs: KV[] }; error?: string }; today?: number; failedToday?: number }
/** A raw date as a person reads it, in their own time (task 5, live tests: "2025-07-07T14:30:00.000000Z" was shown). */
// also an email's own date ("Mon, 23 Nov 2026 05:30:15 +0000", walkthrough 23 Nov)
const nice = (v: string) => ((/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v) || /^[A-Z][a-z]{2}, \d{1,2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}/.test(v)) && !Number.isNaN(Date.parse(v)) ? new Date(v).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : v)
export type Track = { /** what this build made that needs a word (a form with no questions yet), with its link when known */ notes?: { text: string; href?: string; label?: string }[]; stations: Station[]; sample?: { title: string; sub: string; real?: boolean } | null; tested?: { real: boolean; ran: string[]; held: string[]; ok: boolean } | null }
type PlanTrack = { state: "working" | "ready" | "asking" | "failed"; progress: string[]; question: string | null; error: string | null; track: Track | null; setup?: Setup | null }


const MARKS = { ai: Sparkles, if: GitBranch, set: Calculator, delay: Timer, clock: Clock, call: Play, web: Globe } as const

/** The station's icon: the app's own (viaSocket's), or the mark of a built-in step. */
export function StationIcon({ s, size = 32, dim }: { s: Pick<Station, "mark" | "app">; size?: number; dim?: boolean }) {
  const box = { width: size, height: size }
  if (s.mark === "app" && s.app?.icon) return <span className={cn("grid shrink-0 place-items-center rounded-lg border bg-background", dim && "opacity-50")} style={box}><img src={s.app.icon} alt={s.app.name} className="size-[60%] object-contain" /></span>
  if (s.mark === "app") return <span className={cn("grid shrink-0 place-items-center rounded-lg border bg-muted text-xs font-semibold", dim && "opacity-50")} style={box} aria-label={s.app?.name}>{(s.app?.name ?? "?").slice(0, 1).toUpperCase()}</span>
  const Icon = MARKS[s.mark]
  return <span className={cn("grid shrink-0 place-items-center rounded-lg border", s.mark === "ai" ? "bg-foreground text-background" : "bg-background", dim && "opacity-50")} style={box}><Icon className="size-[50%]" aria-label={s.mark === "ai" ? "AI step" : s.mark === "if" ? "Condition" : undefined} /></span>
}

// a test's word on each step: a tick when it ran, "Test" (calm, not a warning) when what it would write or send was only
// shown ("Not sent" looked like an error; "instead of Ran … a tickbox")
const DID: Record<string, { word: string; tone: string }> = {
  ran: { word: "✓", tone: "text-success text-sm" }, held: { word: "Test", tone: "text-muted-foreground" }, skipped: { word: "Not needed this time", tone: "text-muted-foreground" },
  failed: { word: "Did not work", tone: "text-destructive" }, "not reached": { word: "Not reached", tone: "text-muted-foreground" },
}

/** What a held send or write would look like, drawn the way the app shows it: a message as a message, a row under its
 *  columns, anything else as a few labelled values (less text, the test as evidence). */
function HeldPreview({ held }: { held: NonNullable<NonNullable<Station["test"]>["held"]> }) {
  const msg = held.inputs.find(v => /^(text|message|body|content|email body)$/i.test(v.label))
  const row = !msg && /row|record|entry/i.test(held.action)
  return (
    <div className="flex flex-col gap-1.5 rounded-lg border bg-muted/20 p-2.5 text-xs">
      <span className="text-muted-foreground">{row ? "The row it would add" : "What it would send"}</span>
      {msg ? <div className="flex flex-col gap-0.5 rounded-md border bg-background p-2 text-sm">
        {held.inputs.filter(v => v !== msg).slice(0, 2).map(v => <span key={v.label} className="text-xs text-muted-foreground">{v.label}: {nice(v.value)}</span>)}
        <span className="whitespace-pre-wrap">{nice(msg.value)}</span>
      </div>
      : row ? <div className="overflow-x-auto"><table className="text-xs"><thead><tr>{held.inputs.map(v => <th key={v.label} className="border-b px-2 py-1 text-left font-medium text-muted-foreground">{v.label}</th>)}</tr></thead>
        <tbody><tr>{held.inputs.map(v => <td key={v.label} className="bg-warning/5 px-2 py-1">{nice(v.value)}</td>)}</tr></tbody></table></div>
      : <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">{held.inputs.map(v => <Fragment key={v.label}><dt className="text-muted-foreground">{v.label}</dt><dd className="min-w-0 break-words">{nice(v.value)}</dd></Fragment>)}</dl>}
    </div>
  )
}

/** The shine that sweeps across anything still loading ("that wave and shine that its being
 *  built and loaded"). One keyframe, drawn by whichever part needs it first. */
export const SHINE = "bg-[linear-gradient(90deg,var(--color-muted)_0%,color-mix(in_oklab,var(--color-muted),white_70%)_50%,var(--color-muted)_100%)] bg-[length:200%_100%] motion-safe:animate-[fa-shine_1.6s_ease-in-out_infinite]"
export const ShineStyle = () => <style>{"@keyframes fa-shine{0%{background-position:100% 0}100%{background-position:-100% 0}}"}</style>

/** A step not found yet: its shape, grey, in the place the real card will take ("the card actually replaces
 *  the loading so it feels like something was loading in the background"). */
function SkeletonCard({ last }: { last: boolean }) {
  return (
    <li className="flex flex-col" aria-hidden="true">
      <ShineStyle />
      <div className="flex gap-3 rounded-xl border border-dashed bg-background p-4">
        <span className={cn("size-8 shrink-0 rounded-lg", SHINE)} />
        <div className="flex flex-1 flex-col justify-center gap-2"><span className={cn("h-2.5 w-3/5 rounded", SHINE)} /><span className={cn("h-2 w-2/5 rounded", SHINE)} /></div>
      </div>
      {!last && <div className="ml-[1.55rem] h-4 w-0.5 border-l-2 border-dashed" />}
    </li>
  )
}

/** One step as a card: what it does, what it did on the test, and what it passes on, in as few words as it can. */
function StationCard({ s, last, working, compact, waiting, testing }: { s: Station; last: boolean; working: boolean; compact?: boolean; waiting?: boolean; testing?: boolean }) {
  const [open, setOpen] = useState(false)
  const todo = s.state === "todo", t = s.test, did = t ? DID[t.did] : undefined
  // the whole card opens its settings ("on clicking opens the settings, we dont need this cta"); on a phone
  // they open as a sheet from the bottom, so the steps stay in place (canvas frame F, D321)
  const opens = !compact && !!s.settings.length, phone = useIsMobile()
  const settings = <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">{s.settings.map(v => <Fragment key={v.label}><dt className="text-muted-foreground">{v.label}</dt><dd className="min-w-0 break-words">{nice(v.value)}</dd></Fragment>)}</dl>
  return (
    <li className="flex min-w-0 flex-col animate-in fade-in duration-300">
      <div role={opens ? "button" : undefined} tabIndex={opens ? 0 : undefined} aria-expanded={opens ? open : undefined}
        onClick={opens ? () => setOpen(o => !o) : undefined} onKeyDown={opens ? e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setOpen(o => !o) } } : undefined}
        className={cn("flex gap-3 rounded-xl border bg-background", compact ? "p-3" : "p-4", opens && "cursor-pointer transition-colors hover:bg-muted/30", todo && "border-dashed", t?.did === "failed" && "border-destructive/50", waiting && "border-warning/60 bg-warning/5")}>
        <StationIcon s={s} size={compact ? 28 : 32} dim={todo} />
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <div className="flex items-start justify-between gap-2">
            <p className={cn("min-w-0 flex-1 break-words text-sm font-medium", todo && "text-muted-foreground")}>{s.say}</p>
            {waiting && <span className="shrink-0 text-xs font-medium text-warning">Your pick</span>}
            {!waiting && did && <span className={cn("shrink-0 text-xs", did.tone)} aria-label={t?.did === "ran" ? "Worked" : undefined}>{did.word}</span>}
            {!waiting && !did && s.asks && <span className="shrink-0 text-xs text-warning">Asks you first</span>}
            {s.today !== undefined && <span className="shrink-0 text-right text-sm font-semibold tabular-nums">{s.today}{!!s.failedToday && <span className="block text-xs font-normal text-destructive">{s.failedToday} did not work</span>}</span>}
          </div>
          {/* still being worked out: the shine, not a spinner */}
          {((todo && working) || testing) && !waiting && <span className={cn("h-2 rounded", todo ? "w-2/5" : "w-1/4", SHINE)} aria-hidden="true" />}
          {t?.found && <p className="break-words text-xs text-muted-foreground">{t.found}</p>}
          {!!t?.values?.length && <div className="flex flex-wrap gap-1">{t.values.map(v => <span key={v.label} className="max-w-full break-words rounded-md bg-muted px-1.5 py-0.5 text-xs"><span className="text-muted-foreground">{v.label}:</span> {nice(v.value)}</span>)}</div>}
          {t?.held && <HeldPreview held={t.held} />}
          {t?.error && <p className="rounded-lg bg-warning/5 px-2.5 py-1.5 text-xs"><span className="font-medium text-warning">In the test, this step did not work.</span> {t.error}</p>}
          {opens && open && !phone && <div className="mt-1 border-t pt-2">{settings}</div>}
          {/* what it hands to the next step, as small chips (nothing text heavy) */}
          {!!s.passes.length && !last && !t && <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground"><span aria-label="Passes on">→</span>{s.passes.map(x => <span key={x} className="max-w-full break-words rounded-md border px-1.5">{x}</span>)}</div>}
        </div>
      </div>
      {!last && <div className={cn("ml-[1.55rem] h-4 w-0.5", todo ? "border-l-2 border-dashed" : "bg-foreground/40")} aria-hidden="true" />}
      {opens && phone && <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="bottom" className="max-h-[80vh] gap-3 overflow-y-auto rounded-t-2xl p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <div className="flex items-center gap-3"><StationIcon s={s} size={28} /><SheetTitle className="text-base">{s.say}</SheetTitle></div>
          <SheetDescription className="sr-only">What this step is set to</SheetDescription>
          {settings}
          <p className="text-xs text-muted-foreground">To change it, say it in its chat.</p>
        </SheetContent>
      </Sheet>}
    </li>
  )
}

/** The whole track: the real item first when there is one, then every station, then steps still to find as skeletons. */
export function TrackView({ track, working, compact, waiting, skeletons = 0, testing }: { track: Track; working?: boolean; compact?: boolean; waiting?: (s: Station) => boolean; skeletons?: number; testing?: boolean }) {
  const n = track.stations.length
  return (
    // narrower and centred, not full-width bars
    <div className={cn("flex flex-col gap-3", !compact && "mx-auto w-full max-w-2xl")}>
      {track.sample && <div className="rounded-xl border bg-muted/30 px-3 py-2.5">{track.sample.real === false ? <p className="text-xs text-muted-foreground">A sample from viaSocket (no real one yet)</p> : <p className="text-xs text-success">{testedOn(track.stations[0])}</p>}<p className="text-sm font-medium">{track.sample.title}</p>{track.sample.sub && <p className="text-xs text-muted-foreground">{track.sample.sub.split(" · ").map(nice).join(" · ")}</p>}</div>}
      {track.notes?.map(n => <p key={n.text} className="rounded-xl border border-warning/40 bg-warning/5 px-3 py-2.5 text-sm">{n.text}{n.href && <> <a href={n.href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium underline underline-offset-2"><ExternalLink className="size-3.5" aria-hidden="true" />{n.label ?? "Open it"}</a></>}</p>)}
      <ShineStyle />
      <ol className="flex flex-col">
        {track.stations.map((s, i) => <StationCard key={s.key} s={s} last={i === n - 1 && !skeletons} working={!!working} compact={compact} waiting={waiting?.(s)} testing={testing && !s.key.startsWith("start")} />)}
        {Array.from({ length: skeletons }, (_, i) => <SkeletonCard key={`sk${i}`} last={i === skeletons - 1} />)}
      </ol>
    </div>
  )
}

/** The steps as one row of icons, for the chat card when the side panel has the whole track (the panel
 *  never repeats the chat, the chat never repeats the panel). */
function MiniTrack({ stations, waiting }: { stations: Station[]; waiting: (s: Station) => boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5" aria-label="Its steps">
      {stations.map((s, i) => <Fragment key={s.key}>{i > 0 && <span className="h-px w-2 bg-border" aria-hidden="true" />}<span className={cn("rounded-lg", waiting(s) && "ring-2 ring-warning/60")}><StationIcon s={s} size={24} dim={s.state === "todo"} /></span></Fragment>)}
    </div>
  )
}

/** The builder's one question; its "- " lines are the person's real options (their sheets, labels), each a tap that
 *  answers in the chat (C5, 20 Nov: it asked for a sheet link in a text box though the account was connected). */
export function questionParts(text: string): { question: string; options: string[] } {
  const [question = "", ...rest] = text.split("\n")
  return { question, options: rest.filter(l => l.startsWith("- ")).map(l => l.slice(2)) }
}
/** A tap that asks for new words, which goes to Captain; every other tap carries the same build on (P151). */
const CHANGE = "Change what it should do"
function Asking({ text, draft }: { text: string; draft?: string }) {
  const { question, options } = questionParts(text)
  const [picked, setPicked] = useState<string | null>(null)
  // a tap answers the build itself, with every pick kept (P151: as a chat turn, Captain drafted again and the picks were
  // lost); "Change what it should do", or a plan with no draft here, still goes to Captain's chat
  const say = async (o: string) => {
    setPicked(o)
    if (!draft || o === CHANGE) return void dispatchEvent(new CustomEvent("50agents:say", { detail: o }))
    try { await api(`automations/drafts/${draft}/answer`, { body: { answer: o } }); refresh(`automations/drafts/${draft}/track`); refresh(`agents/drafts/${draft}`) }
    catch (err) { setPicked(null); toast.error((err as Error).message) }
  }
  return (
    <div className="rounded-xl border border-warning/50 bg-warning/5 p-3 text-sm">
      <p className="font-medium">{question}</p>
      {options.length > 0
        ? <div className="mt-2 flex flex-wrap gap-2">{options.map(o => <Button key={o} size="sm" variant={picked === o ? "default" : "outline"} disabled={!!picked} onClick={() => say(o)}>{o}</Button>)}</div>
        : <p className="mt-1 text-xs text-muted-foreground">Answer in the chat and it carries on.</p>}
    </div>
  )
}

/** Something did not go as planned, said gently and plainly ("elegant error handling … we never
 *  make the user not know what broke … softly tell them and explain what is up"): what happened, why in plain words,
 *  and what to do next, with the one action that helps. Amber, never a red wall. */
export function Problem({ title, why, next, action }: { title: string; why?: string | null; next?: string; action?: { label: string; run: () => void } }) {
  return (
    <div role="status" className="flex gap-3 rounded-xl border border-warning/40 bg-warning/5 p-4 text-sm">
      <AlertCircle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <p className="font-medium">{title}</p>
        {why && <p className="text-muted-foreground">{why}</p>}
        {next && <p>{next}</p>}
        {action && <Button size="sm" variant="outline" className="mt-1 self-end" onClick={action.run}>{action.label}</Button>}
      </div>
    </div>
  )
}
const sayInChat = (text: string) => dispatchEvent(new CustomEvent("50agents:say", { detail: text }))

/** While Build it makes it in viaSocket: its page, taking shape, so the wait is never empty. */
function Making({ small }: { small?: boolean }) {
  return (
    <div className={cn("flex flex-col gap-3", !small && "mx-auto w-full max-w-2xl rounded-2xl border bg-background p-5")} aria-label="Its page, being made">
      <ShineStyle />
      {!small && <p className="text-sm text-muted-foreground">Its page, being made</p>}
      <div className="grid grid-cols-4 gap-2">{[0, 1, 2, 3].map(i => <span key={i} className={cn("rounded-lg", small ? "h-6" : "h-14", SHINE)} />)}</div>
      {!small && <div className="flex flex-col gap-2">{[0, 1, 2].map(i => <span key={i} className={cn("h-9 rounded-lg", SHINE)} />)}</div>}
    </div>
  )
}

/** The builder's lines so far, one after the other: done ones ticked, the current one pulsing ( *  "the progress … should appear one after the other"; no timer). */
function Progress({ lines, working, max = 6, follow }: { lines: string[]; working: boolean; max?: number; follow?: boolean }) {
  const seen = lines.filter((l, i) => l && l !== lines[i - 1]).slice(-max)
  // in the chat, the newest line stays in view as the card grows ("the flow didnt scroll")
  const end = useRef<HTMLOListElement>(null)
  useEffect(() => { if (follow) end.current?.lastElementChild?.scrollIntoView({ block: "nearest", behavior: "smooth" }) }, [follow, seen.length])
  if (!seen.length) return working ? <p className="flex items-center gap-2 text-sm text-muted-foreground"><span className="size-2 shrink-0 animate-pulse rounded-full bg-info" aria-hidden="true" />Finding the apps</p> : null
  return (
    <ol ref={end} className="flex flex-col gap-1 text-sm" aria-live="polite">
      {seen.map((l, i) => { const now = working && i === seen.length - 1; return (
        <li key={`${i}-${l}`} className={cn("flex items-start gap-2 animate-in fade-in slide-in-from-bottom-1 duration-300", !now && "text-muted-foreground")}>
          {now ? <span className="mt-1.5 size-2 shrink-0 animate-pulse rounded-full bg-info" aria-hidden="true" /> : <Check className="mt-0.5 size-3.5 shrink-0 text-success" aria-hidden="true" />}<span className="min-w-0">{l}</span>
        </li>
      ) })}
    </ol>
  )
}

/** Agents' plan card and canvas (KindScreens.PlanView). Two places, never the same card twice:
 *  - the side panel (`big`): what it does now and the one main action at the top, then the steps as they are found
 *    (skeletons first), which ones wait on a pick, and once the test settles what each did with the real item;
 *  - the chat card: the same progress as plain lines, one after the other, so the chat stays alive; the set-up picks
 *    and the one question; Build it and the build's steps (Agents' card). On a phone the panel opens full screen.
 *  Once built, the person is taken to its page with Make it live pointed at. */
export function PlanView({ d, big }: { d: Draft; big?: boolean }) {
  const path = `automations/drafts/${d.id}/track`
  // the plan's own state is the fresher one once read (the team's live test, 22 Nov: after Continue the card still read
  // "asking" from Agents' copy, so it stopped reading and showed nothing while the build worked for minutes)
  const [fresh, setFresh] = useState<PlanTrack | null>(null)
  const { state, working, asking } = cardState(fresh, d.planning?.state)
  // read again while it works, and while it waits on set-up cards we have not read yet (baseline 21 Nov: the reading
  // stopped when planning did, so cards saved in that gap never showed and 4 of 6 testers saw "Answer in the chat")
  const [haveCards, setHaveCards] = useState(false)
  const q = useApi<PlanTrack>(path, { every: working || (asking && !haveCards) ? 2500 : undefined })
  const p = q.data, track = p?.track, a = d.agent
  useEffect(() => { if (p) setFresh(p) }, [p])
  useEffect(() => { refresh(path) }, [d.planning?.state]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setHaveCards(!!p?.setup) }, [p?.setup])
  const phone = useIsMobile()
  const [building, setBuilding] = useState(false)
  // built as a draft: straight to its page, Make it live pointed at, once per automation
  useEffect(() => {
    if (!big || !a?.draft || !a.build.every(s => s.state === "done" || s.key === "first")) return
    const k = `50agents:golive:${a.id}`
    try { if (sessionStorage.getItem(k)) return; sessionStorage.setItem(k, "1") } catch { return }
    go(`/agents/${a.id}?live`)
  }, [big, a?.draft, a?.id, a?.build]) // eslint-disable-line react-hooks/exhaustive-deps
  // the set-up cards (20 Nov): while the plan waits on them; never on a plan that was replaced or dropped
  const setup = p?.setup ?? null, open = d.status === "open", setting = open && asking && !!setup && !setup.answers
  const cardsComing = asking && !setup && /^Set up /.test(d.planning?.question ?? "")
  // a question in words after the cards were answered still shows (live test, 29 Nov: the build asked for a test entry once its
  // cards were done, and the card kept reading its last progress line, because the question showed only with no cards at all)
  const questionUp = questionShows({ asking, open, cardsComing, setup })
  const lines = p?.progress ?? d.planning?.progress ?? []
  // while it works, a test result can be replaced by the next try, so results show once it settles (the team's walkthrough,
  // 23 Nov: "the cards keep doing not sent only a test to normal and back")
  const stations = (track?.stations ?? []).map(s => (working ? { ...s, test: undefined } : s))
  const shown: Track = { ...(track ?? { stations: [] }), stations }
  // which steps wait on a pick (before the plan is written the steps are its apps, keyed app0, app1…)
  const waiting = (s: Station) => setting && !!setup!.cards.some(c => c.kind === "event"
    ? (s.key.startsWith("start") || /^app\d/.test(s.key)) && s.app?.slug === c.app
    : s.key === c.step || (!s.key.startsWith("start") && s.app?.slug === c.app))
  const ready = !d.planning && !a && state !== "failed"
  const failed = state === "failed" && open && <Problem title="This one could not be finished" why={p?.error ?? d.planning?.error ?? "An app answered in a way it did not expect."} next="Nothing was made or sent. Try it again, or tell Captain what to change." action={{ label: "Try again", run: () => sayInChat("Please try building it again.") }} />
  const making = !!a && !a.draft && a.status === "building"
  const live = a && !a.draft && a.status === "live" && (a.held
    ? <p className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm">{a.held}</p>
    : <p className="flex items-center gap-2 rounded-xl border p-3 text-sm"><span className="size-2 rounded-full bg-success" aria-hidden="true" />Live{d.when ? `: ${d.when.replace(/^\w/, x => x.toLowerCase())}` : ""}</p>)
  // Captain's face at the top of the panel follows the build: one face, never two at once
  // the picks still to make, read from the same answers the cards in the chat hold, so it moves as each card is set (P151:
  // it read "3 picks wait on you" after two were set, until Continue)
  const picksLeft = usePicksLeft(d.id, setting ? setup : null)
  const waitsOnYou = setting || (questionUp)
  const face = <Face m={LEAD} size={30} className="shrink-0" mood={buildMood({ state, working, waiting: !!waitsOnYou, ready: ready && open, built: !!a?.draft, line: lines.at(-1) })} />
  const buildIt = <Button disabled={building} onClick={async () => { setBuilding(true); markBuilding(d.id); await build(d.id); setBuilding(false) }}>{building ? "Building…" : "Build it"}</Button>

  if (big) return (
    <div className="flex flex-col gap-4">
      {/* the main action and what it does now sit at the top, never below the fold */}
      {(ready && open) || setting || (questionUp) ? (
        <div className="sticky top-0 z-10 -mx-1 flex flex-wrap items-center gap-3 rounded-xl border bg-background/95 px-4 py-3 backdrop-blur">
          {ready && open ? <><span className="flex min-w-0 flex-1 items-center gap-2 text-sm">{face}<Check className="size-4 shrink-0 text-success" />{track?.tested?.real === false ? "Tested on a sample" : testedOn(track?.stations[0])}. Nothing was written or sent.</span>{buildIt}</>
            : <span className="flex min-w-0 items-center gap-2 text-sm font-medium text-warning">{face}<span className="size-2 shrink-0 rounded-full bg-warning" aria-hidden="true" />{setting ? picksWords(picksLeft) : "One question waits on you, in the chat"}</span>}
        </div>
      ) : null}
      {working && <div className="mx-auto flex w-full max-w-2xl items-start gap-3">{face}<div className="min-w-0 flex-1 pt-1"><Progress lines={lines} working max={4} /></div></div>}
      {stations.length || working || cardsComing
        ? <TrackView track={shown} working={working} waiting={waiting} testing={working && /^Testing/.test(lines.at(-1) ?? "")} skeletons={(working || cardsComing) && !track?.tested ? Math.max(0, 3 - stations.length) : 0} />
        : null}
      {failed && <div className="mx-auto flex w-full max-w-2xl items-start gap-3">{face}<div className="min-w-0 flex-1">{failed}</div></div>}
      {ready && <dl className="mx-auto grid w-full max-w-2xl grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 rounded-xl border bg-background p-3 text-sm">
        <dt className="text-muted-foreground">Runs</dt><dd>{d.when}</dd>
        {d.asksFirst.map(x => { const [what, how] = x.split(/: (?=[^:]+$)/); return <Fragment key={x}><dt className="text-muted-foreground">{/asks you/.test(how ?? "") ? "Asks you first" : "On its own"}</dt><dd>{what}</dd></Fragment> })}
      </dl>}
      {making && <Making />}
      {a?.draft && <div className="mx-auto flex w-full max-w-2xl flex-col gap-2 rounded-xl border bg-background p-3"><p className="flex items-center gap-2 text-sm">{face}Built and switched off. Nothing runs until you make it live.</p><MakeLive id={a.id} /></div>}
      {live && <div className="mx-auto w-full max-w-2xl">{live}</div>}
    </div>
  )

  return (
    <div className="flex flex-col gap-3">
      {/* the chat stays alive with what is happening, as plain lines; the panel has the cards */}
      {open && (working || (lines.length > 0 && !ready && !a && state !== "failed" && !setting)) && <Progress lines={lines} working={working} follow />}
      {phone && !!stations.length && !setting && <MiniTrack stations={stations} waiting={waiting} />}
      {setting && <SetupCards key={JSON.stringify(setup!.cards.map(c => c.key))} draft={d.id} setup={setup!} />}
      {setup?.answers && !working && <SetupDone setup={setup} />}
      {cardsComing && open && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" aria-hidden="true" />Getting your picks ready…</p>}
      {questionUp && <Asking text={questionText(fresh ?? p, d.planning?.question)} draft={open ? d.id : undefined} />}
      {failed}
      {ready && <p className="flex items-center gap-2 text-sm"><Check className="size-4 shrink-0 text-success" />{track?.tested?.real === false ? "Tested on a sample from your app." : `${testedOn(track?.stations[0])}.`} Nothing was written or sent.</p>}
      {making && <Making small />}
      {a?.draft && phone && <MakeLive id={a.id} />}
      {live}
    </div>
  )
}

// ---------- its home and its runs (batch 2) ----------

type Home = { track: Track; runs: number; filtered: number; failed: number; credits: number }
type LogStep = { key: string; did: string; ms: number; credits: number; got?: KV[]; found?: string; error?: string; say: string; mark: Mark; app?: AppRef; writes?: boolean }
type Log = { at: string; credits: number; steps: LogStep[]; /** tried again already (once per failed run) */ again?: boolean }

/** Its home, as a dashboard ("a proper dashboard as the home with proper distinction and gaps and
 *  breathable space without anything being overwhelming"): a failed step first when there is one, today in four
 *  cards, then how it works (the track with today's count through each step) beside its latest runs. Agents' own
 *  Overview shows only Care's line, Waits on you and apps it cannot use above it (`overviewOnly`). */
type HomeRun = { id: number; status: string; startedAt: string; recap?: string | null; item?: { title?: string } | null; credits?: number | null }
export function HomeTrack({ a, openRun }: { a: { id: string; name?: string; when?: string; status?: string; draft?: boolean; nextRunAt?: string | null; runs?: HomeRun[] }; openRun?: (id: number) => void }) {
  // read again as soon as a run lands, not up to 30 s later (round, 21 Nov: "Runs today 0" next to a Done run)
  const h = useApi<Home>(`automations/${a.id}/track?runs=${a.runs?.length ?? 0}`, { every: 30_000 }).data
  const runs = a.runs ?? [], lastFailed = runs.find(r => r.status === "failed")
  const card = "rounded-2xl border bg-background"
  // its place is held from the first frame ("the how it works flow is not visible for some time after the page loads")
  if (!h) return (
    <section className="flex flex-col gap-6" aria-busy="true">
      <ShineStyle />
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">{[0, 1, 2, 3].map(i => <div key={i} className={cn(card, "h-24 border-transparent", SHINE)} />)}</div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]"><div className={cn(card, "h-80 border-transparent", SHINE)} /><div className={cn(card, "h-80 border-transparent", SHINE)} /></div>
    </section>
  )
  const failing = h.track.stations.filter(s => s.failedToday), failedN = failedToday(runs, sameDay)
  const next = a.nextRunAt ? new Date(a.nextRunAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : null
  const stats: [string, string | number, string?][] = [
    ["Runs today", h.runs],
    ["Did something", h.runs - h.filtered],
    // the same count as the phone header (counts.ts), not the flow log's
    ["Did not work", failedN, failedN ? "text-destructive" : undefined],
    a.status === "live" ? ["Next", next ?? "When one comes in"] : ["Status", a.draft ? "Draft" : a.status === "paused" ? "Paused" : "Not live"],
  ]
  return (
    <section className="flex flex-col gap-6">
      {failing.map(s => (
        <div key={s.key} className="flex flex-wrap items-center gap-3 rounded-2xl border border-destructive/40 bg-destructive/5 px-5 py-4">
          <StationIcon s={s} size={28} />
          <p className="min-w-0 flex-1 text-sm"><span className="font-medium">{s.say}</span> did not work {s.failedToday === 1 ? "once" : `${s.failedToday} times`} today.</p>
          {lastFailed && openRun && <Button size="sm" variant="outline" onClick={() => openRun(lastFailed.id)}>Open the run</Button>}
        </div>
      ))}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {stats.map(([k, v, tone]) => (
          <div key={k} className={cn(card, "flex flex-col gap-1 px-5 py-4")}>
            <span className="text-xs text-muted-foreground">{k}</span>
            <span className={cn("text-2xl font-semibold tabular-nums", typeof v === "string" && "text-lg", tone)}>{v}</span>
          </div>
        ))}
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className={cn(card, "flex min-w-0 flex-col gap-4 p-5")}>
          <div className="flex items-baseline justify-between gap-3"><h3 className="text-sm font-semibold">How it works</h3><span className="text-xs text-muted-foreground">today, through each step</span></div>
          <TrackView track={h.track} />
        </div>
        <div className={cn(card, "flex min-w-0 flex-col gap-2 p-5")}>
          <div className="flex items-baseline justify-between gap-3"><h3 className="text-sm font-semibold">Latest runs</h3>{runs.length > 5 && <button className="text-xs text-muted-foreground hover:text-foreground hover:underline" onClick={() => replace(`/agents/${a.id}/work`)}>All {runs.length}</button>}</div>
          {runs.length ? <ul className="-mx-2 flex flex-col">
            {runs.slice(0, 6).map(r => (
              <li key={r.id}><button className="flex w-full items-center gap-3 rounded-lg px-2 py-2.5 text-left hover:bg-muted/40" onClick={() => openRun?.(r.id)}>
                <span className={cn("size-2 shrink-0 rounded-full", r.status === "failed" ? "bg-destructive" : r.status === "waits" ? "bg-warning" : r.status === "running" ? "bg-info" : "bg-success")} aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate text-sm">{r.status === "running" ? "Working now" : r.item?.title || r.recap || "Run"}</span>
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{new Date(r.startedAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}</span>
              </button></li>
            ))}
          </ul> : <p className="py-6 text-center text-sm text-muted-foreground">{a.status === "live" ? "Its first run shows here." : a.draft ? "Make it live and its runs show here." : "Paused. Resume it and its runs show here."}</p>}
        </div>
      </div>
    </section>
  )
}

const DONE: Record<string, { word: string; tone: string }> = {
  ran: { word: "Done", tone: "text-success" }, waits: { word: "Waits on you", tone: "text-warning" }, skipped: { word: "Not needed this time", tone: "text-muted-foreground" },
  failed: { word: "Did not work", tone: "text-destructive" }, "not done": { word: "Not done: an earlier step did not work", tone: "text-muted-foreground" },
  "not reached": { word: "Not reached", tone: "text-muted-foreground" }, "handed off": { word: "Handed to the AI agent", tone: "text-info" },
}

/** A run step by step (Agents' run detail, KindScreens.RunSteps): each step's icon, what it did, how long, the values it
 *  gave, and an error in the app's own words with Fix with Captain. */
export function RunSteps({ a, run }: { a: { id: string; name: string }; run: { id: number; status: string } }) {
  const l = useApi<Log>(`automations/${a.id}/runs/${run.id}/log`, { enabled: run.status !== "running" }).data
  const [asked, setAsked] = useState(false), [again, setAgain] = useState(false)
  if (!l) return null
  // Try again (frame 10): the same item that came in, once more, through Run now's path; the new run lands in Runs
  // what already wrote or sent in this run happens again on Try again (security review, 24 Nov: a second row, a second message)
  const redo = l.steps.filter(s => s.did === "ran" && s.writes).map(s => s.say)
  const tryAgain = async () => { setAgain(true); try { const r = await api<{ next: string }>(`automations/${a.id}/runs/${run.id}/again`, { body: {} }); toast.success(r.next); refresh("agents"); refresh(`automations/${a.id}/runs`) } catch (err) { setAgain(false); toast.error((err as Error).message) } }
  const fix = async (s: LogStep) => { setAsked(true); try { await api(`agents/${a.id}/chat`, { body: { message: `The step "${s.say}" did not work: ${s.error}. Please fix it.` } }); toast.success("Care is looking into it. It reports in its chat.") } catch (err) { toast.error((err as Error).message) } }
  return (
    <ol className="flex flex-col gap-2" aria-label="Its steps in this run">
      {l.steps.map(s => { const d = DONE[s.did] ?? { word: s.did, tone: "text-muted-foreground" }; return (
        <li key={s.key} className={cn("flex gap-3 rounded-xl border p-3", s.did === "failed" && "border-destructive/50 bg-destructive/5", ["not done", "not reached", "skipped"].includes(s.did) && "opacity-60")}>
          <StationIcon s={s} size={28} />
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <div className="flex items-start justify-between gap-2"><p className="text-sm font-medium">{s.key === "start" ? `Started: ${s.say}` : s.say}</p><span className={cn("shrink-0 text-xs", d.tone)}>{d.word}{s.ms ? ` · ${(s.ms / 1000).toFixed(1)} s` : ""}</span></div>
            {s.found && <p className="text-xs text-muted-foreground">{s.found}</p>}
            {!!s.got?.length && <div className="flex flex-wrap gap-1">{s.got.map(v => <span key={v.label} className="rounded-md bg-muted px-1.5 py-0.5 text-xs"><span className="text-muted-foreground">{v.label}:</span> {nice(v.value)}</span>)}</div>}
            {s.error && <><p className="text-xs"><span className="text-muted-foreground">{s.app?.name ? `${s.app.name} said: ` : ""}</span>{s.error}</p><div className="flex flex-wrap justify-end gap-2">{l.again ? <span className="self-center text-xs text-muted-foreground">Tried again already: see its new run in Runs.</span> : <Button size="sm" variant="outline" disabled={again} onClick={tryAgain}>{again ? "Trying again…" : "Try again"}</Button>}<Button size="sm" variant="outline" disabled={asked} onClick={() => fix(s)}>Fix with Captain</Button></div>
              {!l.again && !again && !!redo.length && <p className="text-xs text-muted-foreground">Try again does every step again, also these that already worked: {redo.join("; ")}.</p>}</>}
          </div>
        </li>
      ) })}
    </ol>
  )
}

// ---------- Usage (batch 3) ----------

type UsageData = { /** what setting it up cost, from the ledger (null before the server sends it) */ setup?: number | null; days: { day: string; runs: number; failed: number; nothing: number }[]; runs: number; failed: number; nothing: number; typicalMs: number | null; failing: { say: string; app?: string | null; times: number; error: string; at: string; run: number }[]
  /** each step's charge, averaged over the runs it did something in (frame 13) */ perStep?: { key: string; say: string; mark: Mark; app: AppRef | null; credits: number }[] }

/** Its Usage (canvas frame 13, settled 24 Nov, D319): the numbers in one row, runs per day, where a run's credits go step
 *  by step, and each step that did not work in the app's own words, with Open the run (its log, in a sheet). */
export function Usage({ a }: { a: { id: string; name: string; runs: { credits?: number | null }[] } }) {
  const [days, setDays] = useState(7)
  const [open, setOpen] = useState<number | null>(null)
  const u = useApi<UsageData>(`automations/${a.id}/usage?days=${days}`).data
  const paid = a.runs.map(r => r.credits).filter((x): x is number => typeof x === "number")
  const each = paid.length ? Math.round((paid.reduce((n, x) => n + x, 0) / paid.length) * 10) / 10 : null
  const top = Math.max(1, ...(u?.days.map(d => d.runs) ?? [1]))
  const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" })
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex gap-1">{[7, 30].map(n => <Button key={n} size="sm" variant={n === days ? "default" : "outline"} onClick={() => setDays(n)}>{n} days</Button>)}</div>
        {/* what building it cost, from our server's record, so it never resets */}
        {u?.setup != null && u.setup > 0 && <p className="text-sm text-muted-foreground">Setting it up used <span className="font-medium text-foreground tabular-nums">{u.setup}</span> credits.</p>}
      </div>
      {!u && <><ShineStyle /><div className={cn("h-40 rounded-xl", SHINE)} aria-busy="true" /></>}
      {u && !u.runs && <p className="rounded-2xl border px-5 py-8 text-center text-sm text-muted-foreground">No runs in these {days} days yet. Its numbers show here once it runs.</p>}
      {u && !!u.runs && <>
        <div className="grid grid-cols-3 border-y sm:grid-cols-6">
          {[["Runs", String(u.runs)], ["Did something", String(u.runs - u.nothing - u.failed)], ["Nothing to do", String(u.nothing)], ["Did not work", String(u.failed)], ["Typical run", u.typicalMs ? `${(u.typicalMs / 1000).toFixed(1)} s` : "–"], ["Credits a run", each === null ? "–" : `about ${each}`]].map(([k, v], i) => (
            <div key={k} className={cn("flex min-w-0 flex-col py-2 pl-3", i % 3 && "border-l", i >= 3 && "max-sm:border-t", i === 3 && "sm:border-l")}><span className="text-xs text-muted-foreground">{k}</span><span className={cn("text-lg font-semibold tabular-nums", k === "Did not work" && v !== "0" && "text-destructive")}>{v}</span></div>
          ))}
        </div>
        <div className="flex flex-col gap-2" aria-label="Runs per day">
          <div className="flex h-32 items-end gap-1 border-b">
            {u.days.map(d => <div key={d.day} className="flex h-full flex-1 flex-col justify-end" title={`${day(d.day)}: ${d.runs} runs, ${d.failed} did not work, ${d.nothing} had nothing to do`}>
              {!!d.failed && <div className="bg-destructive" style={{ height: `${(d.failed / top) * 100}%` }} />}
              <div className="rounded-t-sm bg-foreground/70" style={{ height: `${((d.runs - d.failed - d.nothing) / top) * 100}%` }} />
              {!!d.nothing && <div className="bg-muted-foreground/25" style={{ height: `${(d.nothing / top) * 100}%` }} />}
            </div>)}
          </div>
          <div className="flex justify-between text-xs text-muted-foreground"><span>{u.days[0] ? day(u.days[0].day) : ""}</span><span>Did something · <span className="text-destructive">did not work</span> · nothing to do</span><span>today</span></div>
        </div>
        <div className="grid min-w-0 gap-6 md:grid-cols-2">
          <section className="flex min-w-0 flex-col gap-1"><h3 className="mb-1 text-sm font-medium">Where the credits go, a run</h3>
            {u.perStep?.length ? u.perStep.map(x => <div key={x.key} className="flex items-center gap-3 border-b py-2 text-sm last:border-0"><StationIcon s={{ mark: x.mark, app: x.app ?? undefined }} size={24} /><span className="min-w-0 flex-1 truncate">{x.say}</span><span className="tabular-nums">{x.credits}</span></div>)
              : <p className="text-sm text-muted-foreground">No step was charged in these {days} days.</p>}
          </section>
          <section className="flex min-w-0 flex-col gap-2"><h3 className="text-sm font-medium">Steps that did not work</h3>
            {u.failing.length ? u.failing.map(f => (
              <div key={f.say} className="flex flex-col gap-1 rounded-xl border border-warning/40 bg-warning/5 p-3 text-sm break-words">
                <p className="font-medium">{f.say} · {f.times === 1 ? "once" : `${f.times} times`}</p>
                {f.error && <p>{f.app ? `${f.app} said: ` : ""}"{f.error}"</p>}
                <p className="text-xs text-muted-foreground">Last: {day(f.at)}, {new Date(f.at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}</p>
                {f.run > 0 && <Button size="sm" variant="outline" className="self-end" onClick={() => setOpen(f.run)}>Open the run</Button>}
              </div>))
              : <p className="text-sm text-muted-foreground">None in these {days} days.</p>}
          </section>
        </div>
      </>}
      <Sheet open={open !== null} onOpenChange={o => !o && setOpen(null)}>
        <SheetContent className="gap-3 overflow-y-auto p-4 data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
          <SheetTitle>The run that did not work</SheetTitle>
          <SheetDescription className="sr-only">Its steps in that run</SheetDescription>
          {open !== null && <RunSteps a={a} run={{ id: open, status: "done" }} />}
        </SheetContent>
      </Sheet>
    </div>
  )
}
