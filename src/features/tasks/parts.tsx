// The parts Tasks, Needs you, Activity and the chat card share, so every card reads the same way:
// who asks (face, name, what kind of agent), where it came from and when, the status in its colour, the app and the
// kind of request, what it is for, the facts, then the actions. One task card serves every state of a task.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { CircleAlert, CircleCheck, CircleSlash, CircleX, Clock, ExternalLink, Info, Loader2, Timer, type LucideIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardFooter } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Progress } from "@/components/ui/progress"
import { Textarea } from "@/components/ui/textarea"
import { Face, Group, LEAD, type Member } from "@/face"
import { api, refresh, useApi } from "@/lib/api"
import { CHIEF } from "@/lib/product"
import { go } from "@/lib/router"
import { cn } from "@/lib/utils"
import { Rich } from "@/widgets/Rich"
import { toast } from "sonner"
import { HOLD_SECONDS } from "./hold"

export type Status = "needs" | "held" | "scheduled" | "running" | "done" | "failed" | "declined" | "cancelled"
export type Task = {
  id: number; kind: "action" | "ask"; title: string; app: string | null; icon: string | null; action: string | null; by: string; to: string | null
  status: Status; runAt: string | null; fields: { key: string; label: string; value: string }[]
  /** A send as its message (stage 8 A): `parts` are the fields it is made of, `hidden` ids and modes kept off the card. */
  message?: { to?: string; subject?: string; text: string; parts: string[]; hidden: string[] } | null; ask: string | null; result: string | null
  /** values that are not plain text (rows for a sheet), shown read-only */
  extra?: { label: string; value: string }[]
  /** the account it goes from, when the app has more than one here (review, 23 Nov) */
  from?: string | null
  why: string | null; approve: string; link: string | null; chat: string | null; needId: string | null; purpose: string | null
  change: "read" | "reach" | "delete" | "change" | "ask"; requester?: By; createdAt: string; settledAt: string | null; doneAt: string | null
}
/** `person`: a person wrote it (a decision); `agent` is then "You" for the viewer's own, else their name. */
export type Event = { id: number; at: string; agent: string; person?: boolean; what: string; app: string | null; icon: string | null; to: string | null; ok: boolean; detail: string | null; link: string | null; taskId: number | null }
/** Who raised something: Chief, a AI agent, a browser agent, an automation, or an app (its crew). */
export type By = { name: string; kind: "chief" | "agent" | "browser" | "automation" | "app" | "care"; id?: string; crew?: string[] }
export const CHIEF_BY: By = { name: CHIEF, kind: "chief" }

// ---------- time ----------
const day = (d: Date) => d.toDateString()
export const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })
/** "Today", "Yesterday", "Tomorrow", else "Wed 12 Nov": in the viewer's own time. */
export function dayName(iso: string) {
  const d = new Date(iso), n = Date.now()
  if (day(d) === day(new Date(n))) return "Today"
  if (day(d) === day(new Date(n - 864e5))) return "Yesterday"
  if (day(d) === day(new Date(n + 864e5))) return "Tomorrow"
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })
}
/** "today 10:42", "tomorrow 09:00", "Wed 12 Nov 09:00". */
export const when = (iso: string) => `${dayName(iso).replace(/^(Today|Yesterday|Tomorrow)$/, m => m.toLowerCase())} ${clock(iso)}`
/** "just now", "12 min ago", "3 h ago", else when(). */
export function ago(iso: string) {
  const m = Math.round((Date.now() - +new Date(iso)) / 6e4)
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 12 * 60 ? `${Math.round(m / 60)} h ago` : when(iso)
}

// ---------- status: one icon, word and colour each, never colour alone ----------
type Look = { icon: LucideIcon; word: string; text: string; soft: string; spin?: boolean }
const info = { text: "text-info", soft: "bg-info/10" }
export const STATUS: Record<Status, Look> = {
  needs: { icon: CircleAlert, word: "Needs you", text: "text-warning", soft: "bg-warning/10" },
  held: { icon: Timer, word: "Approved", ...info },
  scheduled: { icon: Clock, word: "Scheduled", ...info },
  running: { icon: Loader2, word: "Running", ...info, spin: true },
  done: { icon: CircleCheck, word: "Done", text: "text-success", soft: "bg-success/10" },
  failed: { icon: CircleX, word: "Didn't work", text: "text-destructive", soft: "bg-destructive/10" },
  declined: { icon: CircleSlash, word: "Declined", text: "text-muted-foreground", soft: "bg-muted" },
  cancelled: { icon: CircleSlash, word: "Cancelled", text: "text-muted-foreground", soft: "bg-muted" },
}
export const statusWord = (s: Status) => STATUS[s].word
export function StatusMark({ s, className }: { s: Status; className?: string }) {
  const { icon: Icon, text, word, spin } = STATUS[s]
  return <Icon className={cn("size-4 shrink-0", text, spin && "animate-spin", className)} aria-label={word} />
}
export function StatusPill({ s, label }: { s: Status; label?: string }) {
  const { icon: Icon, text, soft, word, spin } = STATUS[s]
  return <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap", text, soft)}><Icon className={cn("size-3.5", spin && "animate-spin")} />{label ?? word}</span>
}

// ---------- who and where ----------
/** "main AI", "AI agent", "browser agent", "automation", "app". */
/** Care is its own word: no kind after its name. */
export const byWord = (b: By) => ({ chief: "main AI", agent: "AI agent", browser: "browser agent", automation: "automation", app: "app", care: "" })[b.kind]
export function ByFace({ by, size = 24 }: { by: By; size?: number }) {
  if (by.kind === "chief") return <Face m={LEAD} size={size} />
  // an app shows its crew; anyone else their own face, its kind in the silhouette
  if (by.kind === "app" || by.kind === "care") return <Group crew={(by.crew?.length ? by.crew : [by.id ?? by.name]).map(id => ({ id, name: id }) as Member)} size={size} />
  // its crew member when given, so its face matches everywhere else in the app
  return <Face m={{ id: by.crew?.[0] ?? by.id ?? by.name, name: by.name, kind: by.kind === "browser" ? "browser" : by.kind === "automation" ? "flow" : "ai" }} size={size} />
}
export const AppIcon = ({ src, size = 16, className }: { src: string | null | undefined; size?: number; className?: string }) =>
  src ? <img src={src} alt="" width={size} height={size} className={cn("shrink-0 rounded-[4px] object-contain", className)} /> : null
/** A chat's title, from Chief's list of chats. */
export function useChatTitle(id: string | null | undefined) {
  const q = useApi<{ id: string; title: string }[]>("chief/threads", { enabled: !!id })
  return id ? q.data?.find(t => t.id === id)?.title : undefined
}
/** Where something came from, in words: your chat "Quote for Ravi", or a source line, or nothing. */
export function useOrigin(chat: string | null | undefined, source?: string | null) {
  const title = useChatTitle(chat)
  return chat ? `your chat${title ? ` “${title}”` : ""}` : source ?? null
}

/** The top of every card: who asks, what kind of agent, where from and when; the status on the right. */
export function CardHead({ by, origin, at, s, pill }: { by: By; origin: string | null; at: string; s: Status; pill?: string }) {
  return (
    <div className="flex items-start gap-2.5">
      <ByFace by={by} size={30} />
      <div className="min-w-0 flex-1 leading-tight">
        <p className="text-sm"><span className="font-medium">{by.name}</span> {byWord(by) && <span className="text-muted-foreground">· {byWord(by)}</span>}</p>
        <p className="mt-0.5 text-xs text-muted-foreground">{origin ? `From ${origin} · ` : ""}{ago(at)}</p>
      </div>
      <StatusPill s={s} label={pill} />
    </div>
  )
}
/** The kind of request with the app it acts in: "[logo] GMAIL · SEND EMAIL". */
export function KindLine({ icon, app, label, face }: { icon?: string | null; app?: string | null; label?: string | null; face?: ReactNode }) {
  if (!app && !label) return null
  return <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">{face ?? <AppIcon src={icon} size={16} />}<span className="truncate">{[app, label].filter(Boolean).join(" · ")}</span></p>
}
export const Purpose = ({ text }: { text: string | null | undefined }) => text ? <p className="text-sm"><span className="text-muted-foreground">For: </span>{text}</p> : null
export function Facts({ facts }: { facts: { label: string; value: string }[] }) {
  if (!facts.length) return null
  return <dl className="grid grid-cols-[minmax(0,max-content)_minmax(8rem,1fr)] gap-x-3 gap-y-1 rounded-lg border p-3 text-sm">{facts.map((f, i) => <div key={i} className="contents"><dt className="min-w-0 break-words text-muted-foreground">{f.label}</dt><dd className="min-w-0 break-words">{f.value}</dd></div>)}</dl>
}

/** The task's state in a few words, for a row's second line. */
export const phrase = (t: Task) => ({
  needs: `asked ${ago(t.createdAt)}`, held: "starts in a moment", running: "running now", scheduled: t.runAt ? `runs ${when(t.runAt)}` : "scheduled",
  done: `done ${when(t.doneAt || t.createdAt)}`, failed: `didn't work, ${when(t.doneAt || t.createdAt)}`,
  declined: `declined ${when(t.settledAt || t.createdAt)}`, cancelled: `cancelled ${when(t.settledAt || t.createdAt)}`,
})[t.status]
/** What kind of task, in words: the action's name ("Send Email"), or "Later ask". */
export const taskKind = (t: Task) => t.kind === "ask" ? "Later ask" : t.action ?? "Action"

// ---------- the task card ----------

/** HTML from an app (an email body) as the text a person reads. */
export const plain = (v: string) => /<[a-z!/][^>]*>/i.test(v) ? new DOMParser().parseFromString(v.replace(/<br\s*\/?>/gi, "\n").replace(/<\/p>/gi, "\n\n"), "text/html").body.textContent?.trim() ?? v : v
const LONG = /body|message|text|content|description|note|html/i
const FIRST = ["to", "cc", "bcc", "subject", "channel", "title", "name"]
const order = (fields: Task["fields"]) => [...fields].sort((a, b) => (FIRST.indexOf(a.key) + 1 || 99) - (FIRST.indexOf(b.key) + 1 || 99))

/** Text clamped to 6 lines with Show all whenever it is cut, measured on screen (scrollHeight against clientHeight, again on
 *  every resize), so a narrow phone that wraps short lines past 6 still gets the button (manager's hold, 22 Nov). */
export function Clamped({ text, full, setFull }: { text: string; full: boolean; setFull: (v: boolean) => void }) {
  const ref = useRef<HTMLParagraphElement>(null), [cut, setCut] = useState(false)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || full) { setCut(false); return }
    const check = () => setCut(el.scrollHeight > el.clientHeight + 1)
    check()
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(check)
    ro?.observe(el)
    return () => ro?.disconnect()
  }, [text, full])
  return <>
    <p ref={ref} className={cn("break-words whitespace-pre-wrap", !full && "line-clamp-6")}>{text}</p>
    {!full && cut && <button className="mt-1 text-xs underline" onClick={() => setFull(true)}>Show all</button>}
  </>
}

/** A send as the person will read it: To and Subject as lines, then its text; other short fields under it. Shared with
 *  Needs you's own card. */
export function MessageView({ m, rest = [], full, setFull }: { m: { to?: string; subject?: string; text: string }; rest?: { key: string; label: string; value: string }[]; full: boolean; setFull: (v: boolean) => void }) {
  const lines = [...(m.to ? [{ key: "to", label: "To", value: m.to }] : []), ...(m.subject ? [{ key: "subject", label: "Subject", value: m.subject }] : []), ...rest]
  return (
    <div className="rounded-lg border text-sm">
      {lines.length > 0 && <dl className="grid grid-cols-[minmax(0,max-content)_minmax(8rem,1fr)] gap-x-3 gap-y-1 border-b p-3">{lines.map(f => (
        <div key={f.key} className="contents"><dt className="min-w-0 break-words text-muted-foreground">{f.label}</dt><dd className="min-w-0 break-words">{f.value}</dd></div>))}</dl>}
      <div className="p-3">
        <Clamped text={m.text} full={full} setFull={setFull} />
      </div>
    </div>
  )
}

/** What the action will send or change, as it will look: short fields as lines, the long one (an email body) as a block. */
function Preview({ t, editing, draft, setDraft }: { t: Task; editing: boolean; draft: Record<string, string>; setDraft: (f: (d: Record<string, string>) => Record<string, string>) => void }) {
  const [full, setFull] = useState(false)
  const m = t.message
  // a send shows as its message: the fields it is made of become To, Subject and its text; ids and modes stay off the card
  const fields = order(t.fields).filter(f => !m || (!m.parts.includes(f.key) && !m.hidden.includes(f.key))), long = fields.filter(f => LONG.test(f.key) || f.value.length > 120), short = fields.filter(f => !long.includes(f))
  if (m && editing) return (
    <div className="flex flex-col gap-2">{m.parts.map(k => t.fields.find(f => f.key === k)!).filter(Boolean).map(f => {
      const body = f.key === m.parts[m.parts.length - 1] // parts are to, subject, then the text
      return (
        <label key={f.key} className="flex flex-col gap-1 text-xs text-muted-foreground">{body ? "Message" : f.label}
          {body
            ? <Textarea className="text-sm text-foreground" rows={6} value={draft[f.key] ?? plain(f.value)} onChange={e => setDraft(d => ({ ...d, [f.key]: e.target.value }))} />
            : <Input className="text-sm text-foreground" value={draft[f.key] ?? f.value} onChange={e => setDraft(d => ({ ...d, [f.key]: e.target.value }))} />}
        </label>)
    })}</div>
  )
  if (m) return <MessageView m={m} rest={short} full={full} setFull={setFull} />
  if (editing) return (
    <div className="flex flex-col gap-2">{fields.map(f => (
      <label key={f.key} className="flex flex-col gap-1 text-xs text-muted-foreground">{f.label}
        {long.includes(f)
          ? <Textarea className="text-sm text-foreground" rows={5} value={draft[f.key] ?? f.value} onChange={e => setDraft(d => ({ ...d, [f.key]: e.target.value }))} />
          : <Input className="text-sm text-foreground" value={draft[f.key] ?? f.value} onChange={e => setDraft(d => ({ ...d, [f.key]: e.target.value }))} />}
      </label>))}
    </div>
  )
  if (!fields.length) return null
  return (
    <div className="rounded-lg border text-sm">
      {short.length > 0 && <dl className="grid grid-cols-[minmax(0,max-content)_minmax(8rem,1fr)] gap-x-3 gap-y-1 p-3">{short.map(f => (
        <div key={f.key} className="contents"><dt className="min-w-0 break-words text-muted-foreground">{f.label}</dt><dd className="min-w-0 break-words">{f.value}</dd></div>))}</dl>}
      {long.map(f => {
        const text = plain(f.value)
        return (
          <div key={f.key} className={cn("p-3", short.length > 0 && "border-t")}>
            <Clamped text={text} full={full} setFull={setFull} />
          </div>
        )
      })}
    </div>
  )
}

/** Seconds left in the undo window, ticking. */
function useLeft(until: string | null, on: boolean) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => { if (!on) return; const i = setInterval(() => setNow(Date.now()), 250); return () => clearInterval(i) }, [on])
  const left = until ? Math.max(0, +new Date(until) - now) : 0
  useEffect(() => { if (on && left === 0) { const t = setTimeout(() => refresh("tasks", "activity", "needs"), 800); return () => clearTimeout(t) } }, [on, left])
  return left
}

const toLocalInput = (iso: string) => { const d = new Date(iso); return new Date(+d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16) }
export const askChief = (t: Task) => go(`/chief/new?draft=${encodeURIComponent(`The task "${t.title}" didn't work${t.result ? `: ${t.result.slice(0, 300).replace(/[.\s]+$/, "")}` : ""}. Can you sort it out?`)}`)

/**
 * One task, in every state: who asked and from where, what it is and what for, why it waits, the buttons for now, and
 * what happened. `say` sends a message in the chat the card sits in (the chat's own path to Chief); without it, a note
 * for Chief opens a new chat with it. `inPanel`: inside a task's detail, whose header already says who, what
 * and the title, and whose danger button cancels: the card keeps the content, the state and the actions.
 */
/** `onEditing`: told while the card is being changed or declined, so a group card (stage 8 B) holds Approve all meanwhile. */
export function TaskCard({ task: t, compact, say, inPanel, onEditing }: { task: Task; compact?: boolean; say?: (text: string) => void; inPanel?: boolean; onEditing?: (on: boolean) => void }) {
  const [editing, setEditing] = useState(false), [draft, setDraft] = useState<Record<string, string>>({})
  const [declining, setDeclining] = useState(false), [note, setNote] = useState("")
  useEffect(() => { onEditing?.(editing || declining) }, [editing, declining]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onEditing?.(false), []) // eslint-disable-line react-hooks/exhaustive-deps -- a card gone mid-change holds nothing
  const [moving, setMoving] = useState(false), [at, setAt] = useState("")
  const [busy, setBusy] = useState<string>(), [error, setError] = useState<string>()
  const left = useLeft(t.status === "held" ? t.runAt : null, t.status === "held")
  const origin = useOrigin(t.chat)

  /** A task's own action (undo, run now, cancel…), or its answer, which goes through Needs you like every yes. */
  async function act(what: string, body: unknown = {}) {
    setBusy(what); setError(undefined)
    const answer = what === "approve" || what === "decline"
    try { await api(answer ? `needs/${t.needId}/answer` : `tasks/${t.id}/${what}`, { body: answer ? { choice: what, ...(body as object) } : body }); setEditing(false); setMoving(false); setDeclining(false); return true }
    catch (err) { setError((err as Error).message); return false }
    finally { setBusy(undefined); refresh("tasks", "activity", "needs") }
  }
  // A decline's reason (P131, 27 Nov): from an AI agent, it becomes a lesson in its memory (Agents' feedback, only the
  // person's words); in Captain's own chat it goes there as what to do instead (`say`). Anywhere else it is kept with the
  // answer (Activity) and never prefills a Captain message: the apps tester found four unsent drafts, each a paid turn if sent.
  const teaches = t.requester?.kind === "agent" && !!t.requester.id && !!t.needId
  async function decline() {
    const text = note.trim()
    if (!(await act("decline", { note: text })) || !text) return
    if (teaches) void api(`agents/${t.requester!.id}/feedback`, { body: { need: t.needId, reason: text } }).then(() => toast("It will remember why.")).catch(() => {})
    else if (say) say(`I declined "${t.title}". ${text}`)
  }
  const later = t.status === "needs" && t.runAt && +new Date(t.runAt) > Date.now()
  // a send's card reads Send, Change and Not now (step 8 canvas K2, D356); other yeses keep Approve and Decline
  const send = t.approve === "Send", no = send ? "Not now" : "Decline"
  const btn = (what: string, label: string, variant: "default" | "outline" | "ghost" = "outline", body?: unknown) =>
    <Button size="sm" variant={variant} disabled={!!busy} onClick={() => act(what, body)}>{busy === what ? "Working…" : label}</Button>

  return (
    <Card>
      <CardContent className="flex flex-col gap-4">
        {!inPanel && <>
          <CardHead by={t.requester ?? CHIEF_BY} origin={origin} at={t.createdAt} s={t.status} />
          <KindLine icon={t.icon} app={t.app ?? (t.kind === "ask" ? CHIEF : null)} label={taskKind(t)} face={t.kind === "ask" ? <Face m={LEAD} size={16} /> : undefined} />
          <p className="text-base font-medium">{t.title}</p>
          <Purpose text={t.purpose} />
        </>}
        {t.from && <p className="text-sm text-muted-foreground">From <span className="font-medium text-foreground">{t.from}</span></p>}
        {t.kind === "ask" && t.ask && <p className="rounded-lg border p-3 text-sm whitespace-pre-wrap">{t.ask}</p>}
        <Preview t={t} editing={editing} draft={draft} setDraft={setDraft} />
        {!editing && !!t.extra?.length && <dl className="grid grid-cols-[minmax(0,max-content)_minmax(8rem,1fr)] gap-x-3 gap-y-1 rounded-lg border p-3 text-sm">{t.extra.map((f, i) => <div key={i} className="contents"><dt className="text-muted-foreground">{f.label}</dt><dd className="min-w-0 break-words whitespace-pre-wrap">{f.value}</dd></div>)}</dl>}
        {later && <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Clock className="size-3.5 shrink-0" />Runs {when(t.runAt!)} once approved</p>}
        {t.status === "held" && <div className="flex flex-col gap-1.5"><p className="text-sm">Starts in {Math.ceil(left / 1000)}s</p><Progress value={100 - left / (HOLD_SECONDS * 10)} className="h-1" /></div>}
        {t.status === "scheduled" && t.runAt && <p className="flex items-center gap-1.5 text-sm text-info"><Clock className="size-4" />Runs {when(t.runAt)}</p>}
        {t.status === "running" && <p className="flex items-center gap-2 text-sm text-info"><Loader2 className="size-4 animate-spin" />Running…</p>}
        {t.status === "done" && t.kind === "ask" && t.result && <div className="rounded-lg bg-muted/40 p-3 text-sm"><Rich content={t.result} act={() => {}} live={() => false} /></div>}
        {t.status === "done" && t.kind === "action" && <p className="flex items-center gap-1.5 text-sm text-success"><CircleCheck className="size-4" />Done {when(t.doneAt || t.createdAt)}</p>}
        {t.status === "failed" && <div className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive"><p className="flex items-center gap-1.5 font-medium"><CircleX className="size-4" />It didn't work</p><p className="mt-1">{t.result || "No reason given"}</p></div>}
        {t.status === "declined" && <p className="text-sm text-muted-foreground">Declined {when(t.settledAt || t.createdAt)}</p>}
        {t.status === "cancelled" && <p className="text-sm text-muted-foreground">Cancelled {when(t.settledAt || t.createdAt)}</p>}
        {declining && <label className="flex flex-col gap-1 text-xs text-muted-foreground">{teaches ? "Why? It will remember (optional)" : say ? `What should ${CHIEF} do instead? (optional)` : "Why? (optional)"}
          <Textarea className="text-sm text-foreground" rows={2} value={note} onChange={e => setNote(e.target.value)} placeholder={teaches || !say ? "Not to clients on a Friday" : "Send it to the team address instead"} autoFocus /></label>}
        {moving && <div className="flex flex-wrap items-center gap-2"><Input type="datetime-local" className="w-auto text-sm" value={at || (t.runAt ? toLocalInput(t.runAt) : "")} onChange={e => setAt(e.target.value)} aria-label="New time" />
          <Button size="sm" disabled={!at || !!busy} onClick={() => act("time", { at: new Date(at).toISOString() })}>Save time</Button><Button size="sm" variant="outline" onClick={() => setMoving(false)}>Keep it</Button></div>}
        {error && <p className="text-sm text-destructive">{error}</p>}
      </CardContent>
      {t.status === "needs" && declining && (
        <CardFooter className="flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={!!busy} onClick={decline}>{busy === "decline" ? "Working…" : note.trim() && say && !teaches ? `${no} and tell ${CHIEF}` : no}</Button>
          <Button size="sm" variant="outline" disabled={!!busy} onClick={() => setDeclining(false)}>Keep it</Button>
        </CardFooter>
      )}
      {t.status === "needs" && !declining && (
        <CardFooter className="flex-wrap gap-2">
          {btn("approve", editing ? (send ? "Send with changes" : "Approve with changes") : later ? `${t.approve}, ${when(t.runAt!)}` : t.approve, "default", editing ? { fields: draft } : {})}
          {t.fields.length > 0 && <Button size="sm" variant="outline" disabled={!!busy} onClick={() => { setEditing(e => !e); setDraft({}) }}>{editing ? "Undo changes" : "Change"}</Button>}
          <Button size="sm" variant="outline" disabled={!!busy} onClick={() => { setDeclining(true); setEditing(false) }}>{no}</Button>
        </CardFooter>
      )}
      {t.status === "held" && <CardFooter>{btn("undo", "Undo")}</CardFooter>}
      {t.status === "scheduled" && !moving && <CardFooter className="flex-wrap gap-2">{btn("run-now", "Run now")}<Button size="sm" variant="outline" onClick={() => setMoving(true)}>Change time</Button>{!inPanel && btn("cancel", "Cancel")}</CardFooter>}
      {t.status === "failed" && <CardFooter className="flex-wrap gap-2">{btn("retry", "Try again", "default")}<Button size="sm" variant="outline" onClick={() => askChief(t)}>Ask {CHIEF}</Button></CardFooter>}
      {t.status === "done" && t.link && <CardFooter><Button asChild size="sm" variant="outline"><a href={t.link} target="_blank" rel="noreferrer">Open in {t.app}<ExternalLink /></a></Button></CardFooter>}
      {compact && !["needs", "held"].includes(t.status) && <CardFooter><Button size="sm" variant="outline" onClick={() => go(`/tasks/${t.id}`)}>See the task</Button></CardFooter>}
    </Card>
  )
}

/** An empty screen: one big, quiet line in the middle ("too verbose"). */
export const Dormant = ({ text }: { text: string }) =>
  <div className="grid min-h-[45vh] place-items-center px-4"><p className="text-center text-2xl font-medium text-balance text-muted-foreground/60">{text}</p></div>
