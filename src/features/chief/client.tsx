// Chief's chat: threads from viaSocket, answers live over the socket with progress, widgets inside answers.
// /chief opens the latest chat; /chief/new is a fresh one; /chief/<thread id> is one thread, so a reload lands back on it.
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react"
import { ArrowDown, Check, Mic, PanelRight, Pause, Play, Copy, ExternalLink, Globe, History, Paperclip, Plus, RotateCcw, Square, SquarePen, Trash2, X } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet"
import { Switch } from "@/components/ui/switch"
import { Face, LEAD } from "@/face"
import { BackButton } from "@/components/back"
import { api, refresh, useApi } from "@/lib/api"
import { Checklist } from "./checklist"
import { DraftScope } from "@/widgets/draft"
import { track } from "@/features/analytics/posthog"
import { CHIEF } from "@/lib/product"
import { go, replace } from "@/lib/router"
import { cn } from "@/lib/utils"
import { useIsMobile } from "@/hooks/use-mobile"
import { Rich } from "@/widgets/Rich"
import { earlyCard } from "./early-card"
/** Captain's ledger block (step 3) is for our server, never the person: the same cut as server/ledger.ts's stripLedger. */
const noLedger = (t: string) => t.replace(/```ledger[^\n]*\n[\s\S]*?```/g, "").replace(/```ledger[^\n]*\n\s*\{[^`]*$/, "").replace(/\n{3,}/g, "\n\n").trim()
import { AppLogo } from "@/widgets/app-logo"
import { BuildWatch, Canvas, Widget, buildOf, canvasOf, hasCanvas } from "@/widgets/Widget"
import type { WidgetAct, WidgetSpec } from "@/widgets/types"
import type { ClientFeature } from "@/features/types"
import { listen, type ChiefEvent } from "./socket"
import { Composer, FileChip, messageFor, uploadVoice, useAttachments, type Attached } from "./composer"
import { buildingIn, onBuilt, takeChiefStart } from "./start"
import { splitFrom, withFrom } from "./chat-start"
import { drawsCard, latestCards } from "./card-once"
import { CARRY_ON, queuedGoes, stepQueue } from "./step-queue"
import { NEXT, addStep, shownSteps } from "./work-steps"
import { savedHasBuilt } from "./built-dup"
import { ThreadLine } from "./home"
import { dayLabel, sameDay, timeOf } from "./when"
import { Split } from "./split"
import { doneSideOf, reopenAt, settling, sideKey, sideOf } from "./side"
import { prefetchChat } from "./prefetch"
import { parse } from "@/widgets/parse"
import { Beside } from "@/widgets/beside"

type Thread = { id: string; title: string | null; at: string }
type Page = { url: string; title: string }
type Msg = { role: string; content: string; messageId?: string; failed?: boolean; stopped?: boolean; pages?: Page[]; link?: string | null; kind?: string | null
  /** step 5: a "<name> is built." line shown here only; once the step it started is in saved history, it sits just before it */
  built?: "waiting" | string
  /** X2: the built thing's full page, for the Done card's Open full page */
  open?: string
  /** when it was said (ISO): saved history has it; a message made on this screen gets the time it arrived */
  at?: string }
// Text files travel inside the message as fenced "file" blocks, uploaded ones as an "[Attached file: name]" line, a voice
// note as "[Voice note]"; the bubble shows each as a chip.
// shortcut: a file that itself holds ``` cuts its block short; fine for CSV and text.
const FILE_RE = /\n*```file ([^\n]*)\n[\s\S]*?\n```/g
const LABEL_RE = /^\[(?:Attached file: (.+)|Voice note(?:: (f-[0-9a-f-]+))?)\]$/gm

// The Connections slice lends the popup through connect.ts; until it lands, Connect says so.
type ConnectMod = {
  connectApp?: (app: { serviceId: string }) => Promise<{ connected: boolean; name?: string; error?: string }>
  prepareConnect?: (app: { serviceId: string }) => Promise<unknown>
}
const connectMod = Object.values(import.meta.glob<ConnectMod>("../connections/connect.ts", { eager: true }))[0]
/** Chief names apps ("Gmail"); the popup wants the catalog id. Found through Connections' search, once per name. */
const found = new Map<string, Promise<string | undefined>>()
const findApp = (name: string) => {
  const k = name.trim().toLowerCase()
  if (!found.has(k)) found.set(k, api<{ serviceId: string; name: string }[]>(`connections/search?q=${encodeURIComponent(name)}`)
    .then(l => (l.find(a => a.name.toLowerCase() === k) ?? l[0])?.serviceId).catch(() => { found.delete(k); return undefined }))
  return found.get(k)!
}

const newId = () => `chief-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
// plain words, never a tool name (automations UI, 23 Nov: "Find apps", "Draft agent" read as code)
const STEP: Record<string, string> = { Gtwy_Web_Search: "Searching the web", Gtwy_Browser: "Reading a page", list_connections: "Checking your apps", find_apps: "Checking your apps", draft_agent: "Planning it", change_agent: "Working out the change", custom_tool: "Setting up the tool", app_actions: "Looking at what your app can do", find_action: "Looking at what your app can do", use_tool: "Working on it", agent_control: "Working on your agent", action_inputs: "Reading what it needs", run_action: "Doing it in your app", ask_later: "Setting a reminder", look_up: "Checking what I know", remember: "Noting it", forget: "Forgetting it", keep_document: "Keeping the document", ask_person: "Asking you", settings: "Checking your settings", care_status: "Checking on your agents", look_at: "Looking into it", fix_it: "Fixing it", build_app: "Planning the app", change_app: "Changing the app" }
const stepName = (n: string) => STEP[n] ?? n.replace(/^Gtwy_/, "").replace(/_/g, " ").replace(/^\w/, c => c.toUpperCase())
/** The shine across a loading card, the same as Automations' (`SHINE` in automations/track.tsx). */
const SHINE = "bg-[linear-gradient(90deg,var(--color-muted)_0%,color-mix(in_oklab,var(--color-muted),white_70%)_50%,var(--color-muted)_100%)] bg-[length:200%_100%] motion-safe:animate-[fa-shine_1.6s_ease-in-out_infinite]"
/** A form's answers as the message Captain gets: one "Label: value" line per filled field. */
const submitText = (payload: unknown) => Object.entries(payload as Record<string, string>).filter(([, v]) => v?.trim()).map(([k, v]) => `${k.replace(/[?:.]+$/, "")}: ${v.trim()}`).join("\n") || "(left the form empty)"
const ACTIVE = new Set(["choices", "confirm", "plan", "form"])
/** A line the app sends into the thread for Captain (a viaSocket thread only takes the person's messages), shown as an
 *  event, never as the person's bubble. Captain's prompt says these come from the app (C1, 20 Nov). */
export const APP_NOTE = "[app note]"
export { CARRY_ON }
export const isNote = (text: string) => text.trimStart().startsWith(APP_NOTE) || text.trimStart().startsWith(CARRY_ON)
// the rule for a connect's app note (connect-note.ts, tested)
export { asksStill, connectIsQuiet } from "./connect-note"
import { connectIsQuiet } from "./connect-note"
const SILENCE = 180_000

// The working line outlives the screen ("when the captain is working and i switch screens - the working is gone").
// What was asked and when is kept per chat in sessionStorage; coming back (or a reload) shows Captain still working until the
// saved history holds an answer newer than `after` (the last answer the chat had when the message went out), or SILENCE passes.
// `run` (with what was said, so Stop can put it back) is this send's id for /stop; it is kept too, so Stop works after a reload.
type Pending = { since: number; steps: string[]; after: string | null; live?: string; run?: Run }
type Run = { id: string; text: string; said: string; messageId?: string }
const newRun = () => `run-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`
const pendingKey = (id: string) => `chief-working:${id}`
function readPending(id: string): Pending | null {
  try {
    const p = JSON.parse(sessionStorage.getItem(pendingKey(id)) ?? "null") as Pending | null
    if (p && Date.now() - p.since < SILENCE) return p
    sessionStorage.removeItem(pendingKey(id))
  } catch { /* storage blocked: the working line just does not outlive the screen */ }
  return null
}
function writePending(id: string, p: Pending | null) {
  try { if (p) sessionStorage.setItem(pendingKey(id), JSON.stringify(p)); else sessionStorage.removeItem(pendingKey(id)) } catch { /* see readPending */ }
}

const NONE: ReadonlySet<string> = new Set()

function Chief({ params }: { params: Record<string, string> }) {
  const [id, setId] = useState(() => params.id ?? newId())
  const [live, setLive] = useState<Msg[]>([])
  // X2: the build finished in this chat, kept on the right; the panels closed in this chat. Per screen, per chat.
  const [kept, setKept] = useState<{ chat: string; spec: WidgetSpec } | null>(null)
  const [closed, setClosed] = useState<{ chat: string; keys: ReadonlySet<string> }>({ chat: "", keys: NONE })
  const sideRef = useRef<WidgetSpec | null>(null)
  const tz = useApi<{ tz: string }>("settings/workspace").data?.tz // times and days show in the workspace's zone; the browser's until it loads
  const [work, setWork] = useState<{ steps: string[]; since: number; live?: string; run?: Run; card?: string } | null>(() => (params.id ? readPending(params.id) : null))
  // Stop (17 Nov): answers of stopped runs never show, even when they land later; between a stop and the next send nothing does
  const ignored = useRef(new Set<string>()), muted = useRef(false)
  const attachedOf = useRef(new Map<string, Attached[]>()) // the files each run went with, to put back in the box on Stop
  const after = useRef<string | null>(params.id ? readPending(params.id)?.after ?? null : null) // the last saved answer when the message went out
  const pages = useRef<Page[]>([]) // the pages Chief opened for this answer, kept under it once it lands
  const files = useAttachments()
  const [web, setWeb] = useState(true)
  // /chief/new?draft=… starts the chat box with that text (Memory's Edit, 11 Nov)
  const [draft, setDraft] = useState(() => (params.id ? "" : new URLSearchParams(location.search).get("draft") ?? ""))
  const history = useApi<{ messages: Msg[]; gone?: boolean }>(`chief/threads/${id}`, { enabled: !!params.id, every: work ? 3_000 : undefined })
  const ready = useRef<Promise<unknown>>(Promise.resolve())
  const silence = useRef<ReturnType<typeof setTimeout>>(undefined)
  const end = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const [away, setAway] = useState(false), awayRef = useRef(false)
  const isDraft = useRef(!params.id)
  // Analytics: a message that started as a prefilled draft counts once: a search page's ask (from=search, the sign-in's landing)
  // as draft_sent; any other prefill (an AI agent's "Give this to Captain", Tasks, Memory, Agents) as prefill_sent.
  const fromAsk = useRef<"draft_sent" | "prefill_sent" | null>(params.id || !new URLSearchParams(location.search).get("draft") ? null
    : new URLSearchParams(location.search).get("from") === "search" ? "draft_sent" : "prefill_sent")
  const workRun = useRef<string | null>(null) // the run this screen is waiting on; null once stopped
  // Security (21 Nov review): a URL never sends. A link from outside (an email, a web page) could otherwise make Captain act as
  // the signed-in person, and since D226 Captain writes in their apps on its own. Only a message one of our own screens left
  // in this tab's sessionStorage through startChief (a one-time hand-over an outside page cannot write) is sent at once;
  // ?send=1 only says to look for it. ?draft= fills the box and nothing more. The ref keeps React's double mount to one send.
  const autoSend = useRef(!params.id && new URLSearchParams(location.search).get("send") === "1")

  // Another thread (or a new chat) was opened: start clean. Our own move from /chief to /chief/<id> keeps the id.
  useEffect(() => {
    if (params.id ? params.id === id : isDraft.current) return
    isDraft.current = !params.id
    clearTimeout(silence.current)
    const p = params.id ? readPending(params.id) : null
    after.current = p?.after ?? null
    setId(params.id ?? newId()); setLive([]); setWork(p)
    if (p) arm()
  }, [params.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // Back on a chat that was still working: the silence timer runs again; the saved steps and clock come from storage.
  useEffect(() => { if (work && params.id) arm() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (work) writePending(id, { since: work.since, steps: work.steps, after: after.current, live: work.live, run: work.run }) }, [work, id])
  // The answer landed while this screen was away (or after a reload): saved history now holds it, so the working line ends.
  const savedAnswer = [...(history.data?.messages ?? [])].reverse().find(m => m.role === "assistant")?.messageId ?? null
  const savedNow = useRef(savedAnswer); savedNow.current = savedAnswer // for the live events' handler, made once per chat
  const workNow = useRef(work); workNow.current = work
  useEffect(() => {
    if (work && history.data && savedAnswer && savedAnswer !== after.current) { clearTimeout(silence.current); setWork(null); writePending(id, null) }
  }, [savedAnswer, !!work]) // eslint-disable-line react-hooks/exhaustive-deps

  // Subscribe before any send (the AI page's order: pass, subscribe, send).
  useEffect(() => {
    let off: (() => void) | undefined, gone = false
    const p = listen(id, onEvent).then(f => (gone ? f() : (off = f)))
    ready.current = p
    p.catch(() => {})
    return () => { gone = true; off?.() }
  }, [id]) // eslint-disable-line react-hooks/exhaustive-deps

  // Build it was tapped and the build finished: Captain says so in the chat, with an Open button (it never opens it by itself).
  useEffect(() => onBuilt(b => {
    const open = JSON.stringify({ type: "open", props: { label: `Open ${b.name}`, path: b.path } })
    setLive(l => [...l, { role: "assistant", content: `${b.name} is built.\n\n\`\`\`widget\n${open}\n\`\`\``, built: "waiting", open: b.path, at: new Date().toISOString() }])
    // X2: the right side stays on what was just built (its Canvas draws the finished thing) until the person closes it
    if (b.from === `/chief/${idRef.current}` && sideRef.current) setKept({ chat: idRef.current, spec: sideRef.current })
    // step 5: a whole solution goes on to its next piece; the server sends the step only if the ledger has one, and only
    // for a build tapped in this chat (its words are the server's own, never a plan's name)
    step.current.built(b, idRef.current)
  }), [])
  const step = useRef(stepQueue())
  // P118 (C2 live check, 26 Nov): a draft automation's build opens its page with Make it live, which closes this chat before
  // the step above is sent, so the step (and a whole solution's next piece) was dropped. A step still waiting when the chat
  // closes goes anyway; the server still decides whether it may run (takeStep), and its answer is in the chat on return.
  useEffect(() => () => step.current.flush((chat, message) => { void api("chief/send", { body: { threadId: chat, message, web: true, files: [] } }).catch(() => {}) }), [])
  const idRef = useRef(id); idRef.current = id
  // step 5, B2: a message typed while Captain works waits here and goes once the answer lands, before any step
  // each carries the chat it belongs to: the screen stays mounted across chats, so a message queued in one never goes in another (review, 24 Nov)
  // X3: it waits for the last run: Captain's answer, then Captain's own next step (which goes first), then a build tapped
  // in this chat; Send now (`now`) skips the step and the build (`queuedGoes` in step-queue.ts, tested)
  const [queued, setQueued] = useState<{ said: string; attach: Attached[]; chat: string; card?: boolean; now?: boolean } | null>(null)
  useEffect(() => {
    if (queued && queued.chat !== id) return setQueued(null)
    step.current.drop(id)
    if (work) return
    if (queued && queuedGoes({ working: false, stepWaiting: step.current.waiting(id), building: buildingIn(`/chief/${id}`), now: !!queued.now })) {
      const q = queued; setQueued(null); if (q.now) step.current.clear(); return void send(q.said, q.attach, false, undefined, !!q.card)
    }
    const m = step.current.takeIdle(id, false)
    if (m) void send(m)
  })
  // a build tapped here can end without this screen re-drawing (a failed one never says so): look again every 5 s while one waits
  const [, nudge] = useState(0)
  useEffect(() => { if (!queued || work) return; const t = setInterval(() => nudge(n => n + 1), 5000); return () => clearInterval(t) }, [queued, !!work]) // eslint-disable-line react-hooks/exhaustive-deps

  // Home's box (`startChief`, D217) leaves the built message and its file ids in sessionStorage; else the draft is sent.
  useEffect(() => {
    if (!autoSend.current) return
    autoSend.current = false
    const left = takeChiefStart()
    if (left) sendBuilt(withFrom(left.message, left.from), left.files, true) // else: nothing was handed over in this tab, so nothing is sent; a draft only fills the box
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  function onEvent(e: ChiefEvent) {
    const r = e.response, d = r?.data
    if (muted.current || (d?.message_id && ignored.current.has(d.message_id))) return // a stopped run's progress or answer
    if (e.error) return finish({ role: "assistant", content: "", failed: true })
    if (d?.content !== undefined) return finish({ role: "assistant", content: d.content, messageId: d.message_id, pages: pages.current })
    if (d?.display_name) return void refresh("chief/threads")
    // Each tool Chief starts becomes a visible step; "Continuing" only keeps the clock alive.
    // step 5: a step our server started (after a cut-off) shows as working, with Stop, though this screen sent nothing
    if (r?.function_call && !workNow.current) { after.current = savedNow.current; setWork({ steps: [], since: Date.now() }) }
    if (r?.function_call) {
      arm()
      if (!r.result && r.Name?.length) toolNames.current = r.Name
      const n = !r.result && r.Name?.length ? stepName(r.Name[0]) : null
      // between tools the model is thinking again: say so, and let the next real step take that line's place (the team's
      // walkthrough, 23 Nov: "just shows checking your apps" for a long while)
      if (n) setWork(w => w && { ...w, steps: addStep(w.steps, n) })
      else if (r.result) setWork(w => w && w.steps.length && w.steps.at(-1) !== NEXT ? { ...w, steps: [...w.steps, NEXT] } : w)
      // an app build's card from build_app's own answer, drawn under the working line at once instead of when the whole
      // turn ends (apps 1d-1 live check, 26 Nov: the questions showed 10 to 20 s late); the answer's copy replaces it
      const card = earlyCard(r.result)
      if (card) setWork(w => w && (w.card === card ? w : { ...w, card }))
      const live = liveUrl(r.result) // the browser's live view, so you can watch Chief work
      if (live) setWork(w => w && { ...w, live })
      for (const p of opened(r.result)) if (!pages.current.some(x => x.url === p.url)) pages.current = [...pages.current, p]
    }
  }
  const toolNames = useRef<string[]>([])
  function arm() { clearTimeout(silence.current); silence.current = setTimeout(() => finish({ role: "assistant", content: "", failed: true }), SILENCE) }
  function finish(m: Msg) { clearTimeout(silence.current); writePending(id, null); setWork(null); setLive(l => [...l, { at: new Date().toISOString(), ...m }]); refresh("chief/threads") }

  function send(said: string, attach: Attached[] = [], fromLink = false, voiceId?: string, card = false) {
    const built = messageFor(said, attach, voiceId)
    return sendBuilt(built.message, built.files, fromLink, said, attach, card)
  }
  /** Sends a message already built by `messageFor` (here, or on Home before `startChief`). `said` and `attach` go back in the box on Stop. */
  async function sendBuilt(text: string, ids: string[], fromLink = false, said = text, attach: Attached[] = [], card = false) {
    if (!text || work) return
    setDraft(""); files.clear()
    setLive(l => [...l.filter(m => !m.stopped), { role: "user", content: text, at: new Date().toISOString() }]) // "Stopped." has done its job once the next message goes
    after.current = savedAnswer
    const run: Run = { id: newRun(), text, said }
    attachedOf.current.set(run.id, attach)
    muted.current = false
    setWork({ steps: [], since: Date.now(), run }); arm(); pages.current = []
    const stillMine = () => workRun.current === run.id
    workRun.current = run.id
    try {
      await ready.current?.catch(() => {}) // no live stream: send anyway, the answer comes from history (polled while working)
      const r = await api<{ messageId?: string; blocked?: string; stopped?: boolean; skipped?: string; noted?: number }>("chief/send", { body: { threadId: id, message: text, web, files: ids, runId: run.id, ...(card ? { card: true } : {}) } })
      if (r.stopped) return
      if (r.skipped) { // step 5: nothing left for Captain to carry on with; the step never went
        clearTimeout(silence.current); setWork(null); writePending(id, null)
        if (r.noted) refresh(`chief/threads/${id}`, `chief/threads/${id}/ledger`)
        else refresh(`chief/threads/${id}`) // P175: an earlier step's line may already cover this build; the screen hides its own copy // D348: our server said "built" itself; its line shows now
        // D348: the server's kept line replaces this screen's own "<name> is built." (the one still waiting on this step),
        // so the person never sees it twice; with no server line (nothing noted) the screen's own line stays
        return void setLive(l => l.filter(m => !(m.role === "user" && m.content === text) && !(r.noted && m.built === "waiting")))
      }
      if (!stillMine()) { // stopped while the send was on its way: its answer must never show
        if (r.messageId) { ignored.current.add(r.messageId); refresh(`chief/threads/${id}`) }
        if (isDraft.current) { isDraft.current = false; (fromLink ? replace : go)(`/chief/${id}`) }
        return
      }
      if (r.messageId) setWork(w => w?.run?.id === run.id ? { ...w, run: { ...run, messageId: r.messageId } } : w)
      if (r.blocked) { // out of credits: Chief says why and where to fix it; nothing went to viaSocket
        clearTimeout(silence.current); setWork(null); writePending(id, null)
        const open = JSON.stringify({ type: "open", props: { label: "Open Settings", path: "/settings", why: "Add credits there, then send again." } })
        return void setLive(l => [...l, { role: "assistant", content: `${r.blocked}\n\n\`\`\`widget\n${open}\n\`\`\``, at: new Date().toISOString() }])
      }
      track("captain_message_sent", { thread_new: isDraft.current }) // analytics: no words, only that one was sent
      if (fromAsk.current) { track(fromAsk.current); fromAsk.current = null }
      setLive(l => l.map(m => (m.role === "user" && !m.messageId && m.content === text ? { ...m, messageId: r.messageId }
        : isNote(text) && text.startsWith(CARRY_ON) && m.built === "waiting" && r.messageId ? { ...m, built: r.messageId } : m))) // the built line goes before its step
      if (isDraft.current) { isDraft.current = false; (fromLink ? replace : go)(`/chief/${id}`) } // the address becomes the thread's
    } catch (err) {
      if (!stillMine()) return
      clearTimeout(silence.current); setWork(null); writePending(id, null)
      setLive(l => [...l, { role: "assistant", content: "", failed: true }])
      toast.error((err as Error).message)
    }
  }

  /**
   * Stop ("just like Claude and ChatGPT"): the server refuses the run's later tool calls and charges only what
   * was used; here the working line ends, the message leaves the chat and goes back in the box to edit, and a quiet line says
   * it stopped. A tool call already running finishes (a write that went through shows in Activity; a card stays in Needs you).
   */
  function stop() {
    const r = work?.run
    if (!work) return
    workRun.current = null; muted.current = true
    clearTimeout(silence.current); writePending(id, null); setWork(null)
    if (r?.messageId) ignored.current.add(r.messageId)
    setLive(l => {
      const at = r ? l.findLastIndex(m => m.role === "user" && m.content === r.text) : -1 // a server step took no message of theirs
      return [...(at >= 0 ? [...l.slice(0, at), ...l.slice(at + 1)] : l), { role: "assistant", content: "", stopped: true }]
    })
    if (!r) return void api("chief/stop", { body: { threadId: id } }).then(() => refresh(`chief/threads/${id}`)).catch(() => {})
    if (r) { setDraft(r.said); const a = attachedOf.current.get(r.id); if (a?.length) files.restore(a) }
    api<{ messageId?: string | null }>("chief/stop", { body: { threadId: id, runId: r.id, message: r.text } })
      .then(x => { if (x.messageId) ignored.current.add(x.messageId); refresh(`chief/threads/${id}`) })
      .catch(() => toast.error(`${CHIEF} may still finish that answer in the background. It won't show here.`))
  }

  // Shown: the thread as viaSocket keeps it, then what happened here since (no doubles once history catches up).
  // shortcut: the pages Chief opened live only in this screen (viaSocket's history does not keep them); a reload loses them.
  const saved = (history.data?.messages ?? []).filter(m => (m.role === "user" || m.role === "assistant" || m.role === "note") && !(m.messageId && ignored.current.has(m.messageId)))
    .map(m => ({ ...m, pages: live.find(l => l.role === m.role && l.messageId === m.messageId)?.pages }))
  const have = new Set(saved.map(m => `${m.role}:${m.messageId}`))
  // a first line with no answer after it yet belongs under the person's message, which is still only on screen (live)
  const firstOpen = saved.filter((m, i) => m.role === "note" && m.kind === "first" && !saved.slice(i + 1).some(y => y.role === "assistant"))
  // a "<name> is built." line whose step is already in saved history goes just before that step (live check, 24 Nov: it
  // landed after Captain's answer to the step)
  const placed = live.filter(m => m.built && m.built !== "waiting" && have.has(`user:${m.built}`))
  const savedIn = saved.filter(m => !firstOpen.includes(m)).flatMap(m => [...placed.filter(b => m.role === "user" && b.built === m.messageId), m])
  const msgs = [...savedIn, ...live.filter(m => !placed.includes(m) && (!m.messageId || !have.has(`${m.role}:${m.messageId}`)) && !(m.built && savedHasBuilt(m.content, saved))), ...firstOpen]
  const lastAi = msgs.findLastIndex(m => m.role === "assistant" && !m.failed && !m.stopped)
  // a live card shown in several answers draws once, in the latest (apps 1d-1 live check: the Blueprint showed twice)
  const cards = latestCards(msgs.map(m => (m.role === "assistant" && !m.failed && !m.stopped ? noLedger(m.content) : null)))
  const lastUser = [...msgs].reverse().find(m => m.role === "user" && !isNote(m.content))?.content

  // A chat opens already at its newest message (it showed the top, then scrolled); only what arrives later scrolls smoothly.
  const shown = useRef<string | null>(null)
  // P148: after the first jump to the newest message, cards (plans, builds, Needs you) load their own data and grow the page
  // by hundreds of px, which left the view above the newest message and a later update slid it down. For SETTLE_MS after a
  // chat opens, any growth keeps the view at the end, unless the person scrolls, taps or types first.
  const openedAt = useRef<number | null>(null), touched = useRef(false), column = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = scroller.current, col = column.current
    if (!el || !col) return
    const touch = () => { touched.current = true }
    for (const e of ["wheel", "touchstart", "pointerdown", "keydown"]) el.addEventListener(e, touch, { passive: true })
    const ro = new ResizeObserver(() => { if (settling(Date.now(), openedAt.current, touched.current)) el.scrollTop = el.scrollHeight })
    ro.observe(col)
    return () => { ro.disconnect(); for (const e of ["wheel", "touchstart", "pointerdown", "keydown"]) el.removeEventListener(e, touch) }
  })
  useLayoutEffect(() => {
    // P148: a screen with no messages (New chat, a chat still loading) forgets the last chat, so coming back to it jumps to its
    // newest message again (New chat and back to the same chat used to leave the view wherever it was)
    if (!msgs.length) { shown.current = null; return }
    const first = shown.current !== id
    shown.current = id
    if (first) { openedAt.current = Date.now(); touched.current = false } // P148: hold the newest message while cards settle
    // Only follow what arrives while the person is at the bottom (or just sent something); never pull them down from older messages.
    if (!first && awayRef.current && msgs.at(-1)?.role !== "user") return
    // P148 (reopened): an answer that lands later, in a chat already open, has cards that grow after it lands too (a plan, a build, a
    // Needs you card loading their own data); hold the end for them the same way, unless the person scrolls, taps or types first
    if (!first) { openedAt.current = Date.now(); touched.current = false }
    // P148: while it settles (the cached copy first, then the fresh one adding a line), no smooth slide: a smooth scroll
    // started then ended short of the newest message when a card grew under it, the slide down the team saw
    end.current?.scrollIntoView({ behavior: first || settling(Date.now(), openedAt.current, touched.current) ? "instant" : "smooth", block: "end" })
  }, [msgs.length, !!work, id])
  // A popup only opens straight from a tap, so look up each Connect card's app before it is tapped.
  const lastText = msgs[lastAi]?.content ?? ""
  useEffect(() => {
    for (const m of lastText.matchAll(/"type"\s*:\s*"connect"[\s\S]*?"app"\s*:\s*"([^"]+)"/g))
      findApp(m[1]).then(id => id && connectMod?.prepareConnect?.({ serviceId: id }).catch(() => {}))
  }, [lastText])
  const onScroll = () => { const el = scroller.current; if (el) { const far = el.scrollHeight - el.scrollTop - el.clientHeight > 200; awayRef.current = far; setAway(far); fromBottom.current = { chat: id, v: el.scrollHeight - el.scrollTop } } }
  // X2: the panel opening or closing moves the messages into another layout (a new scroll box); keep the reader's place
  const fromBottom = useRef<{ chat: string; v: number } | null>(null)

  /** The early card's taps (above): its own writes go through at once; the words it sends wait their turn, as a typed
   *  message does while Captain works (step 5, B2), instead of being dropped. */
  function earlyAct(action: string, payload?: unknown) {
    // every card answer that becomes a message waits its turn: choose, a form's submit, one answer's Send answers (X1 review)
    const said = action === "choose" ? String(payload) : action === "answers" ? String(payload) || "(left the cards empty)" : action === "submit" ? submitText(payload) : null
    if (said !== null && work) return void setQueued(q => q ?? { said, attach: [], chat: id, card: true })
    return act(action, payload)
  }
  async function act(action: string, payload?: unknown) {
    if (action === "choose") return send(String(payload), [], false, undefined, true)
    // one answer's question cards, sent together under one Send answers (D363, X1): one message, one turn
    if (action === "answers") return send(String(payload) || "(left the cards empty)", [], false, undefined, true)
    // a tap the card already acted on: kept in the chat's ledger for Captain's next turn, never a turn of its own (ticket a)
    if (action === "note") return void api("chief/card", { body: { threadId: id, message: String(payload) } }).catch(() => {})
    if (action === "approve") return send(`Approve: ${payload}`)
    if (action === "decline") return send(`Decline: ${payload}`)
    if (action === "change") return setDraft("Change the plan: ")
    if (action === "submit") return send(submitText(payload), [], false, undefined, true)
    if (action === "open") { const p = String(payload); return p.startsWith("/") && !p.startsWith("//") ? go(p) : undefined }
    if (action === "connect") {
      const { app, fromCard = false } = payload as { app: string; fromCard?: boolean }
      if (!connectMod?.connectApp) return void toast(`Connecting apps is not in this copy of ${CHIEF} yet.`)
      const serviceId = await findApp(app)
      if (!serviceId) return void toast.error(`${app} was not found among the 2,700+ apps. Try Connections.`)
      // each account is announced once (P93): the accounts already working before this sign-in, so a second Gmail is news too
      const had = new Set((await api<Conn[]>("connections").catch(() => [] as Conn[])).filter(c => c.serviceId === serviceId && c.status === "ok").map(c => c.id))
      const out = await connectMod.connectApp({ serviceId })
      if (out.connected) {
        const now = await api<Conn[]>("connections").catch(() => [] as Conn[])
        const fresh = now.filter(c => c.serviceId === serviceId && c.status === "ok" && !had.has(c.id))
        if (fresh.length) for (const c of fresh) announce(c.id, nameOf(c, out.name ?? app), fromCard)
        else announce(`app:${serviceId}`, out.name ?? app, fromCard) // the app works but no new row shows yet: announced once, as before
      }
      else if (out.error) {
        refresh("connections") // the sign-in may have worked even if saving failed: the watch below then carries on
        toast.error(out.error, { action: { label: "Try again", onClick: () => void act("connect", { app }) } })
      }
    }
  }

  // After a Connect card, the chat carries on by itself once the app shows up as working (P28): from the card's tap, or
  // a sign-in saved late, or one made on Connections. Each app is announced once per chat; the person never has to say it.
  const told = useRef(new Map<string, Set<string | number>>()) // chat id → connection ids already announced (P93: per account, not per app)
  // C1 to C4 (20 Nov): it was sent as the person's own "I connected X.", which made Captain apologise for being right and
  // locked the form beside the card. Now the card turns to Connected; a question waiting in the same answer (a form,
  // choices) stays open and carries the chat on when answered; with none, an app note (not a bubble) lets Captain go on.
  function announce(key: string | number, name: string, fromCard = false) {
    const seen = told.current.get(id) ?? new Set<string | number>()
    told.current.set(id, seen)
    if (seen.has(key)) return
    seen.add(key)
    refresh("connections")
    if (connectIsQuiet(lastText, fromCard)) { act("note", `Connected: ${name}`); return void toast.success(`${name} is connected.`) }
    send(`${APP_NOTE} ${name} is connected now. Carry on with what the person asked.`)
  }
  const cardApps = [...lastText.matchAll(/"type"\s*:\s*"connect"[\s\S]*?"app"\s*:\s*"([^"]+)"/g)].map(m => m[1])
  const waiting = cardApps.length > 0 && lastAi === msgs.length - 1 && !work
  const conns = useApi<Conn[]>("connections", { every: waiting ? 10_000 : undefined, enabled: waiting })
  const before = useRef<{ text: string; ok: Set<number> } | null>(null) // the accounts that already worked when the card appeared
  useEffect(() => {
    if (!waiting || !conns.data) return
    const ok = new Set(conns.data.filter(c => c.status === "ok").map(c => c.id))
    if (before.current?.text !== lastText) { before.current = { text: lastText, ok }; return }
    for (const app of cardApps) findApp(app).then(sid => {
      for (const c of conns.data!) if (sid && c.serviceId === sid && c.status === "ok" && !before.current!.ok.has(c.id)) announce(c.id, nameOf(c, app))
    })
  }, [conns.data, lastText, waiting]) // eslint-disable-line react-hooks/exhaustive-deps

  // A part inside a card answers in this chat (the automation builder's options, C5): "50agents:say" carries the words.
  const sendRef = useRef(send)
  sendRef.current = send
  const actRef = useRef(act)
  actRef.current = act
  useEffect(() => {
    const on = (e: Event) => { const t = String((e as CustomEvent).detail ?? "").trim(); if (t) sendRef.current(t) }
    addEventListener("50agents:say", on)
    // a set-up card's Connect (20 Nov): the same sign-in as a Connect card, from the person's tap
    const connect = (e: Event) => { const app = String((e as CustomEvent).detail ?? "").trim(); if (app) void actRef.current("connect", { app, fromCard: true }) }
    addEventListener("50agents:connect", connect)
    // looked up before the tap, so the sign-in popup opens straight from it (as a Connect card does)
    const prepare = (e: Event) => { const app = String((e as CustomEvent).detail ?? "").trim(); if (app) findApp(app).then(id => id && connectMod?.prepareConnect?.({ serviceId: id }).catch(() => {})) }
    addEventListener("50agents:prepare-connect", prepare)
    return () => { removeEventListener("50agents:say", on); removeEventListener("50agents:connect", connect); removeEventListener("50agents:prepare-connect", prepare) }
  }, [])

  const fresh = !params.id && !msgs.length
  // Desktop: the latest answer's widget with a Canvas takes shape right of the chat (the plan's "building" layout).
  const phone = useIsMobile()
  // Build mode: while the latest build widget in the chat says its build is open, Chief wears its hat, and on
  // desktop that build's Canvas fills the right from the first build turn on; on a phone it opens full screen.
  const build = buildOf(msgs.filter(m => m.role === "assistant" && !m.failed).map(m => m.content))
  const [buildOpen, setBuildOpen] = useState(false)
  const building = !!build && buildOpen
  // when this build started here, for its credits line (a page opened mid-build counts from then)
  const [buildSince, setBuildSince] = useState<string | null>(null)
  useEffect(() => { setBuildSince(b => (building ? b ?? new Date().toISOString() : null)) }, [building])
  // the shell folds its sidebar while a build is open
  useEffect(() => {
    dispatchEvent(new CustomEvent("50agents:building", { detail: building }))
    return () => void dispatchEvent(new CustomEvent("50agents:building", { detail: false }))
  }, [building])
  // On a phone the "Captain is building" bar shows once the build's state has loaded, after the scroll above ran, and the
  // space kept for it (pb-24) then left the card's lower buttons under the bar (apps-story live check, 26 Nov): when the
  // bar appears, the newest message scrolls above it, unless the person is reading older messages.
  useEffect(() => {
    if (!phone || !building || awayRef.current) return
    requestAnimationFrame(() => end.current?.scrollIntoView({ behavior: "smooth", block: "end" }))
  }, [phone, building]) // eslint-disable-line react-hooks/exhaustive-deps
  // X2: the open build, a newer answer's own Canvas, then a build finished here, kept until the person closes it
  const keptHere = kept?.chat === id ? kept.spec : null
  const closedHere = closed.chat === id ? closed.keys : NONE
  const sideIn = { phone, building: building && hasCanvas(build.type) ? build : null, latest: lastAi >= 0 ? canvasOf(msgs[lastAi].content) : null, kept: keptHere }
  const canvas = sideOf({ ...sideIn, closed: closedHere })
  sideRef.current = canvas
  // P148: only when the panel opens or closes inside a chat already open: opening a chat (from New chat, Past chats) also
  // brings its panel, and restoring a place kept from an earlier visit there overrode the jump to the newest message
  const sideChat = useRef<string | null>(null)
  useLayoutEffect(() => {
    const f = fromBottom.current, same = sideChat.current === id
    sideChat.current = id
    if (!scroller.current) return
    // the panel coming or going replaces the scroll box (a new one starts at the top) and the split sizes its panels a frame
    // after this runs, so the place is set now and again on the next two frames
    const at = (v: () => number) => { const put = () => { const e = scroller.current; if (e) e.scrollTop = v() }; put(); requestAnimationFrame(() => { put(); requestAnimationFrame(put) }) }
    // a chat that just opened (its panel arriving with or after its messages): its newest message
    if (settling(Date.now(), openedAt.current, touched.current)) return at(() => scroller.current?.scrollHeight ?? 0)
    if (same && f?.chat === id) at(() => (scroller.current?.scrollHeight ?? 0) - f.v)
  }, [!!canvas, id]) // eslint-disable-line react-hooks/exhaustive-deps
  const closeSide = () => { if (canvas) setClosed(c => ({ chat: id, keys: new Set([...(c.chat === id ? c.keys : []), sideKey(canvas)]) })) }
  // what the panel would show with nothing closed; Show on the right opens it again
  const first = sideOf({ ...sideIn, closed: NONE })
  const showKept = () => { if (first) setClosed(c => ({ chat: id, keys: new Set([...(c.chat === id ? c.keys : [])].filter(k => k !== sideKey(first))) })) }
  // the newest Done card says where the finished thing is: on the right, or a tap away (older ones show Open full page only)
  const lastDone = msgs.findLastIndex(m => !!m.built || (m.role === "note" && m.kind === "built"))
  // P146: from what the panel shows, not from this screen's memory of the build (lost on a reload or a redraw)
  const isKey = (w: WidgetSpec | null) => !!w && !!first && sideKey(w) === sideKey(first)
  const firstIsNewer = isKey(sideIn.latest) && !isKey(sideIn.building) && !isKey(sideIn.kept) && lastAi > lastDone
  // no Done card in this chat: nothing to say (else a closed plan read as the Done card's, and its own Show on the right went, P147)
  const doneSide = lastDone < 0 ? null : doneSideOf({ shown: canvas, first, firstIsNewer, closed: closedHere })
  // P147: wherever the panel was closed, the card it came from gets "Show on the right" (the Done card has its own)
  const reopenIdx = reopenAt({ answers: msgs.map(m => (m.role === "assistant" && !m.failed && !m.stopped ? m.content : null)), first, closed: closedHere, doneSide,
    widgetsOf: c => parse(c).flatMap(p => ("widget" in p ? [p.widget] : [])) })
  // A voice note (X6): Done filled the box with the words and the recording is a chip; the person edited, then sent. The words go as the
  // message, the recording with them. The recording was uploaded when it was written out, so this reuses that file.
  async function voice(file: File, words: string) {
    try {
      const id = await toast.promise(uploadVoice(file), { loading: "Sending your voice note…" }).unwrap()
      send(words, files.items, false, id)
    } catch (e) { toast.error((e as Error).message) }
  }
  const composer = <Composer value={draft} onChange={setDraft} onSend={t => send(t, files.items)} onVoice={voice} busy={!!work} onStop={stop} files={files} tools={<ChiefTools files={files} web={web} onWeb={setWeb} />}
    onQueue={queued ? undefined : t => { setQueued({ said: t, attach: files.items, chat: id }); setDraft(""); files.clear() }} />

  // the messages and the box; beside a side panel on desktop, the divider between them drags (Split)
  const chatColumn = (
    <>
          <div ref={scroller} onScroll={onScroll} className="relative min-h-0 flex-1 overflow-y-auto">
            {/* one gap between every message, the same space at the top and under the newest */}
            <div ref={column} className={cn("mx-auto flex w-full max-w-2xl flex-col gap-8 px-4 py-8", phone && building && "pb-24")}>
              {params.id && history.isLoading && !msgs.length && !work && <p className="py-10 text-center text-sm text-muted-foreground">Opening the chat…</p>}
              {params.id && history.isError && <p className="py-10 text-center text-sm text-muted-foreground">This chat could not be loaded. <button className="underline" onClick={() => history.refetch()}>Try again</button></p>}
              {history.data?.gone && <p className="self-center py-1 text-center text-xs text-muted-foreground">{history.data.messages.some(m => m.role === "assistant") ? "An older chat: this is the copy 50agents kept." : history.data.messages.some(m => m.role === "user") ? "Captain's replies in this chat are older than 50agents keeps, so only your messages show." : "This chat is older than 50agents keeps, so its messages are gone."}</p>}
              {msgs.map((m, i) => {
                const before = msgs.slice(0, i).findLast(x => x.at) // the day line sits where the day changes
                const node =
                m.role === "note" && m.kind === "first" ? <FirstLine key={`${id}:${i}`} content={m.content} />
                : m.role === "note" && m.kind === "built" ? <DoneCard key={`${id}:${i}`} content={m.content} open={m.link} side={i === lastDone ? doneSide : null} onShow={showKept} at={m.at} tz={tz} />
                : m.built ? <DoneCard key={`${id}:${i}`} content={m.content} open={m.open} side={i === lastDone ? doneSide : null} onShow={showKept} at={m.at} tz={tz} />
                : m.role === "note" ? <LaterNote key={`${id}:${i}`} content={m.content} link={m.link} at={m.at} tz={tz} />
                : m.role === "user" ? (isNote(m.content) ? <AppNoteLine key={`${id}:${i}`} content={m.content} at={m.at} tz={tz} /> : <Mine key={`${id}:${i}`} content={m.content} at={m.at} tz={tz} />)
                  : (
                    <div key={`${id}:${i}`} className={cn("group flex gap-3", i >= saved.length && "animate-in duration-300 fade-in slide-in-from-bottom-1")}>
                      <div className="shrink-0"><Face m={LEAD} size={24} mood={m.failed ? "failed" : i === lastAi && !work && WAITS_ON.test(m.content) ? "waiting" : ""} hat={false} /></div>{/* no taller than one line of words, so a short answer ends where its words end */}
                      {m.stopped
                        ? <div className="pt-1 text-sm text-muted-foreground">Stopped.</div>
                        : m.failed
                        ? <div className="flex flex-col items-start gap-2 pt-1 text-sm text-muted-foreground">No answer came back.{lastUser && i === msgs.length - 1 && !work && <Button size="sm" variant="outline" onClick={() => send(lastUser)}><RotateCcw />Try again</Button>}</div>
                        : (
                          <div className="flex min-w-0 flex-1 flex-col gap-1.5 pt-0.5">
                            <DraftScope id={id}><Beside.Provider value={canvas}><Rich content={noLedger(m.content)} act={act} live={(w: WidgetSpec) => !ACTIVE.has(w.type) || (i === lastAi && !work && i === msgs.length - 1)} folded={(w: WidgetSpec) => !drawsCard(cards, i, w)} /></Beside.Provider></DraftScope>
                            {i === reopenIdx && <Button size="sm" variant="ghost" className="-ml-2 self-start text-muted-foreground" onClick={showKept}><PanelRight />Show on the right</Button>}
                            {!!m.pages?.length && <Opened pages={m.pages} />}
                            <Actions text={m.content} at={m.at} tz={tz} retry={i === msgs.length - 1 && !work && lastUser ? () => send(lastUser) : undefined} />
                          </div>
                        )}
                    </div>
                  )
                // always one Fragment, so a day line coming or going never remounts the message (and a card's typed answers, P40)
                return <Fragment key={`${id}:${i}`}>{m.at && (!before || !sameDay(before.at, m.at, tz)) && <DayLine label={dayLabel(m.at, tz)} />}{node}</Fragment>
              })}
              {work && <Working steps={work.steps} since={work.since} live={work.live} />}
              {work?.card && <div className="pl-9"><DraftScope id={id}><Rich content={work.card} act={earlyAct} /></DraftScope></div>}
              {queued?.chat === id && ( // step 5, B2: the person's next message, waiting its turn; Edit puts it back in the box
                <div className="flex flex-col items-end gap-1 self-end">
                  <Mine content={queued.said} />
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">Waiting · goes in when this run finishes
                    <button type="button" className="underline" onClick={() => { setDraft(queued.said); if (queued.attach.length) files.restore(queued.attach); setQueued(null) }}>Edit</button>
                    {!queued.now && <button type="button" className="underline" onClick={() => setQueued(q => q && { ...q, now: true })}>Send now</button>}</div>
                </div>
              )}
            </div>
            <div ref={end} className="h-px" />
          </div>
          <div className="relative mx-auto w-full max-w-2xl px-3 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))] md:px-4 md:pb-6">
            {away && <Button size="icon" variant="outline" className="absolute -top-11 left-1/2 size-9 -translate-x-1/2 rounded-full bg-background" onClick={() => end.current?.scrollIntoView({ behavior: "smooth" })} aria-label="Go to the latest"><ArrowDown /></Button>}
            {phone && building && <BuildBar spec={build!} act={act} since={buildSince} />}
            {params.id && <Checklist chat={params.id} working={!!work} />}
            {composer}
          </div>
    </>
  )

  return (
    <div className="flex h-full min-h-0 flex-col">
      {build && <BuildWatch key={JSON.stringify(build)} spec={build} onOpen={setBuildOpen} />}
      <Header id={params.id} />
      {fresh ? (
        // A fresh chat opens plain (D217: Home's box does the welcoming); one quiet line until the first message.
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="grid min-h-0 flex-1 place-items-center px-4 text-center text-sm text-muted-foreground">{autoSend.current ? "" : `Ask ${CHIEF} for anything. It does it in your apps.`}</div>
          <div className="mx-auto w-full max-w-2xl px-3 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))] md:px-4 md:pb-6">{composer}</div>
        </div>
      ) : (
        canvas ? <Split chat={chatColumn} side={
          <aside className="relative h-full overflow-y-auto bg-muted/30 p-6" aria-label="Taking shape">
            <Button size="icon" variant="ghost" className="absolute top-3 right-3 size-8 text-muted-foreground" onClick={closeSide} aria-label="Close the panel" title="Close"><X /></Button>
            <Canvas spec={canvas} />
          </aside>} />
          : <div className="flex min-h-0 flex-1 flex-col">{chatColumn}</div>
      )}
    </div>
  )
}

/** Under each answer: copy its words (widgets left out), and ask again on the last one. Desktop shows them on hover, except on the last answer. */
function Actions({ text, retry, at, tz }: { text: string; retry?: () => void; at?: string; tz?: string }) {
  const [done, setDone] = useState(false)
  const copy = async () => {
    try { await navigator.clipboard.writeText(noLedger(text).replace(/```widget[\s\S]*?```/g, "").replace(/\n{3,}/g, "\n\n").trim()); setDone(true); setTimeout(() => setDone(false), 1500) }
    catch { toast.error("Could not copy.") }
  }
  return (
    <div className="-mb-[30px] -ml-1.5 flex h-6 items-center gap-1.5 text-muted-foreground">
      <div className={cn("flex gap-0.5 transition-opacity [&_button]:size-6 [&_svg]:size-3.5", !retry && "md:opacity-0 md:group-hover:opacity-100 md:focus-within:opacity-100")}>
        <Button size="icon" variant="ghost" className="size-8" onClick={copy} aria-label="Copy">{done ? <Check /> : <Copy />}</Button>
        {retry && <Button size="icon" variant="ghost" className="size-8" onClick={retry} aria-label="Ask again"><RotateCcw /></Button>}
      </div>
      <Stamp at={at} tz={tz} />
    </div>
  )
}

/** While Chief works: the steps so far, the current one with a busy face, and the time. */
export function Working({ steps, since, live, hat }: { steps: string[]; since: number; live?: string; hat?: boolean }) {
  const [, tick] = useState(0)
  useEffect(() => { const t = setInterval(() => tick(n => n + 1), 1000); return () => clearInterval(t) }, [])
  const s = Math.round((Date.now() - since) / 1000)
  // before its first tool: what it is really doing, in two honest stages ("Thinking…" alone)
  const shown = shownSteps(steps)
  const now = shown.at(-1) ?? (s < 4 ? "On it." : "Working out the best way to do it") // the team, 23 Nov: first words at once
  const face = <Face m={LEAD} size={26} mood={steps.length || s >= 4 ? "finding" : "reading"} hat={hat} />
  const extras = <>
    {/* while it plans, the plan card's shape stands where the card will land, so nothing looks idle */}
    {now === "Planning it" && <div className="mt-3 flex w-[min(28rem,calc(100vw-6rem))] flex-col gap-3 rounded-xl border p-4" aria-hidden="true">
      <style>{"@keyframes fa-shine{0%{background-position:100% 0}100%{background-position:-100% 0}}"}</style>
      <div className="flex items-center gap-3"><span className={cn("size-9 rounded-full", SHINE)} /><div className="flex flex-1 flex-col gap-2"><span className={cn("h-3 w-1/2 rounded", SHINE)} /><span className={cn("h-2.5 w-4/5 rounded", SHINE)} /></div></div>
      <div className="flex gap-2">{[0, 1, 2].map(i => <span key={i} className={cn("size-6 rounded-md", SHINE)} />)}</div>
      <div className="flex justify-end"><span className={cn("h-8 w-20 rounded-lg", SHINE)} /></div>
    </div>}
    {s >= 20 && /^(Searching the web|Reading a page)$/.test(now) && <span className="text-xs">Reading the web can take a minute.</span>}
    {live && (
      <div className="mt-2 flex w-[min(36rem,calc(100vw-5rem))] flex-col gap-1.5">
        <div className="flex items-center justify-between text-xs"><span className="flex items-center gap-1.5"><Globe className="size-3.5" />{CHIEF}'s browser, live</span><a href={live} target="_blank" rel="noreferrer" className="flex items-center gap-1 underline underline-offset-2">Open<ExternalLink className="size-3" /></a></div>
        <div className="relative aspect-[16/10] w-full overflow-hidden rounded-xl border bg-muted">
          <span className="absolute inset-0 grid place-items-center text-xs">Connecting to the browser…</span>
          <iframe src={live} title={`${CHIEF}'s browser`} className="relative size-full" sandbox="allow-scripts allow-same-origin" />
        </div>
      </div>
    )}
  </>
  // after 30 s, how long, in whole minutes, as a muted line (Q1: no ticking clock). No box, no card, no button: the face and the words
  const mins = s >= 30 ? Math.max(1, Math.round(s / 60)) : 0
  return (
    <div className="flex gap-3 text-sm text-muted-foreground" role="status">
      {face}
      <div className="flex flex-col gap-1 pt-1">
        {shown.slice(0, -1).filter(x => x !== NEXT).map((x, i) => <span key={i} className="flex items-center gap-1.5 text-xs"><Check className="size-3.5" />{x}</span>)}
        <span>{now}…</span>
        {mins > 0 && <span className="text-xs">about {mins} min so far</span>}
        {extras}
      </div>
    </div>
  )
}

/** The live view link the browser tool returns with each step (seen 11 Nov 2026 as `live_url`). */
function liveUrl(result: unknown[] | undefined): string | undefined {
  for (const r of result ?? []) {
    try { const u = JSON.parse((r as { content?: string }).content ?? "")?.live_url; if (typeof u === "string" && u.startsWith("https://")) return u } catch { /* not JSON */ }
  }
}

/** The pages the browser tool opened: its result names each one's `url` and `title`. */
function opened(result: unknown[] | undefined): Page[] {
  const out: Page[] = []
  for (const r of result ?? []) {
    try {
      const c = JSON.parse((r as { content?: string }).content ?? "")
      if (typeof c?.url === "string" && /^https?:\/\//.test(c.url)) out.push({ url: c.url, title: String(c.title ?? "").replace(/<<<[^>]*>>>/g, "").trim() })
    } catch { /* not JSON */ }
  }
  return out
}

/** Under an answer that used the browser: where it went (the live view ends with the answer). */
function Opened({ pages }: { pages: Page[] }) {
  return (
    <div className="flex flex-col gap-1 text-xs text-muted-foreground">
      <span className="flex items-center gap-1.5"><Globe className="size-3.5" />{CHIEF}'s browser opened</span>
      <div className="flex flex-wrap gap-1.5">
        {pages.map(p => <a key={p.url} href={p.url} target="_blank" rel="noreferrer" className="max-w-64 truncate rounded-md border px-2 py-1 hover:bg-accent" title={p.url}>{p.title || new URL(p.url).hostname}</a>)}
      </div>
    </div>
  )
}

/** Your message: the words, and each attached file as a chip. */
/** An app note: "Zoho CRM is connected now." as a quiet centred line. */
/** A connection row as /api/connections gives it (one per account). */
type Conn = { id: number; serviceId: string; app: string; status: string; account?: string | null; label?: string | null }
/** "Gmail (sales@acme.com)" when the account is known, so a second account reads as itself. */
const nameOf = (c: Conn, fallback: string) => { const acct = c.label || c.account; return `${c.app || fallback}${acct ? ` (${acct})` : ""}` }

/** An answer whose card waits on the person (a question, a form, a plan to build, a yes in Needs you): the face waits too (face.tsx moods, 23 Nov). */
const WAITS_ON = /```widget[^\n]*\n\s*\{\s*"type"\s*:\s*"(choices|form|agent_plan|app_build|needs)"/

/** The time a message was said, small and always shown; nothing when it has none, never a wrong one. */
function Stamp({ at, tz, className }: { at?: string; tz?: string; className?: string }) {
  const t = timeOf(at, tz)
  return t ? <time dateTime={at} className={cn("text-[11px] text-muted-foreground", className)}>{t}</time> : null
}

/** Where the day changes: a quiet centred line with a hairline each side. */
function DayLine({ label }: { label: string }) {
  return <div className="flex items-center gap-3 text-[11px] text-muted-foreground" role="separator" aria-label={label}><span className="h-px flex-1 bg-border" /><span>{label}</span><span className="h-px flex-1 bg-border" /></div>
}

/** Captain's first line while it works on something that keeps running: its face and the words, quiet, before the answer. */
function FirstLine({ content }: { content: string }) {
  return <div className="flex gap-3 text-sm text-muted-foreground"><div className="shrink-0"><Face m={LEAD} size={24} /></div><p className="pt-0.5">{content}</p></div>
}

/** X2 (D364, canvas KitResult "Done card"): what was built, where it is, and Open full page on the right. The name line is
 *  the first sentence ("<name> is built."), the rest (a draft, its check) under it; a widget block in the line is left out. */
function DoneCard({ content, open, side, onShow, at, tz }: { content: string; open?: string | null; side: "shown" | "closed" | null; onShow: () => void; at?: string; tz?: string }) {
  const words = content.replace(/```widget[\s\S]*?```/g, "").trim()
  // "<name> is built as a draft: it stays off…" reads as "<name> is built as a draft" over "It stays off…"
  const cut = words.search(/:\s|\.\s|\.$/)
  const head = cut < 0 ? words : words.slice(0, cut)
  const rest = cut < 0 ? "" : words.slice(cut + 1).trim()
  const more = rest && rest[0].toUpperCase() + rest.slice(1)
  const full = () => { if (!open) return; if (open.startsWith("/")) go(open); else window.open(open, "_blank", "noreferrer") }
  return (
    <div className="flex flex-col gap-1">
      <Card size="sm" className="ml-9">
        <CardContent className="flex flex-col gap-3">
          <div className="flex items-start gap-2.5"><Check className="mt-0.5 size-4 shrink-0 text-success" />
            <div className="min-w-0"><p className="font-medium">{head}</p>
              {(more || side === "shown") && <p className="text-sm text-muted-foreground">{[side === "shown" && "It's open on the right.", more].filter(Boolean).join(" ")}</p>}</div></div>
          {(open || side === "closed") && <div className="flex justify-end gap-2">
            {side === "closed" && <Button size="sm" variant="ghost" onClick={onShow}>Show on the right</Button>}
            {open && <Button size="sm" onClick={full}>Open full page</Button>}
          </div>}
        </CardContent>
      </Card>
      <div className="ml-9"><Stamp at={at} tz={tz} /></div>
    </div>
  )
}

/** A later line another module posted in this chat (noteInChat, step 3): quiet and centred, with Open when it has a screen or link. */
function LaterNote({ content, link, at, tz }: { content: string; link?: string | null; at?: string; tz?: string }) {
  return <div className="flex items-center justify-center gap-1.5 self-center py-1 text-center text-xs text-muted-foreground"><Check className="size-3.5 shrink-0" /><span>{content}</span>
    {link && (link.startsWith("/") ? <button className="underline" onClick={() => go(link)}>Open</button> : <a className="underline" href={link} target="_blank" rel="noreferrer">Open</a>)}<Stamp at={at} tz={tz} /></div>
}

function AppNoteLine({ content, at, tz }: { content: string; at?: string; tz?: string }) {
  const words = content.replace(APP_NOTE, "").replace(CARRY_ON, "").trim().split(/(?<=\.)\s/)[0]
  return <div className="flex items-center justify-center gap-1.5 self-center py-1 text-xs text-muted-foreground"><Check className="size-3.5" />{words}<Stamp at={at} tz={tz} /></div>
}

function Mine({ content, at, tz }: { content: string; at?: string; tz?: string }) {
  const labels = [...content.matchAll(LABEL_RE)]
  const voice = labels.find(m => !m[1])
  const chips = [...content.matchAll(FILE_RE)].map(m => m[1]).concat(labels.flatMap(m => (m[1] ? [m[1]] : [])))
  const split = splitFrom(content.replace(FILE_RE, "").replace(LABEL_RE, "").trim())
  const words = split.ask
  return (
    <div className="ml-12 flex max-w-[85%] flex-col items-end gap-1.5 self-end">
      {/* X7: an ask carried here from another chat says where from, quietly, and links to it */}
      {split.from && <button type="button" onClick={() => go(split.from!.path)} className="text-xs text-muted-foreground hover:underline">From {split.from.name}</button>}
      {chips.length > 0 && <div className="flex flex-wrap justify-end gap-1.5">{chips.map((n, i) => <FileChip key={i} name={n} />)}</div>}
      {voice ? (
        // a voice note: what was said, and the recording to play
        <div className="flex items-start gap-2 rounded-3xl bg-muted py-2 pr-4 pl-2 text-sm leading-relaxed">
          {voice[2] ? <PlayVoice id={voice[2]} /> : <Mic className="mt-1 ml-1 size-4 shrink-0 text-muted-foreground" />}
          <span className="pt-1 whitespace-pre-wrap">{words || <span className="text-muted-foreground">Voice note</span>}</span>
        </div>
      ) : words && <div className="rounded-3xl bg-muted px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap">{words}</div>}
      <Stamp at={at} tz={tz} />
    </div>
  )
}

/** Plays a voice note kept on our server (it lives 30 days). */
function PlayVoice({ id }: { id: string }) {
  const [on, setOn] = useState(false)
  const el = useRef<HTMLAudioElement | null>(null)
  function toggle() {
    if (!el.current) { el.current = new Audio(`/api/chief/voice/${id}`); el.current.onended = () => setOn(false); el.current.onerror = () => { setOn(false); toast.error("That recording is no longer kept.") } }
    if (on) { el.current.pause(); setOn(false) } else { el.current.play().then(() => setOn(true), () => setOn(false)) }
  }
  useEffect(() => () => el.current?.pause(), [])
  return <Button type="button" size="icon" variant="ghost" className="size-7 shrink-0 rounded-full bg-background" onClick={toggle} aria-label={on ? "Pause the voice note" : "Play the voice note"}>{on ? <Pause /> : <Play />}</Button>
}

/** Chief's + menu: add files, the web on or off, the apps Chief can use (tools must be visible). */
function ChiefTools({ files, web, onWeb }: { files: ReturnType<typeof useAttachments>; web: boolean; onWeb: (on: boolean) => void }) {
  const picker = useRef<HTMLInputElement>(null)
  const apps = useApi<{ app: string; name: string; status: string; iconUrl?: string }[]>("connections")
  // X4 (KitInput, "Chat box"): the apps this chat may use as an overlapping stack beside +, which opens the same menu
  const [menu, setMenu] = useState(false)
  const working = [...new Map((apps.data ?? []).filter(a => a.status === "ok").map(a => [a.app, a])).values()] // one logo per app, however many accounts
  return (
    <>
      <input ref={picker} type="file" multiple accept="audio/*,image/*,video/*,.pdf,.csv,.tsv,.txt,.md,.json,.doc,.docx,.xls,.xlsx,.ppt,.pptx" className="hidden" onChange={e => { files.add(e.target.files); e.target.value = "" }} />
      <DropdownMenu open={menu} onOpenChange={setMenu}>
        <DropdownMenuTrigger asChild><Button type="button" size="icon" variant="ghost" className="size-9 rounded-full" aria-label="Add files and tools"><Plus /></Button></DropdownMenuTrigger>
        <DropdownMenuContent align="start" side="top" className="w-72">
          <DropdownMenuItem onSelect={() => picker.current?.click()}><Paperclip />Add files<span className="ml-auto text-xs text-muted-foreground">Up to 25 MB</span></DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={e => { e.preventDefault(); onWeb(!web) }}><Globe />Web and browser<Switch checked={web} className="ml-auto pointer-events-none" aria-hidden /></DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuLabel className="text-xs text-muted-foreground">Apps {CHIEF} can use</DropdownMenuLabel>
          {apps.data?.length ? apps.data.map(a => <DropdownMenuItem key={a.name} disabled className="data-disabled:opacity-100"><AppLogo name={a.name} src={a.iconUrl} size={16} />{a.name}<span className="ml-auto text-xs text-muted-foreground">{a.status === "ok" ? "Connected" : "Reconnect"}</span></DropdownMenuItem>)
            : <DropdownMenuItem disabled>None connected yet</DropdownMenuItem>}
          <DropdownMenuItem onSelect={() => go("/connections")}><Plus />Connect an app</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {apps.data && (working.length
        ? <button type="button" onClick={() => setMenu(true)} className="flex items-center gap-1.5 rounded-full px-1.5 py-1 text-xs text-muted-foreground hover:bg-muted" aria-label={`Apps ${CHIEF} can use: ${working.map(a => a.app).join(", ")}`}>
            <span className="flex -space-x-1.5">{working.slice(0, 3).map(a => <span key={a.app} className="grid size-5 place-items-center overflow-hidden rounded-full bg-background ring-2 ring-background"><AppLogo name={a.app} src={a.iconUrl} size={16} /></span>)}</span>
            {working.length} {working.length === 1 ? "app" : "apps"}
          </button>
        : <button type="button" onClick={() => go("/connections")} className="rounded-full px-1.5 py-1 text-xs text-muted-foreground underline-offset-2 hover:underline">Connect an app</button>)}
      {!web && <button type="button" onClick={() => onWeb(true)} className="flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs text-muted-foreground"><Globe className="size-3.5" />Web off</button>}
    </>
  )
}

/** Phone, build mode: a bar over the chat box that opens the build full screen (its Canvas, or the card itself). */
function BuildBar({ spec, act, since }: { spec: WidgetSpec; act: WidgetAct; since: string | null }) {
  const [open, setOpen] = useState(false)
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <button type="button" className="mb-2 flex w-full items-center gap-2.5 rounded-2xl border bg-background px-3 py-2 text-left text-sm">
          <Face m={LEAD} size={24} mood="busy" /><span className="flex-1">{CHIEF} is building</span><span className="font-medium">Open</span>
        </button>
      </SheetTrigger>
      <SheetContent side="bottom" className="gap-0 p-0 data-[side=bottom]:h-dvh">
        <SheetHeader className="border-b"><SheetTitle className="flex items-center gap-2"><Face m={LEAD} size={24} />Building</SheetTitle></SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">{hasCanvas(spec.type) ? <Canvas spec={spec} /> : <Widget spec={spec} act={act} />}</div>
      </SheetContent>
    </Sheet>
  )
}

function Header({ id, hat }: { id?: string; hat?: boolean }) {
  const phone = useIsMobile()
  const threads = useApi<Thread[]>("chief/threads")
  const title = threads.data?.find(t => t.id === id)?.title
  const [open, setOpen] = useState(false)
  const pick = (path: string) => { setOpen(false); go(path) }
  const hide = (t: Thread, on: boolean) => api(`chief/threads/${t.id}/hide`, { body: { hidden: on } })
  // What each chat taught Memory (its facts and documents name the chat they came from), to offer forgetting them too.
  const memory = useApi<{ facts: { chat: string | null }[]; docs: { chat: string | null }[] }>("memory", { enabled: open })
  const taught = (chat: string) => [...(memory.data?.facts ?? []), ...(memory.data?.docs ?? [])].filter(x => x.chat === chat).length
  const [asking, setAsking] = useState<{ t: Thread; n: number } | null>(null)
  const [forget, setForget] = useState(false)
  async function remove(t: Thread, forgetToo = false) {
    try { await hide(t, true) } catch { return void toast.error("That chat was not deleted. Try again.") }
    if (t.id === id) pick("/chief/new")
    let forgot = 0
    if (forgetToo) forgot = (await api<{ forgotten: number }>("memory/forget-chat", { body: { chat: t.id } }).catch(() => null))?.forgotten ?? -1
    if (forgot === -1) toast.error("The chat was deleted, but what it taught was not forgotten. Try again from Memory.")
    toast(`Deleted "${t.title || "Untitled chat"}"${forgot > 0 ? ` and forgot ${forgot === 1 ? "the 1 thing it taught. It stays" : `the ${forgot} things it taught. They stay`} in Memory's Forgotten for 30 days.` : ""}`,
      { action: { label: "Undo", onClick: () => void hide(t, false).then(() => refresh("chief/threads")) } })
    refresh("chief/threads"); if (forgot > 0) refresh("memory")
  }
  // Keeps what the chat taught by default; asks only when it taught something.
  // the panel closes first: two layers open at once dismiss each other
  const ask = (t: Thread) => { const n = taught(t.id); if (!n) return void remove(t); setForget(false); setOpen(false); setTimeout(() => setAsking({ t, n }), 150) }
  return (
    <div className="flex items-center gap-2 border-b px-2 py-2 md:px-4">
      {phone && <BackButton fallback="/" />}
      <Face m={LEAD} size={28} hat={hat} />
      <div className="min-w-0 flex-1">
        <div className="text-sm font-semibold">{CHIEF}</div>
        <div className="truncate text-xs text-muted-foreground">{id ? title || "Chat" : "New chat"}</div>
      </div>
      {/* Past chats in a panel over the chat, not a second sidebar. */}
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger asChild><Button variant="outline" size="sm"><History />{phone ? "Chats" : "Past chats"}</Button></SheetTrigger>
        <SheetContent side={phone ? "bottom" : "right"} className={cn("gap-0", phone && "max-h-[80dvh] rounded-t-2xl")}>
          <SheetHeader className="border-b"><SheetTitle>Past chats</SheetTitle></SheetHeader>
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-2">
            <Button variant="ghost" className="justify-start" onClick={() => pick("/chief/new")}><SquarePen />New chat</Button>
            {threads.isLoading && <p className="px-3 py-2 text-sm text-muted-foreground">Loading…</p>}
            {threads.data && !threads.data.length && <p className="px-3 py-2 text-sm text-muted-foreground">Your chats with {CHIEF} show up here.</p>}
            {threads.data?.map(t => (
              <div key={t.id} className={cn("group flex items-center rounded-md hover:bg-accent", t.id === id && "bg-accent")}>
                <button onClick={() => pick(`/chief/${t.id}`)} onPointerEnter={() => prefetchChat(t.id)} onFocus={() => prefetchChat(t.id)} onPointerDown={() => prefetchChat(t.id)} className="flex min-w-0 flex-1 flex-col px-3 py-2 text-left">
                  <span className="truncate text-sm">{t.title || "Untitled chat"}</span>
                  <span className="text-xs text-muted-foreground">{new Date(t.at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</span>
                </button>
                <Button size="icon" variant="ghost" className="mr-1 size-8 shrink-0 text-muted-foreground md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100" onClick={() => ask(t)} aria-label={`Delete ${t.title || "chat"}`}><Trash2 /></Button>
              </div>
            ))}
          </div>
        </SheetContent>
      </Sheet>
      <Dialog open={!!asking} onOpenChange={o => !o && setAsking(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete this chat?</DialogTitle>
            <DialogDescription>"{asking?.t.title || "Untitled chat"}" goes from your chats. What it taught {CHIEF} stays, unless you tick below.</DialogDescription>
          </DialogHeader>
          <label className="flex items-center gap-2.5 text-sm">
            <input type="checkbox" className="size-4 accent-foreground" checked={forget} onChange={e => setForget(e.target.checked)} />
            Also forget the {asking?.n} {asking?.n === 1 ? "thing" : "things"} this chat taught
          </label>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAsking(null)}>Cancel</Button>
            <Button variant="destructive" onClick={() => { const a = asking; setAsking(null); if (a) void remove(a.t, forget) }}>Delete chat</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Button variant="ghost" size={phone ? "icon" : "sm"} onClick={() => go("/chief/new")} aria-label="New chat"><Plus />{!phone && "New chat"}</Button>
    </div>
  )
}

/** /chief: the latest chat, so a finished piece of work is what you land on; a fresh chat when there is none. */
function Latest() {
  const threads = useApi<Thread[]>("chief/threads")
  useEffect(() => {
    if (threads.isLoading) return
    const to = threads.data?.length ? `/chief/${[...threads.data].sort((a, b) => b.at.localeCompare(a.at))[0].id}` : "/chief/new"
    replace(to) // replace, so Back does not bounce here again
  }, [threads.isLoading, threads.data])
  return null
}

export default {
  screens: [{ path: "/chief", Component: Latest, full: true }, { path: "/chief/new", Component: Chief, full: true }, { path: "/chief/:id", Component: Chief, full: true }],
  nav: [{ label: CHIEF, path: "/chief", icon: <Face m={LEAD} size={20} />, group: "main", order: 1, phone: false }],
  // Home: one line under Home's box about Captain's latest chat; the box itself is `HomeComposer`, placed by Home
  Home: { order: 0, slot: "top", Component: ThreadLine },
} satisfies ClientFeature
