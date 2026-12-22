// Agents (v3). The sidebar lists the agents flat under "Agents"; Home shows them as rows; /agents is the
// crew board. One agent is one page: its sections on a rail inside it (Overview, Chat, Work, Setup, Memory, and any its
// kind adds). One chat: the big box at the bottom of a section sends to it and opens the Chat section, the same on a
// phone. A run's detail opens in the right column. Sections switch in place (replace), so Back leaves the agent.
import { StopButton, StoppedLine, useStoppable } from "@/lib/stop"
import { cloneElement, useEffect, useRef, useState, type ComponentType, type ReactNode } from "react"
import { ArrowUp, Bot, ChevronLeft, MessageSquare, MoreHorizontal, Paperclip, Pause, Play, Search, Send, Square, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { SidebarGroup, SidebarGroupLabel, useSidebar, SidebarMenu, SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { Page } from "@/components/page"
import { dateWords, fullWhen } from "../chief/when"
import { BackButton } from "@/components/back"
import { DangerButton, DetailBody, DetailHeader, DetailPanel, DetailRow, DetailSection } from "@/components/detail"
import { CARE_RED, crewColour, Face, LEAD } from "@/face"
import { api, refresh, useApi } from "@/lib/api"
import { CHIEF, SHOW_CREDITS } from "@/lib/product"
import { go, replace, usePath } from "@/lib/router"
import { cn } from "@/lib/utils"
import { useIsMobile } from "@/hooks/use-mobile"
import { useWide } from "@/hooks/use-wide"
import type { ClientFeature } from "@/features/types"
import { ToolPage } from "./tools"
import { PICKS, foldGroups, pickOf, rowOf, shows, working, type Pick } from "./sidebar"
import { GroupCard, GroupSide } from "./group"
import { AgentHome, AgentKnows, AgentSetup, LatestRun, OutcomePills, RunOutcome, WaitStrip } from "./page"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { FileChip, uploadFile, useAttachments, useRecorder, type Attached } from "@/features/chief/composer"
import { takeChatStart } from "../chief/start"
import { handOverText } from "../chief/chat-start"
import { YouText } from "../chief/you-text"
import { AgentFace, AppList, setKindFaces, setPlanViews, GrantButton, DidList, Dot, moodOf, NeedHere, runTone, runWord, statusLine, Steps, VersionLine, when, whenIn, runWhy, WorkItem, resume, creditWords, boardOrder, type AgentCard, type AgentFull, type KindScreens, type Run } from "./parts"

const useAgents = () => useApi<{ agents: AgentCard[] }>("agents", { every: 10_000 })
const EMPTY = "Nothing running yet"
/** An empty state: one big quiet line. */
const Dormant = ({ children }: { children: ReactNode }) => <p className="py-12 text-center text-2xl font-medium tracking-tight text-muted-foreground/50">{children}</p>
/** The agent's own colour, mixed toward white by `a` (0 is the colour itself). */
const tint = (crew: string, a: number) => { const h = crewColour(crew); return "#" + [1, 3, 5].map(i => { const v = parseInt(h.slice(i, i + 2), 16); return Math.round(v + (255 - v) * a).toString(16).padStart(2, "0") }).join("") }
const shade = (crew: string, a: number) => { const h = crewColour(crew); return "#" + [1, 3, 5].map(i => Math.round(parseInt(h.slice(i, i + 2), 16) * (1 - a)).toString(16).padStart(2, "0")).join("") }

// Memory lends each agent's memory view; found by path so this works with or without it.
const OwnerMemory = Object.values(import.meta.glob<{ OwnerMemory?: ComponentType<{ owner: string; embedded?: boolean }> }>("../memory/client.tsx", { eager: true }))[0]?.OwnerMemory
// Other kinds add their own sections (an automation's Steps, say): `agent-kind.tsx` in their folder, default export KindScreens.
const KINDS = Object.values(import.meta.glob<{ default: KindScreens }>("../*/agent-kind.tsx", { eager: true })).map(m => m.default)
const kindScreens = (kind: string) => KINDS.find(k => k.kind === kind)
setKindFaces(kind => kindScreens(kind)?.Face)
setPlanViews(kind => kindScreens(kind)?.PlanView)

/** What it is doing, in its words: its latest summary, or what waits, or when it runs next. */
function nowLine(a: AgentCard) {
  const s = statusLine(a)
  return s.tone === "success" && a.last?.recap ? { ...s, text: a.last.recap } : s
}
const toneText = (t: string) => t === "warning" ? "text-warning" : t === "destructive" ? "text-destructive" : "text-muted-foreground"

// ---------- the list: sidebar, Home rows, the crew board ----------

/** The board's pick lives in ?show=; a change tells the board (the path alone does not change, so usePath would not). */
const SHOW_EVENT = "agents-show"
function goShow(pick: Pick, how: "go" | "replace") {
  const path = `/agents?show=${pick}`
  if (how === "go") go(path); else replace(path)
  window.dispatchEvent(new Event(SHOW_EVENT))
}
function useShowParam() {
  const [search, setSearch] = useState(() => location.search)
  useEffect(() => {
    const f = () => setSearch(location.search)
    window.addEventListener(SHOW_EVENT, f); window.addEventListener("popstate", f)
    return () => { window.removeEventListener(SHOW_EVENT, f); window.removeEventListener("popstate", f) }
  }, [])
  return search
}

/** The sidebar, under the main items (the last of which is Agents, the board): what is working, flat (live, building,
 *  needing a look), its face, its name, what waits; then "All your agents" with the total (D340, 26 Nov). */
function SideList() {
  const path = usePath(), every = useAgents().data?.agents ?? [], folded = useSidebar().state === "collapsed"
  // a group is one line; with none, `rows` is one row per agent, as before
  const rows = foldGroups(every), list = rows.filter(r => working(rowOf(r)))
  const open = /^\/agents\/(agent-[a-z0-9]+)/.exec(path)?.[1]
  // its own section under every option; its heading is the way to the board (D212: "Your agents can just be
  // the agents header, which is clickable"), so it shows even before the first agent
  return (
    <SidebarGroup className="border-t pt-3">
      <SidebarGroupLabel asChild>
        <button onClick={() => go("/agents")} className={cn("cursor-pointer hover:text-sidebar-foreground", path === "/agents" && "text-sidebar-foreground")}>Your agents</button>
      </SidebarGroupLabel>
      {!!list.length && <SidebarMenu>
        {list.map(r => r.group ? <GroupSide key={r.group.id} g={r.group} parts={r.parts} path={path} folded={folded} /> : (a => (
          <SidebarMenuItem key={a.id}>
            <SidebarMenuButton isActive={open === a.id} onClick={() => go(`/agents/${a.id}`)} tooltip={a.held ? `${a.name} (${a.held.toLowerCase()})` : a.status === "paused" ? `${a.name} (paused)` : a.name} className={cn((a.status === "paused" || a.held) && "text-muted-foreground")}>
              {/* folded, the rail is one face wide: an app shows its lead alone, not its group (manager, 13 Nov) */}
              {folded ? <Face m={{ id: a.crew, name: a.name, kind: a.face }} size={22} mood={moodOf(a)} /> : <AgentFace a={a} size={22} mood={moodOf(a)} />}
              <span className="truncate">{a.name}</span>
              {(a.status === "paused" || a.held) && <span className="ml-auto shrink-0 text-xs">{a.draft ? "Draft" : a.held?.startsWith("Held") ? "Held" : "Paused"}</span>}
            </SidebarMenuButton>
            {!!a.last?.waits && <SidebarMenuBadge className="text-warning">{a.last.waits}</SidebarMenuBadge>}
          </SidebarMenuItem>
        ))(r.agent))}
      </SidebarMenu>}
      {!!every.length && !folded && (
        <button onClick={() => goShow("all", "go")} className="mt-1 flex w-full cursor-pointer items-center justify-between rounded-md px-2 py-1.5 text-xs text-muted-foreground hover:text-sidebar-foreground">
          <span>All your agents</span><span>{rows.length}</span>
        </button>
      )}
    </SidebarGroup>
  )
}

const KIND_WORD: Record<string, string> = { normal: "AI agent", agent: "AI agent", browser: "browser agent", automation: "automation", app: "app" }
const dotTone = (t: string) => t === "success" ? "bg-success" : t === "warning" ? "bg-warning" : t === "destructive" ? "bg-destructive" : t === "info" ? "bg-info" : "bg-muted-foreground/50"
const wordTone = (t: string) => t === "success" ? "text-success" : t === "warning" ? "text-warning" : t === "destructive" ? "text-destructive" : t === "info" ? "text-info" : "text-muted-foreground"

/** Home (D217, slot main): "Your crew", state first, paused last (`boardOrder`). Desktop: aligned columns (face, name and
 *  kind, state then what it did or what's next, time). Phone: face, name, state, what. Nothing when there are none. */
function HomeBlock() {
  const all = useAgents().data?.agents ?? []
  if (!all.length) return null
  const list = boardOrder(all)
  return (
    <section>
      <h2 className="mb-2.5 flex items-center gap-2 text-[15px] font-semibold">
        <button onClick={() => go("/agents")} className="hover:underline">Your crew</button><span className="font-normal text-muted-foreground">{list.length}</span>
        <button onClick={() => go("/agents")} className="ml-auto text-sm font-normal text-muted-foreground hover:text-foreground">See all</button>
      </h2>
      <div className="divide-y overflow-hidden rounded-[14px] border">
        {list.map(a => {
          const s = statusLine(a)
          // the second line: what it did last in its words, else its job (a new one, or one being built)
          const what = a.last?.recap && s.text !== a.last.recap ? a.last.recap : a.status === "live" && a.nextRunAt && !s.text.startsWith("Next") ? `Next run: ${whenIn(a.nextRunAt)}` : a.job
          const tm = a.last?.status === "running" ? "now" : a.last ? when(a.last.at).replace(/^Today /, "") : ""
          return (
            <button key={a.id} onClick={() => go(`/agents/${a.id}`)}
              className="grid w-full grid-cols-[56px_minmax(0,1fr)_auto] items-center gap-3 px-3.5 py-3 text-left hover:bg-muted/40 md:grid-cols-[64px_minmax(0,170px)_minmax(0,1fr)_70px] md:px-4">
              <span className="flex"><AgentFace a={a} size={a.kind === "browser" ? 36 : 34} mood={moodOf(a)} /></span>
              {/* desktop: name and kind, then the state in its own column */}
              <span className="hidden min-w-0 md:block"><b className="block truncate font-medium">{a.name}</b><span className="block text-xs text-muted-foreground">{KIND_WORD[a.kind] ?? a.kind}</span></span>
              <span className="min-w-0">
                <b className="block truncate font-medium md:hidden">{a.name}</b>
                <span className={cn("flex items-center gap-1.5 truncate text-[13px] font-medium md:text-[13.5px]", wordTone(s.tone))}><span className={cn("size-[7px] shrink-0 rounded-full", dotTone(s.tone))} /><span className="truncate">{s.text}</span></span>
                <span className="block truncate text-[13px] text-muted-foreground">{what}</span>
              </span>
              <span className="text-right text-xs text-muted-foreground">{tm}</span>
            </button>
          )
        })}
      </div>
    </section>
  )
}

/** /agents: the crew board. Each badge in the agent's own colour: its face, what it is doing, when it runs next. */
function AgentsPage() {
  const q = useAgents(), all = q.data?.agents, [find, setFind] = useState(""), search = useShowParam()
  // a group is one card and counts once; with none, each row is one agent, in boardOrder's order, as before
  const folded = foldGroups(boardOrder(all ?? [])), found = new Set(boardOrder(all ?? [], find).map(a => a.id))
  const pick = pickOf(search, folded.map(rowOf))
  const count = (p: Pick) => folded.filter(r => shows(rowOf(r), p)).length
  const list = all && folded.filter(r => shows(rowOf(r), pick) && (r.agent ? found.has(r.agent.id) : r.parts.some(a => found.has(a.id)) || r.group.name.toLowerCase().includes(find.trim().toLowerCase())))
  const NONE: Record<Pick, string> = { live: "Nothing live", paused: "Nothing paused", drafts: "No drafts", all: EMPTY }
  return (
    <Page title="Agents" description="What keeps working for you."
      actions={<Button onClick={() => go("/chief/new?draft=" + encodeURIComponent("Every weekday at 9, "))}><MessageSquare />Ask {CHIEF} for one</Button>}>
      {!!all?.length && <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label="Show">
        {PICKS.map(p => <Button key={p.key} size="sm" variant={pick === p.key ? "default" : "outline"} aria-pressed={pick === p.key} onClick={() => goShow(p.key, "replace")}>{p.label} {count(p.key)}</Button>)}
      </div>}
      {!!all?.length && <div className="relative mb-5 max-w-sm"><Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" /><Input value={find} onChange={e => setFind(e.target.value)} placeholder="Search agents" aria-label="Search agents" className="pl-9" /></div>}
      {!list ? <Skeleton className="h-48 rounded-2xl" /> : !all?.length ? <Dormant>{EMPTY}</Dormant> : !list.length ? <Dormant>{find.trim() ? "No agent matches" : NONE[pick]}</Dormant> : (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {list.map(r => r.group ? <GroupCard key={r.group.id} g={r.group} parts={r.parts} /> : (a => { const s = nowLine(a), flag = a.status === "building" ? "Being built" : a.held ? (a.held.startsWith("Held") ? "Held" : "Paused") : a.draft ? "Draft" : a.status === "paused" ? "Paused" : a.last?.status === "running" ? "Working now" : a.last?.waits ? "Waits on you" : ""; return (
            <button key={a.id} onClick={() => go(`/agents/${a.id}`)} className={cn("flex flex-col overflow-hidden rounded-2xl border text-left transition-colors hover:border-foreground/30", s.tone === "warning" && "border-warning/40", a.status === "paused" && "opacity-70")}>
              <span className="relative flex h-20 items-start justify-end px-4 pt-3" style={{ background: tint(a.crew, 0.82) }}>
                {flag && <span className="rounded-full bg-background/80 px-2 py-0.5 text-xs font-medium" style={{ color: shade(a.crew, 0.45) }}>{flag}</span>}
                <span className="absolute -bottom-7 left-4 rounded-[18px] bg-background p-1"><AgentFace a={a} size={52} mood={moodOf(a)} /></span>
              </span>
              <span className="flex flex-1 flex-col gap-2 px-4 pt-9 pb-4">
                <b className="text-base font-semibold">{a.name}</b>
                <span className={cn("line-clamp-2 text-sm", s.tone === "warning" || s.tone === "destructive" ? toneText(s.tone) : "")}>{s.text}</span>
                <span className="mt-auto truncate pt-2 text-xs text-muted-foreground">{a.nextRunAt && a.status === "live" ? `Next ${whenIn(a.nextRunAt)}` : a.when}</span>
              </span>
            </button>
          ) })(r.agent))}
        </div>
      )}
    </Page>
  )
}

// ---------- one agent: one page, its sections inside it ----------

type Ctx = { a: AgentFull; phone: boolean; openRun: (id: number) => void; ask: (text: string) => void }
type Section = { key: string; label: string; count?: number; warn?: boolean; render: (c: Ctx) => ReactNode }

function useActs(a: { id: string; name: string }) {
  return async (path: string, body: unknown, ok: string) => { try { await api(`agents/${a.id}/${path}`, { body }); refresh("agents"); toast.success(ok) } catch (err) { toast.error((err as Error).message) } }
}
function RunButtons({ a, small }: { a: AgentFull; small?: boolean }) {
  const act = useActs(a)
  if (a.status === "building") return null
  const running = a.last?.status === "running", size = small ? "sm" as const : "default" as const
  // Stop on a running run: it stops at its next step and ends as Stopped; a step already running finishes
  const stopping = running && !!a.last?.stopping
  const point = !!a.draft && new URLSearchParams(location.search).has("live")
  return <>
    {running
      ? <Button key="stop" size={size} variant="outline" disabled={stopping} onClick={() => act("stop", {}, "Stopping at its next step.")} title={stopping ? "Finishing the step it was on" : "Stop this run"}><Square className="fill-current" />{stopping ? "Stopping…" : "Stop"}</Button>
      : !a.draft && <Button key="run" size={size} variant={a.needs.length ? "outline" : "default"} onClick={() => act("run", {}, `${a.name} is running.`)}><Play />Run now</Button>}
    {a.draft
      // arriving from the build with ?live ("take the user on the app and ask them to make it
      // live … by highlighting the live button"): the button is pointed at until tapped
      ? <span className="relative flex items-center gap-2">
          {point && <span className="hidden text-xs font-medium text-info md:inline">Built and tested. Make it live when you are ready →</span>}
          <Button size={size} className={cn(point && "ring-4 ring-info/40 motion-safe:animate-pulse")} onClick={() => { act("pause", { paused: false }, "Live: it runs on its own now."); if (point) replace(location.pathname) }}><Play />Make it live</Button>
        </span>
      : a.status === "paused"
      ? <Button size={size} variant="outline" onClick={() => act("pause", { paused: false }, "Running on its schedule again.")}><Play />Resume</Button>
      : <Button size={size} variant="outline" onClick={() => act("pause", { paused: true }, "Paused")}><Pause />Pause</Button>}
  </>
}

/** The header's ⋯: what is not Run now or Pause. On a phone Pause sits here too. */
function MoreMenu({ a, ask, to, phone }: { a: AgentFull; ask: (t: string) => void; to: (k: string) => void; phone?: boolean }) {
  const [del, setDel] = useState(false), act = useActs(a)
  return <>
    <DropdownMenu>
      <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label={`More for ${a.name}`}><MoreHorizontal /></Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {phone && a.status === "live" && !a.draft && <DropdownMenuItem onSelect={() => act("pause", { paused: true }, "Paused")}><Pause />Pause</DropdownMenuItem>}
        {phone && a.status === "paused" && !a.draft && <DropdownMenuItem onSelect={() => act("pause", { paused: false }, "Running on its schedule again.")}><Play />Resume</DropdownMenuItem>}
        <DropdownMenuItem onSelect={() => ask("Change how you work: ")}><MessageSquare />Change it in its chat</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => to("setup")}>Its setup</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={() => setDel(true)}><Trash2 />Delete</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    <DeleteDialog a={a} open={del} setOpen={setDel} />
  </>
}

/** Three hints over an empty box in an AI agent's chat: a tap puts the words in the box; the person sends them. */
const HINTS = ["Run it now", "What did you find today?", "Change how it decides: "]
const Hints = ({ onPick }: { onPick: (t: string) => void }) => (
  <div className="flex flex-wrap gap-1.5 pb-2">{HINTS.map(h => <button key={h} type="button" onClick={() => onPick(h)} className="rounded-full border bg-background px-3 py-1 text-xs hover:bg-muted">{h.replace(/:\s*$/, "")}</button>)}</div>
)

/** The phone header's Run it now: one icon; Stop while a run it started goes. Pause and Resume sit under ⋯. */
function RunIcon({ a }: { a: AgentFull }) {
  const act = useActs(a)
  if (a.status === "building" || a.draft) return null
  const running = a.last?.status === "running"
  return running
    ? <Button variant="ghost" size="icon" className="size-11" aria-label="Stop this run" disabled={!!a.last?.stopping} onClick={() => act("stop", {}, "Stopping at its next step.")}><Square className="fill-current" /></Button>
    : <Button variant="ghost" size="icon" className="size-11" aria-label="Run it now" onClick={() => act("run", {}, `${a.name} is running.`)}><Play /></Button>
}

type Files = ReturnType<typeof useAttachments>
/** What goes with a message (stage 9): uploads by id, text files (read in the browser by Captain's `useAttachments`) as text. */
const filesFor = (items: Attached[]) => ({ files: items.flatMap(x => (x.id ? [x.id] : [])), texts: items.flatMap(x => (x.text !== undefined ? [{ name: x.name, text: x.text }] : [])) })

/** The big box, the same as Chief's: ask it anything, or tell it what to change, with files attached (stage 9: up to 5). */
function Composer({ name, value, onChange, onSend, busy, focus, onStop, files, onVoice, bigMic }: { name: string; value: string; onChange: (s: string) => void; onSend: () => void; busy?: boolean; focus?: number; onStop?: () => void; files?: Files
  /** D322: on a phone the mic is the big button in the box */ bigMic?: boolean
  /** D319: a voice note, recorded and reviewed with Captain's recorder (`useRecorder`); sent as its words */ onVoice?: (file: File, words: string) => void }) {
  const ref = useRef<HTMLTextAreaElement>(null), pick = useRef<HTMLInputElement>(null)
  const voice = useRecorder(onVoice ?? (() => {}), busy)
  useEffect(() => { if (focus) { ref.current?.focus(); const n = ref.current?.value.length ?? 0; ref.current?.setSelectionRange(n, n) } }, [focus])
  const full = (files?.items.length ?? 0) >= 5
  return (
    <form className="rounded-2xl border bg-background shadow-sm focus-within:border-foreground/30" onSubmit={e => { e.preventDefault(); onSend() }}
      onDragOver={e => { if (files && e.dataTransfer.types.includes("Files")) e.preventDefault() }} onDrop={e => { if (!files || !e.dataTransfer.files.length) return; e.preventDefault(); void files.add(e.dataTransfer.files) }}>
      {onVoice && voice.panel ? voice.panel : <>
      {!!files?.items.length && <div className="flex flex-wrap gap-1.5 px-3 pt-3">{files.items.map(x => <FileChip key={x.key} name={x.name} busy={x.status === "uploading"} onRemove={() => files.remove(x.key)} />)}</div>}
      <Textarea ref={ref} value={value} onChange={e => onChange(e.target.value)} rows={2} placeholder={`Ask ${name}, or tell it what to change`} aria-label={`Message ${name}`}
        onKeyDown={e => { if (e.key === "Escape" && busy && onStop) { e.preventDefault(); return onStop() } if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); onSend() } }}
        className="max-h-60 min-h-16 resize-none border-0 bg-transparent px-4 pt-3.5 pb-1 text-base shadow-none focus-visible:ring-0 dark:bg-transparent" />
      <div className="flex items-center justify-between px-2.5 pb-2.5">
        {files ? <>
          <input ref={pick} type="file" multiple hidden onChange={e => { void files.add(e.target.files); e.target.value = "" }} />
          <Button type="button" variant="ghost" size="icon-sm" className="rounded-full text-muted-foreground" disabled={busy || full} onClick={() => pick.current?.click()} aria-label="Attach a file" title={full ? "Up to 5 files a message" : "Attach a file"}><Paperclip /></Button>
        </> : <span />}
        <span className="ml-auto flex items-center gap-1.5">{onVoice && !busy && (bigMic ? cloneElement(voice.mic, { className: "size-12 rounded-full bg-foreground text-background hover:bg-foreground/90 hover:text-background [&_svg]:size-5" }) : voice.mic)}
        {busy && onStop ? <StopButton onStop={onStop} />
        : <Button key="send" type="submit" size="icon-sm" className="rounded-full" disabled={!(value.trim() || files?.items.length) || busy || (files && !files.ready)} aria-label="Send"><ArrowUp /></Button>}</span></div>
      </>}
    </form>
  )
}

type Msg = { id: number; role: "you" | "agent"; text: string; /** the files attached to it (stage 9) */ files?: string[]; version: { n: number; what: string; undone: boolean } | null; need?: string | null; handoff?: string | null
  /** D316: asking (Captain is answering here), answered, failed, old (a button that opens a Captain chat) */ handoffState?: string | null
  /** Captain's proposed change under its line: its words, the lines it adds and the apps before and after */ proposal?: { what: string; state: "open" | "applying" | "made" | "declined"; version: number | null; n: number; add: string | null; apps: string[] | null; appsBefore: string[] | null }; at: string }

/** A task the agent's chat cannot do itself: opens a new Captain chat with the task in its box, never sent for the
 *  person: an AI wrote it (and may have read email), so the person reads it and sends it themselves. */
function GiveToCaptain({ a, task }: { a: { id: string; name: string }; task: string }) {
  return <Button variant="outline" size="sm" className="self-start" onClick={() => go(`/chief/new?draft=${encodeURIComponent(`From ${a.name} (/agents/${a.id}): ${task}`.slice(0, 1500))}`)}><Send />Open a chat with {CHIEF}</Button>
}

/** Captain's proposed change in an agent's chat: its version and words, Make it so or Not now; once made, the
 *  version with Undo. Only the person's tap makes it. */
function ProposalCard({ a, m }: { a: AgentFull; m: Msg & { proposal: NonNullable<Msg["proposal"]> } }) {
  const p = m.proposal, [busy, setBusy] = useState(false)
  async function answer(choice: "make" | "decline") {
    setBusy(true)
    try { await api(`agents/${a.id}/proposals/${m.id}`, { body: { choice } }); await Promise.all([refresh(`agents/${a.id}/chat`), refresh(`agents/${a.id}`)]); if (choice === "make") toast.success(`Made: ${p.what}`) } catch (err) { toast.error((err as Error).message) }
    setBusy(false)
  }
  if (p.state === "made" && p.version) {
    const v = a.versions.find(x => x.n === p.version)
    return <VersionLine agent={a} v={v ?? { n: p.version, what: p.what, undone: false, by: "chief" }} />
  }
  // what the tap really does, shown whole (security review, 24 Nov): the apps before and after, the exact lines added
  return (
    <div className={cn("flex flex-col gap-2 rounded-lg border px-3 py-2.5 text-sm", p.state === "declined" && "opacity-60")}>
      <div className="flex items-center gap-2"><span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs">Version {p.n}</span><span className="min-w-0 flex-1 font-medium">{p.what}</span></div>
      {p.apps && p.appsBefore && <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">Apps: <AppList slugs={p.appsBefore} /> <span aria-hidden="true">→</span> <AppList slugs={p.apps} /></p>}
      {p.add && <div className="flex flex-col gap-1"><p className="text-xs text-muted-foreground">Adds to its instructions:</p><p className="rounded-md bg-muted/60 px-2.5 py-1.5 text-[13px] whitespace-pre-wrap">{p.add}</p></div>}
      {p.state === "declined" ? <span className="text-xs text-muted-foreground">You said no</span> : <div className="flex justify-end gap-2">
        <Button size="sm" variant="outline" disabled={busy || p.state === "applying"} onClick={() => answer("decline")}>Not now</Button>
        <Button size="sm" disabled={busy || p.state === "applying"} onClick={() => answer("make")}>{p.state === "applying" ? "Making it…" : "Make it so"}</Button>
      </div>}
    </div>
  )
}

/** Its chat: what you said, what it answered, and each change it made as a version with Undo. */
/** X7: an ask left for this AI agent's chat (Captain's transfer card) is taken once when its page opens and sent as the person's message.
 *  Reading removes it, so a reload or Back never sends it again; a stale one (over 2 minutes) is dropped by `takeChatStart`. */
function TakeStart({ id, send }: { id: string; send: (said: string) => Promise<void> }) {
  useEffect(() => {
    const v = takeChatStart({ kind: "thing", thing: "agent", id })
    if (v) void send(handOverText(v.text, v.from))
  }, [])
  return null
}

function Thread({ a, pending, stopped }: { a: AgentFull; pending: string | null; stopped?: boolean }) {
  const Live = kindScreens(a.kind)?.ChatLive, ChatRun = kindScreens(a.kind)?.ChatRun
  const VersionView = kindScreens(a.kind)?.VersionView
  // read again every 5 s while a fix card is in it, so Care's or Captain's report shows when the fix ends
  const [watching, setWatching] = useState(false)
  const q = useApi<{ messages: Msg[] }>(`agents/${a.id}/chat`, watching ? { every: 5000 } : undefined), msgs = q.data?.messages ?? []
  useEffect(() => { setWatching(msgs.some(m => m.need || m.handoffState === "asking")) }, [msgs]) // and while Captain answers here
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }) }, [msgs.length, pending])
  return (
    <div className="flex flex-col gap-4">
      {!msgs.length && !pending && !stopped && <p className="py-8 text-center text-sm text-muted-foreground">Ask {a.name} about its work, or tell it what to change: when it runs, what it looks at, how it reports. Every change is a version you can undo.</p>}
      {/* a kind's runs as cards among the messages, by when each ended (D319, `ChatRun`); a message first on a tie */}
      {(ChatRun ? [...msgs.map(m => ({ t: m.at, m })), ...a.runs.slice(0, 20).map(r => ({ t: r.endedAt ?? r.startedAt, r }))].sort((x, y) => +new Date(x.t) - +new Date(y.t) || ("m" in x ? -1 : 1)) : msgs.map(m => ({ t: m.at, m })))
        .map(x => { if (!("r" in x)) return x.m; const R = ChatRun!; return <R key={`run-${x.r.id}`} a={a} run={x.r} /> })
        .map(m => !("role" in m) ? m : m.role === "you"
        ? <div key={m.id} className="ml-auto flex max-w-[85%] flex-col items-end gap-1.5">{!!m.files?.length && <div className="flex flex-wrap justify-end gap-1.5">{m.files.map((f, i) => <FileChip key={i} name={f} />)}</div>}<YouText text={m.text} /></div>
        : <div key={m.id} className="flex flex-col gap-2">{/^Care:\s/.test(m.text)
          // Care's and the app's lines share one quiet style: small, muted, its face, no box
          ? <div className="flex items-start gap-2 px-1 text-xs text-muted-foreground"><Face m={{ id: "care-mend", name: "Care", kind: "ai" }} size={16} /><p className="min-w-0 flex-1 whitespace-pre-wrap"><span className="font-medium" style={{ color: CARE_RED }}>Care</span> · {m.text.replace(/^Care:\s*/, "")}</p></div>
          : /^Captain:\s/.test(m.text)
          // Captain answering inside this agent's chat, with its own face
          ? <div className="flex items-start gap-2.5"><Face m={LEAD} size={22} /><p className="min-w-0 flex-1 text-sm whitespace-pre-wrap"><span className="font-medium">{CHIEF}</span> · {m.text.replace(/^Captain:\s*/, "")}</p></div>
          : <div className="flex items-start gap-2.5"><AgentFace a={a} size={22} /><p className="min-w-0 flex-1 text-sm whitespace-pre-wrap">{m.text}</p></div>}
          {m.version && <VersionLine agent={a} v={m.version} />}{m.version && VersionView && <VersionView a={a} v={m.version} />}{m.need && <NeedHere id={m.need} />}
          {m.proposal && <ProposalCard a={a} m={m as Msg & { proposal: NonNullable<Msg["proposal"]> }} />}
          {m.handoffState === "asking" && <p className="flex items-center gap-2 text-xs text-muted-foreground"><Face m={LEAD} size={16} mood="reading" />Asking {CHIEF}…</p>}
          {m.handoff && m.handoffState === "old" && <GiveToCaptain a={a} task={m.handoff} />}</div>)}
      {pending && <>{!(msgs.at(-1)?.role === "you" && msgs.at(-1)?.text === pending) && <p className="ml-auto max-w-[85%] rounded-2xl bg-muted px-3.5 py-2 text-sm whitespace-pre-wrap">{pending}</p>}<div className="flex items-center gap-2.5 text-sm text-muted-foreground"><AgentFace a={a} size={22} mood="busy" />Thinking…</div></>}
      {stopped && !pending && <div className="flex items-center gap-2.5"><AgentFace a={a} size={22} /><StoppedLine /></div>}
      {Live && <Live a={a} />}
      <div ref={end} />
    </div>
  )
}

/** One run in full: its work item, the run in short, what it did in your apps. */
function RunDetail({ a, r }: { a: AgentFull; r: Run }) {
  const Own = kindScreens(a.kind)?.RunSteps
  return <>
    <DetailHeader icon={<AgentFace a={a} size={36} />} title={r.item?.title || r.recap || "Run"} subtitle={`${when(r.startedAt)}, ${runWhy(r).toLowerCase()}`} state={<><Dot tone={runTone(r)} />{runWord(r)}</>} />
    <DetailBody>
      {Own && <Own a={a} run={r} />}
      <DetailSection title="What it did" bare><WorkItem a={a} run={r} full bare /></DetailSection>
      <DetailSection title="The run">
        <DetailRow label="Started">{when(r.startedAt)}</DetailRow>
        {r.endedAt && <DetailRow label="Took">{Math.max(1, Math.round((+new Date(r.endedAt) - +new Date(r.startedAt)) / 1000))} seconds</DetailRow>}
        <DetailRow label="Why">{runWhy(r)}</DetailRow>
        {SHOW_CREDITS && r.credits != null && <DetailRow label="Cost">{creditWords(r.credits)} credits</DetailRow>}
        {r.recap && <DetailRow label="In short">{r.recap}</DetailRow>}
      </DetailSection>
      {!!r.waits.length && <DetailSection title="In your apps" bare><div className="rounded-xl border px-4 py-3"><DidList waits={r.waits} /></div></DetailSection>}
      <Button variant="outline" onClick={() => go("/activity")}>See it in Activity</Button>
      <div className="h-14 shrink-0 md:hidden" aria-hidden="true" />{/* room for the platform's badge on a phone (the team's check, 19 Nov) */}
    </DetailBody>
  </>
}

/** A run as one short row. */
function RunRow({ r, onOpen, selected, outcome }: { r: Run; onOpen: () => void; selected?: boolean; outcome?: boolean }) {
  // an AI agent's run: one line with its outcome pills, time and credits
  if (outcome) return (
    <button onClick={onOpen} className={cn("flex w-full flex-col gap-1.5 px-4 py-3 text-left hover:bg-muted/40", selected && "bg-muted/60")} aria-current={selected || undefined}>
      <span className="flex items-baseline gap-2 text-sm"><span className="font-medium">{when(r.startedAt)}</span><span className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">{r.endedAt ? `${Math.max(1, Math.round((+new Date(r.endedAt) - +new Date(r.startedAt)) / 1000))} s` : ""}{SHOW_CREDITS && r.credits != null && r.status !== "running" ? ` · ${creditWords(r.credits)} cr` : ""}</span></span>
      <OutcomePills r={r} small />
    </button>
  )
  return (
    <button onClick={onOpen} className={cn("flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/40", selected && "bg-muted/60")}>
      <Dot tone={runTone(r)} />
      <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{r.status === "running" ? "Working now" : r.status === "failed" ? `Did not work: ${r.recap ?? ""}` : r.item?.title || r.recap}</span><span className="block truncate text-xs text-muted-foreground">{when(r.startedAt)}{r.status !== "failed" && r.item?.summary ? ` · ${r.item.summary.slice(0, 120)}` : `, ${runWhy(r).toLowerCase()}`}</span></span>
      {SHOW_CREDITS && r.credits != null && r.status !== "running" && <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{creditWords(r.credits)} cr</span>}
      <span className={cn("shrink-0 text-xs", r.status === "waits" ? "text-warning" : r.status === "failed" ? "text-destructive" : "text-muted-foreground")}>{runWord(r)}</span>
    </button>
  )
}

const Block = ({ title, link, onLink, children }: { title: string; link?: string; onLink?: () => void; children: ReactNode }) => (
  <section className="flex min-w-0 flex-col gap-2.5">
    <div className="flex items-baseline gap-3"><h2 className="text-sm font-semibold">{title}</h2>{link && <button className="ml-auto text-sm text-muted-foreground hover:text-foreground hover:underline" onClick={onLink}>{link}</button>}</div>
    {children}
  </section>
)

/** One quiet line from Care about this agent (fixing it, a question waiting, or fixed in the last 7 days). Read through
 *  Care's own route; nothing when Care says nothing or is not in this copy. */
type CareNote = { note: string; state: "fixing" | "fixed" | "waits"; at: string; link: string }
function CareLine({ a }: { a: AgentFull }) {
  const q = useApi<CareNote | null>(`care/agents/${a.id}`, { every: 30_000 }), n = q.data
  if (q.isError || !n?.note) return null
  return (
    <p className="flex items-center gap-2 text-sm text-muted-foreground">
      <Dot tone={n.state === "fixing" ? "info" : n.state === "waits" ? "warning" : "success"} />
      <span className="min-w-0 flex-1">{n.note}</span>
      <button className="shrink-0 underline-offset-2 hover:text-foreground hover:underline" onClick={() => go(n.link?.startsWith("/") ? n.link : "/care")}>See in Care</button>
    </p>
  )
}

type MemItem = { id: string; text: string; title: string | null }
/** Overview: what is happening, at once. What waits on you, its latest work, its recent runs, how it works, what it
 *  learned. Each block opens its section; a block with nothing in it is not shown. */
function Overview({ a, phone, openRun, to, only }: Ctx & { to: (k: string) => void; /** only Being built and apps it cannot use (an AI agent's Home draws the rest) */ only?: boolean }) {
  const mem = useApi<{ facts: MemItem[]; lessons: MemItem[] }>(`memory/owners/${a.id}`, { enabled: !!OwnerMemory && !a.missing.includes("memory") })
  const kind = kindScreens(a.kind), latest = a.runs[0], learned = [...(mem.data?.lessons ?? []), ...(mem.data?.facts ?? [])].slice(0, 4)
  const noWork = !!kind?.hide?.includes("work")
  return (
    <div className="flex flex-col gap-8">
      {!only && <CareLine a={a} />}
      {a.status === "building" && <Block title="Being built"><div className="rounded-xl border p-4"><Steps steps={a.build} onConnected={() => resume(a.id)} gentle={kindScreens(a.kind)?.PlanView ? {} : undefined} />{a.build.some(s => s.state === "failed") && <Button size="sm" variant="outline" className="mt-3" onClick={() => resume(a.id)}>Try again</Button>}</div></Block>}
      {!only && !!a.needs.length && <Block title={a.needs.length === 1 ? "Waits on you" : `${a.needs.length} wait on you`}><div className="flex flex-col gap-3">{a.needs.map(id => <NeedHere key={id} id={id} compact={phone} />)}</div></Block>}
      {a.status !== "building" && a.apps.some(x => x.status !== "works") && <Block title="It cannot use all its apps"><div className="divide-y rounded-xl border">{a.apps.filter(x => x.status !== "works").map(x => <div key={x.slug} className="px-4 py-2.5"><AppAccess a={a} app={x} /></div>)}</div></Block>}
      {!only && kind?.Overview && <kind.Overview a={a} openRun={openRun} />}
      {!only && !kind?.overviewOnly && <>
      {latest && <Block title={latest.status === "running" ? "Now" : "Latest work"} link={a.runs.length > 1 && !noWork ? "All work" : undefined} onLink={() => to("work")}><WorkItem a={a} run={latest} hideNeeds /></Block>}
      {a.runs.length > 1 && <Block title="Recent runs" link={!noWork ? `All ${a.runs.length}` : undefined} onLink={() => to("work")}><div className="divide-y overflow-hidden rounded-xl border">{a.runs.slice(1, 6).map(r => <RunRow key={r.id} r={r} onOpen={() => openRun(r.id)} />)}</div></Block>}
      <div className={cn("grid gap-8", !!learned.length && "lg:grid-cols-2")}>
        <Block title="How it works" link="Setup" onLink={() => to("setup")}>
          <div className="flex flex-col gap-3 rounded-xl border px-4 py-3.5 text-sm">
            {a.instructions ? <p className="line-clamp-4 whitespace-pre-wrap">{a.instructions}</p> : <p>{a.job}</p>}
            <p className="text-muted-foreground">{a.when}{a.nextRunAt && a.status === "live" ? `. Next ${whenIn(a.nextRunAt)}` : a.status === "paused" ? ". Paused" : ""}</p>
            {a.kind === "agent" && !!a.apps.length && <p className="text-muted-foreground">On its own: {a.facts.alone.toLowerCase()}. Asks you first: {a.facts.asks.toLowerCase()}.</p>}
            {!!a.apps.length && <AppList slugs={a.apps.map(x => x.slug)} />}
          </div>
        </Block>
        {!!learned.length && <Block title="What it learned" link="Memory" onLink={() => to("memory")}>
          <ul className="divide-y rounded-xl border text-sm">{learned.map(x => <li key={x.id} className="px-4 py-2.5">{x.title || x.text}</li>)}</ul>
        </Block>}
      </div>
      {!a.runs.length && a.status !== "building" && <Dormant>No work yet</Dormant>}
      </>}
    </div>
  )
}

function Work({ a, openRun, selected }: Ctx & { selected: number | null }) {
  const wide = useWide(), split = a.kind === "agent" && wide, sel = selected != null ? a.runs.find(r => r.id === selected) : undefined
  const [filter, setFilter] = useState<string>("all")
  const extra = kindScreens(a.kind)?.runFilters ?? []
  const matchOf = (k: string) => (r: Run) => k === "all" || r.status === k || !!extra.find(f => f.key === k)?.match(r)
  const runs = a.runs.filter(matchOf(filter))
  const chips = [["all", "All"], ["waits", "Waits on you"], ["failed", a.kind === "agent" ? "Didn't work" : "Did not work"], ...extra.map(f => [f.key, f.label] as const)].map(([k, label]) => [k, label, a.runs.filter(matchOf(k)).length] as const)
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-2">{chips.map(([k, label, n]) => <Button key={k} size="sm" variant={filter === k ? "secondary" : "outline"} onClick={() => setFilter(k)}>{label}<span className="text-muted-foreground">{n}</span></Button>)}</div>
      {!runs.length ? <Dormant>{filter === "all" ? "No runs yet" : "None"}</Dormant>
        : !split ? <div className="divide-y overflow-hidden rounded-xl border">{runs.map(r => <RunRow key={r.id} r={r} selected={selected === r.id} outcome={a.kind === "agent"} onOpen={() => openRun(r.id)} />)}</div>
        // desktop: the runs on the left, the one opened beside them
        : <div className="grid grid-cols-[20rem_minmax(0,1fr)] items-start gap-5">
            <div className="divide-y overflow-hidden rounded-xl border">{runs.map(r => <RunRow key={r.id} r={r} selected={(sel ?? runs[0])?.id === r.id} outcome onOpen={() => openRun(r.id)} />)}</div>
            <div className="min-w-0">{(sel ?? runs[0]) && <RunOutcome a={a} r={sel ?? runs[0]} />}</div>
          </div>}
    </div>
  )
}

function Delete({ a }: { a: AgentFull }) {
  const [open, setOpen] = useState(false)
  return <>
    <DangerButton onClick={() => setOpen(true)}><Trash2 />Delete {a.name}</DangerButton>
    <DeleteDialog a={a} open={open} setOpen={setOpen} />
  </>
}
function DeleteDialog({ a, open, setOpen }: { a: AgentFull; open: boolean; setOpen: (o: boolean) => void }) {
  const act = useActs(a)
  return <>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent>
        <DialogHeader><DialogTitle>Delete {a.name}?</DialogTitle><DialogDescription>It stops for good and forgets what it learned. Activity keeps what it did.</DialogDescription></DialogHeader>
        <DialogFooter><DialogClose asChild><Button variant="outline">Keep it</Button></DialogClose><Button variant="destructive" onClick={async () => { await act("delete", {}, `${a.name} is deleted.`); go("/agents") }}>Delete</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </>
}

/** Which model it runs on (new agents on GPT 6 Luna, the person can change it). A change is a version with Undo. */
function ModelPick({ a }: { a: AgentFull }) {
  const [busy, setBusy] = useState(false), cur = a.model!
  async function pick(id: string) {
    if (id === cur.id) return
    setBusy(true)
    try { await api(`agents/${a.id}/model`, { body: { model: id } }); await refresh(`agents/${a.id}`) } catch (err) { toast.error((err as Error).message) }
    setBusy(false)
  }
  return (
    <div className="flex flex-col gap-1">
      <Select value={cur.id} onValueChange={pick} disabled={busy}>
        <SelectTrigger size="sm" className="w-full max-w-64" aria-label="Model"><SelectValue /></SelectTrigger>
        <SelectContent>{a.models.map(m => <SelectItem key={m.id} value={m.id}>{m.label}</SelectItem>)}</SelectContent>
      </Select>
      <span className="text-xs text-muted-foreground">{cur.note}</span>
    </div>
  )
}

function Setup({ a, ask }: Ctx) {
  return (
    <div className="grid gap-8 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
      <div className="flex flex-col gap-4">
        <DetailSection title="How it works" bare>
          <div className="rounded-xl border px-5 py-4 text-[15px] leading-relaxed whitespace-pre-wrap">{a.instructions || <span className="text-muted-foreground">{a.missing.includes("memory") ? "Its instructions live in Memory, which is not in this copy yet." : a.job || "No instructions yet."}</span>}</div>
        </DetailSection>
        {!!a.facts.steps?.length && <DetailSection title="Its steps" bare><ol className="flex list-decimal flex-col gap-1.5 rounded-xl border py-3 pr-4 pl-9 text-sm">{a.facts.steps.map((x, i) => <li key={i}>{x}</li>)}</ol></DetailSection>}
        <div><Button variant="outline" onClick={() => ask("Change how you work: ")}><MessageSquare />Change with {a.name}</Button></div>
      </div>
      <div className="flex flex-col gap-6">
        {(() => { const P = kindScreens(a.kind)?.SetupPart; return P ? <P a={a} /> : null })()}
        <DetailSection title="The facts">
          <DetailRow label="Runs">{a.when}{a.nextRunAt && a.status === "live" ? <span className="block text-xs text-muted-foreground">next {whenIn(a.nextRunAt)}</span> : a.status === "paused" ? <span className="block text-xs text-muted-foreground">paused</span> : null}</DetailRow>
          <DetailRow label="Its apps">{a.apps.length ? a.apps.map(x => <AppAccess key={x.slug} a={a} app={x} />) : "None"}</DetailRow>
          <DetailRow label="Does alone">{a.facts.alone}</DetailRow>
          <DetailRow label="Asks you first">{a.facts.asks}</DetailRow>
          {a.model && <DetailRow label="Model"><ModelPick a={a} /></DetailRow>}
        </DetailSection>
        {!!a.versions.length && <DetailSection title="Versions" note="Undo works on the latest.">
          {a.versions.map(v => <div key={v.n} className="px-4 py-2.5"><VersionLine agent={a} v={v} plain /></div>)}
        </DetailSection>}
        <Delete a={a} />
      </div>
    </div>
  )
}

/** One of its apps: works, or connected for other agents only (one tap gives it access), or not connected. */
function AppAccess({ a, app }: { a: AgentFull; app: AgentFull["apps"][number] }) {
  if (app.status === "works") return <span className="flex items-center justify-end gap-1.5"><Dot tone="success" />{app.name}</span>
  return (
    <span className="flex flex-col items-end gap-1.5 py-0.5">
      <span className="flex items-center gap-1.5"><Dot tone={app.status === "limited" ? "warning" : "destructive"} />{app.name}</span>
      <span className="text-xs text-muted-foreground">{app.status === "limited" ? "Connected for other agents only" : app.status === "not connected" ? "Not connected" : "Needs reconnecting in Connections"}</span>
      {app.status === "limited" && <GrantButton slug={app.slug} label={app.name} agent={{ agent: a.id, name: a.name }} />}
    </span>
  )
}

const Memory = ({ a }: Ctx) => OwnerMemory ? <OwnerMemory owner={a.id} embedded /> : <p className="text-sm text-muted-foreground">Its memory shows here once Memory is in this copy of the app.</p>

function sectionsOf(a: AgentFull, selected: number | null, to: (k: string) => void, pending: string | null, stopped = false): Section[] {
  const k = kindScreens(a.kind), hide = new Set<string>(k?.hide ?? []), rename = k?.rename ?? {}
  // agents UI: Home, Runs, Chat, Setup. An AI agent's Memory lives in Setup as What it knows; other kinds keep theirs.
  const ai = a.kind === "agent"
  if (ai) hide.add("memory")
  const all: Section[] = [
    { key: "", label: "Home", warn: !!a.needs.length, count: a.needs.length || undefined, render: c => ai ? <><CareLine a={c.a} />{a.status === "building" || a.apps.some(x => x.status !== "works") ? <Overview {...c} to={to} only /> : null}<AgentHome a={c.a} openRun={id => { to("work"); c.openRun(id) }} to={to} ask={c.ask} phone={c.phone} /></> : <Overview {...c} to={to} /> },
    { key: "work", label: rename.work ?? "Runs", count: a.runs.length || undefined, render: c => <Work {...c} selected={selected} /> },
    { key: "chat", label: "Chat", render: c => <div className="mx-auto max-w-3xl"><Thread a={c.a} pending={pending} stopped={stopped} /></div> },
    { key: "setup", label: rename.setup ?? "Setup", render: c => ai ? <AgentSetup a={c.a} ask={c.ask} Delete={Delete} /> : <Setup {...c} /> },
    { key: "memory", label: rename.memory ?? "Memory", render: c => <Memory {...c} /> },
  ]
  const base = all.filter(s => !hide.has(s.key))
  for (const s of k?.sections ?? []) {
    const at = s.after ? base.findIndex(x => x.key === s.after) + 1 : base.length
    base.splice(at || base.length, 0, { key: s.key, label: s.label, count: s.count?.(a), render: c => <s.Component a={c.a} /> })
  }
  return base
}

/** One agent. `section` comes from the path: /agents/:id is Overview, /agents/:id/<section> the rest, /chat its chat. */
function AgentPage({ params }: { params: Record<string, string> }) {
  const phone = useIsMobile(), wide = useWide()
  const tz = useApi<{ tz: string }>("settings/workspace").data?.tz // "Made <date>" in the workspace's zone
  const q = useApi<AgentFull>(`agents/${params.id}`, { every: 4000 }), a = q.data
  const known = useAgents().data?.agents.find(x => x.id === params.id) // its face and name from the list while the page loads
  // what it cost this month (D212: "I'm not able to see what credits everything burns"): Settings' ledger
  const usage = useApi<{ days: { credits: number }[] }>(`settings/usage/${params.id}`, { every: 60_000 })
  const month = !SHOW_CREDITS || usage.isError || !usage.data ? null : usage.data.days.reduce((n, d) => n + d.credits, 0)
  let section = (params.section === "memory" && a?.kind === "agent" ? "setup" : params.section) ?? ""
  const [side, setSide] = useState<{ t: "run"; id: number } | null>(null)
  const [draft, setDraft] = useState(() => new URLSearchParams(location.search).get("draft") ?? ""), [pending, setPending] = useState<string | null>(null), [focus, setFocus] = useState(0)
  const attach = useAttachments() // stage 9: files for its chat (AI agents)
  const runs = useStoppable()
  useEffect(() => { if (location.search.includes("draft=")) replace(location.pathname) }, [])
  if (q.isError) return <Page title="Not found"><p className="text-sm text-muted-foreground">This agent is gone. <button className="underline" onClick={() => go("/agents")}>See all agents</button></p></Page>
  // a fresh load reads its runs, instructions and apps (a few seconds): its name and face at once, then the page (the team's check, 19 Nov: a blank page looked broken)
  if (!a) return (
    <div className="flex flex-col gap-6 p-6" aria-busy="true">
      <div className="flex items-center gap-3">{known ? <AgentFace a={known} size={40} /> : <Skeleton className="size-10 rounded-full" />}<div className="flex flex-col gap-1">{known ? <span className="text-lg font-semibold">{known.name}</span> : <Skeleton className="h-5 w-48" />}<span className="text-sm text-muted-foreground">Opening its page…</span></div></div>
      <Skeleton className="h-14 rounded-xl" /><div className="grid gap-4 md:grid-cols-2"><Skeleton className="h-64 rounded-xl" /><Skeleton className="h-64 rounded-xl" /></div>
    </div>
  )
  const Own = kindScreens(a.kind)?.Page, HeaderAction = kindScreens(a.kind)?.HeaderAction
  if (Own) return <Own a={a} section={section} />

  const to = (k: string) => { replace(`/agents/${a.id}${k ? `/${k}` : ""}`); setSide(null) }
  const openRun = (id: number) => setSide({ t: "run", id })
  const ask = (text: string) => { setDraft(text); setFocus(n => n + 1); to("chat") }
  async function send(said?: string) {
    const items = attach.items, text = (said ?? draft).trim() || (items.length ? "Here are the files." : "")
    if (!text || pending || !a || !attach.ready) return
    setPending(text); if (said === undefined) setDraft(""); attach.clear()
    if (section !== "chat") to("chat")
    // stopped: the server removes the message once the run ends, so the thread is read again then; the files go back in the box
    try { if (await runs.send(`agents/${a.id}/chat`, { message: text, ...filesFor(items) }) === null) { attach.restore(items); return void refresh(`agents/${a.id}/chat`) } } catch (err) { toast.error((err as Error).message); setDraft(text); attach.restore(items) }
    await Promise.all([refresh(`agents/${a.id}/chat`), refresh(`agents/${a.id}`)])
    setPending(null)
  }
  // Stop: the message leaves the chat and goes back in the box; a quiet "Stopped."
  function stop() {
    if (!a || !pending || !runs.stop()) return
    setDraft(pending); setPending(null); setFocus(n => n + 1)
  }
  // a kind's phone hint: the section it opens on, and only its tabs, in its order
  const ph = phone && a.kind !== "agent" ? kindScreens(a.kind)?.phone : undefined
  // its home tab sits at the page's root; ours ("", Overview) then has its own path, /home, so it can still be reached
  // (automations' phone check, 24 Nov: tapping Home stayed on Chat)
  if (ph?.home && !params.section) section = ph.home
  else if (ph?.home && params.section === "home") section = ""
  const sections = sectionsOf(a, side?.id ?? null, to, pending, runs.stopped)
  const cur = sections.find(s => s.key === section) ?? sections[0]
  const ctx: Ctx = { a, phone, openRun, ask }
  const run = side ? a.runs.find(r => r.id === side.id) : undefined
  const s = statusLine(a), kindWord = a.word ? a.word[0].toUpperCase() + a.word.slice(1) : ""
  const made = a.madeAt && dateWords(a.madeAt) ? <span className="text-muted-foreground">· Made <time dateTime={a.madeAt} title={fullWhen(a.madeAt, tz)}>{dateWords(a.madeAt, tz)}</time></span> : null
  // D319: voice is a main way in. The words the browser heard (fixed by the person in review) are sent as the message;
  // with none, the recording is uploaded and Captain's transcribe route writes it out (a local run gets no words: http)
  async function voice(file: File, words: string) {
    try {
      if (!words) {
        const u = await toast.promise(uploadFile(file), { loading: "Writing out your voice note…" }).unwrap()
        words = (await api<{ text: string }>("chief/transcribe", { body: { file: u.id } }).catch(() => ({ text: "" }))).text
      }
      if (!words.trim()) return void toast.error("No words came through. Try again, or type it.")
      await send(words)
    } catch (e) { toast.error((e as Error).message) }
  }
  const composer = <Composer name={a.name} value={draft} onChange={setDraft} onSend={() => send()} busy={!!pending} focus={focus} onStop={stop} files={a.kind === "agent" ? attach : undefined} onVoice={voice} />
  const composerBig = <Composer name={a.name} value={draft} onChange={setDraft} onSend={() => send()} busy={!!pending} focus={focus} onStop={stop} files={a.kind === "agent" ? attach : undefined} onVoice={voice} bigMic />
  const ai = a.kind === "agent"
  const takes = ai || a.kind === "browser" // X7: these two kinds' pages take Captain's hand-over here; automations and apps take their own
  const runPanel = <DetailPanel open={!!run} onClose={() => setSide(null)} label="Run" className="static top-0 max-h-none rounded-none border-0">{run && (ai ? <div className="p-4"><RunOutcome a={a} r={run} /></div> : <RunDetail a={a} r={run} />)}</DetailPanel>

  // where the box sits: an AI agent's Home and Chat; other kinds as before
  const withBox = ai ? ["", "chat"].includes(cur.key) : ["", "chat", "setup"].includes(cur.key)
  const hints = ai && (cur.key === "chat" || (phone && !["work", "setup", "knows", "memory"].includes(section))) && !draft && !pending ? <Hints onPick={t => { setDraft(t); setFocus(n => n + 1) }} /> : null
  const more = <MoreMenu a={a} ask={ask} to={to} phone={phone} />
  // the tabs (D312: Home, Runs, Chat, Setup), underlined as on the canvas
  const tabs = (
    <nav className={cn("flex gap-5 overflow-x-auto [scrollbar-width:none]", phone ? "px-4" : "")} aria-label={`${a.name}'s sections`}>
      {(ph?.tabs ? ph.tabs.flatMap(k => sections.filter(x => x.key === k)) : sections).map(t => (
        <button key={t.key} onClick={() => to(t.key === ph?.home ? "" : t.key === "" && ph?.home ? "home" : t.key)} aria-current={t.key === cur.key ? "page" : undefined}
          className={cn("-mb-px shrink-0 border-b-2 py-2 text-sm", t.key === cur.key ? "border-foreground font-semibold text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}>
          {t.label}{!!t.count && <span className={cn("ml-1 text-xs", t.warn ? "font-semibold text-warning" : "text-muted-foreground")}>{t.count}</span>}
        </button>
      ))}
    </nav>
  )
  const inlineRun = ai && wide && cur.key === "work"

  // D322: on a phone an AI agent opens on its chat; Runs, Setup and What it knows are one tap away, each its own screen
  if (phone && ai) {
    const sub = section === "work" ? "Runs" : section === "setup" ? "Setup" : section === "knows" || section === "memory" ? "What it knows" : null
    if (sub) return (
      <div className="flex h-dvh flex-col">
        <div className="flex items-center gap-1 border-b px-3 pt-2 pb-2">
          <Button variant="ghost" size="icon" className="size-11" aria-label={`Back to ${a.name}'s chat`} onClick={() => to("")}><ChevronLeft /></Button>
          <div className="min-w-0 flex-1"><h1 className="truncate text-lg font-semibold">{sub}</h1><p className="truncate text-xs text-muted-foreground">{a.name}</p></div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto"><div className="flex flex-col gap-4 px-4 py-4 pb-10">
          {sub === "Runs" ? <Work {...ctx} selected={side?.id ?? null} /> : sub === "Setup" ? <AgentSetup a={a} ask={ask} Delete={Delete} short /> : <AgentKnows a={a} all />}
        </div></div>
        {runPanel}
      </div>
    )
    const latest = a.runs[0]
    return (
      <div className="flex h-dvh flex-col">
        <TakeStart id={a.id} send={send} />
        <div className="flex items-center gap-1 px-3 pt-2 pb-1">
          <BackButton fallback="/agents" />
          <AgentFace a={a} size={32} mood={moodOf(a)} />
          <div className="ml-2 min-w-0 flex-1"><h1 className="truncate text-lg font-semibold">{a.name}</h1><p className={cn("flex items-center gap-1.5 truncate text-xs", toneText(s.tone))}><Dot tone={s.tone} />{s.text}{made}</p></div>
          {HeaderAction && <HeaderAction a={a} />}
          <RunIcon a={a} />
          {more}
        </div>
        <nav className="flex gap-1.5 overflow-x-auto border-b px-3 pb-2 [scrollbar-width:none]" aria-label={`${a.name}'s other screens`}>
          {([["work", `Runs`, a.runs.length || undefined], ["setup", "Setup"], ["knows", "What it knows"]] as [string, string, number?][]).map(([k, l, n]) =>
            <Button key={k} variant="outline" className="h-11 shrink-0 rounded-full px-4" onClick={() => to(k)}>{l}{n ? <span className="text-xs text-muted-foreground">{n}</span> : null}</Button>)}
        </nav>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="flex flex-col gap-4 px-4 py-3">
            <CareLine a={a} />
            {(a.status === "building" || a.apps.some(x => x.status !== "works")) && <Overview {...ctx} to={to} only />}
            <WaitStrip ids={a.needs} />
            {latest && latest.status !== "running" && <LatestRun r={latest} onOpen={() => openRun(latest.id)} />}
            <Thread a={a} pending={pending} stopped={runs.stopped} />
          </div>
        </div>
        <div className="border-t bg-background px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]">{hints}{composerBig}</div>
        {runPanel}
      </div>
    )
  }

  if (phone) {
    return (
      <div className="flex h-dvh flex-col">
        {takes && <TakeStart id={a.id} send={send} />}
        <div className="flex items-center gap-1 px-3 pt-2 pb-1">
          <BackButton fallback="/agents" />
          <AgentFace a={a} size={32} mood={moodOf(a)} />
          <div className="ml-2 min-w-0 flex-1"><h1 className="truncate text-lg font-semibold">{a.name}</h1><p className={cn("flex gap-1.5 text-xs", ph?.status ? "items-baseline" : "items-center truncate", toneText(s.tone))}><Dot tone={s.tone} />{/* a kind's own status line wraps: its count is the point (automations, 24 Nov) */}<span className={ph?.status ? "min-w-0 break-words" : "truncate"}>{ph?.status?.(a) ?? s.text}</span>{month != null && !ph?.status && <span className="text-muted-foreground">· {creditWords(month)} cr this month</span>}{made}</p></div>
          {HeaderAction && <HeaderAction a={a} />}
          {more}
        </div>
        <div className="border-b">{tabs}</div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="flex flex-col gap-4 px-4 py-4">
            {cur.render(ctx)}
            {cur.key === "" && a.status !== "building" && <div className="flex gap-2 [&>button]:flex-1"><RunButtons a={a} small /></div>}
          </div>
        </div>
        {withBox && <div className="border-t bg-background px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]">{hints}{composer}</div>}
        {runPanel}
      </div>
    )
  }

  return (
    <div className="flex h-dvh min-h-0 flex-col">
      {takes && <TakeStart id={a.id} send={send} />}
      <header className="flex flex-col gap-2 border-b px-6 pt-4">
        <div className="flex flex-wrap items-center gap-3">
          <BackButton fallback="/agents" />
          <AgentFace a={a} size={40} mood={moodOf(a)} />
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-xl font-semibold">{a.name}</h1>
            <p className="flex items-center gap-1.5 truncate text-sm text-muted-foreground"><Dot tone={s.tone} /><span className={toneText(s.tone)}>{s.text}</span>{kindWord && <span>· {kindWord}</span>}{s.tone !== "success" && <span>· {a.when}</span>}{month != null && <span>· {creditWords(month)} credits this month</span>}{made}</p>
          </div>
          <div className="flex items-center gap-2">
            {HeaderAction && <HeaderAction a={a} />}
            <RunButtons a={a} />
            {more}
          </div>
        </div>
        {tabs}
      </header>
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col bg-muted/20">
          <div className="min-h-0 flex-1 overflow-y-auto">
            <div className={cn("mx-auto w-full px-6 pt-6", cur.key === "memory" ? "max-w-none pb-6" : inlineRun ? "max-w-6xl pb-10" : ai ? "max-w-5xl pb-16" : "max-w-4xl pb-16")}>{cur.render(ctx)}</div>
          </div>
          {withBox && <div className="relative mx-auto w-full max-w-4xl px-6 pt-2 pb-6">{hints}{composer}</div>}
        </div>
        {run && !inlineRun && (wide ? <aside className="w-[420px] shrink-0 overflow-y-auto border-l bg-background">{runPanel}</aside> : runPanel)}
      </div>
    </div>
  )
}

export default {
  screens: [
    { path: "/agents", Component: AgentsPage },
    { path: "/tools/:tool", Component: ToolPage },
    { path: "/agents/:id", Component: AgentPage, full: true },
    { path: "/agents/:id/:section", Component: AgentPage, full: true },
  ],
  // Agents is core: in the main group (on a phone it falls under More); its Back shows on a phone, where it is not a tab
  nav: [{ label: "Agents", path: "/agents", icon: <Bot />, group: "main", order: 6, exact: true, desk: false }],
  Sidebar: SideList,
  Home: { order: 3, slot: "main", Component: HomeBlock },
} satisfies ClientFeature
