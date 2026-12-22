// Captain on Home: the box that tops Home (`HomeComposer`) and the one line under it about Captain's latest chat
// (`ThreadLine`, a Home block in slot top). Enter sends through `startChief`, so the person lands in Captain's chat with
// the message already sent; starters and playbooks fill the box through `fillComposer` and send nothing.
import { useEffect, useRef, useState } from "react"
import { Bot, Globe, LayoutGrid, Paperclip, Repeat } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Face, LEAD, type Mood } from "@/face"
import { useApi } from "@/lib/api"
import { CHIEF } from "@/lib/product"
import { go } from "@/lib/router"
import { prefetchChat } from "./prefetch"
import { cn } from "@/lib/utils"
import { KIND_WORD, TEMPLATES, message, type Kind, type Template } from "@/features/templates/list"
import { Composer, messageFor, uploadVoice, useAttachments } from "./composer"
import { onFillComposer, startChief } from "./start"

type Thread = { id: string; title: string | null; at: string }
type Msg = { role: string; content: string; at?: string }
type OpenNeed = { id: string; status: string; chat: string | null; title: string }

/** True while the workspace is out of credits (Settings' meter, the same read the shell makes). */
export const useOut = () => useApi<{ out?: boolean }>("settings/meter", { every: 15_000 }).data?.out === true

const WORKING_FOR = 5 * 60_000 // a question older than this with no answer is not "working" any more
const LIVE_FOR = 24 * 60 * 60_000 // a chat older than this is not shown as the live thread

/** Captain's latest chat and where it stands: working (your message waits for its answer), waits on you (a Needs you
 *  item from that chat is open), or replied. null when there is no chat, or the latest is old and settled. */
export function useLatestThread() {
  const threads = useApi<Thread[]>("chief/threads", { every: 20_000 }).data
  const t = threads?.length ? [...threads].sort((a, b) => b.at.localeCompare(a.at))[0] : undefined
  const [fast, setFast] = useState(false)
  const hist = useApi<{ messages: Msg[] }>(`chief/threads/${t?.id}`, { enabled: !!t, every: fast ? 5_000 : 30_000 }).data
  const needs = useApi<OpenNeed[]>("needs", { every: 10_000 }).data
  const msgs = (hist?.messages ?? []).filter(m => m.role === "user" || m.role === "assistant")
  const last = msgs.at(-1)
  const lastAt = last?.at ?? t?.at
  const age = lastAt ? Date.now() - new Date(lastAt).getTime() : Infinity
  const waits = !!t && !!needs?.some(n => n.status === "open" && n.chat === t.id)
  const working = last?.role === "user" && age < WORKING_FOR
  useEffect(() => setFast(working), [working])
  if (!t || !hist) return null
  const title = t.title || (msgs.find(m => m.role === "user")?.content ?? "").split("\n")[0].slice(0, 80) || "Your chat"
  const state = waits ? "waits" : working ? "working" : last?.role === "assistant" ? "replied" : "asked"
  if (!waits && !working && age > LIVE_FOR) return null
  return { id: t.id, title, state, reply: last?.role === "assistant" ? snippet(last.content) : "" } as const
}

/** An answer's first line, without widgets or markdown marks. */
const snippet = (s: string) => s.replace(/```[\s\S]*?```/g, " ").replace(/[*_#>`]/g, "").split("\n").map(l => l.trim()).find(Boolean)?.slice(0, 140) ?? ""

/** Home, slot top: one line about Captain's latest chat, with the way back to it. Nothing at 0 credits or with no live chat. */
export function ThreadLine() {
  const t = useLatestThread(), out = useOut()
  if (!t || out) return null
  const [lead, rest] = t.state === "working" ? [`${CHIEF} is working on`, t.title]
    : t.state === "waits" ? [`${CHIEF} waits on you:`, t.title]
    : t.state === "replied" ? [`${CHIEF} replied:`, t.reply || t.title]
    : ["Your last chat:", t.title]
  const mood: Mood = t.state === "working" ? "busy" : ""
  return (
    <div className="flex items-center gap-2.5 px-1 text-sm">
      <Face m={LEAD} size={22} mood={mood} />
      <span className="min-w-0 flex-1 truncate">{lead} <span className={t.state === "waits" ? "text-warning" : "text-muted-foreground"}>{rest}</span></span>
      <button onClick={() => go(`/chief/${t.id}`)} onPointerEnter={() => prefetchChat(t.id)} onFocus={() => prefetchChat(t.id)} onPointerDown={() => prefetchChat(t.id)} className="shrink-0 text-sm text-muted-foreground underline underline-offset-[3px] hover:text-foreground">
        <span className="md:hidden">Open</span><span className="hidden md:inline">Open chat</span>
      </button>
    </div>
  )
}

const KIND_ICON: Partial<Record<Kind, typeof Bot>> = { app: LayoutGrid, normal: Bot, browser: Globe, automation: Repeat }
const article = (w: string) => (/^[aeiou]/i.test(w) ? "An " : "A ") + w
/** Up to four playbooks for the ideas list: an app, two AI agents, a browser agent (an automation fills any gap). */
function pickIdeas(): Template[] {
  const want: Kind[] = ["app", "normal", "normal", "browser"], out: Template[] = []
  for (const k of want) { const t = TEMPLATES.find(x => x.kind === k && !out.includes(x)); if (t) out.push(t) }
  for (const t of TEMPLATES) if (out.length < 4 && t.kind !== "once" && !out.includes(t)) out.push(t)
  return out.slice(0, 4)
}
const IDEAS = pickIdeas()

/** Home's box, Captain's own `Composer` (type, talk, attach) with Captain's face on its edge. Enter opens Captain's chat
 *  with the message sent. A file dropped anywhere on the page lands here. `ideas`: show playbooks while it is focused and
 *  empty (a full workspace; an empty one has Onboarding's starts under the box instead). At 0 credits it becomes the way
 *  out: Upgrade. */
export function HomeComposer({ ideas }: { ideas?: boolean }) {
  const out = useOut(), thread = useLatestThread()
  const [value, setValue] = useState(""), [focused, setFocused] = useState(false), [dropping, setDropping] = useState(false), [busy, setBusy] = useState(false)
  const files = useAttachments()
  const box = useRef<HTMLDivElement>(null), input = useRef<HTMLTextAreaElement>(null), picker = useRef<HTMLInputElement>(null)
  const add = useRef(files.add)
  add.current = files.add

  // fillComposer(text): a starter or a playbook fills the box, nothing is sent
  useEffect(() => onFillComposer(text => {
    setValue(text)
    requestAnimationFrame(() => { const el = input.current; if (el) { el.focus(); el.setSelectionRange(text.length, text.length) } })
  }), [])

  // A file dropped anywhere on Home lands in the box (capture, so the box's own drop handler cannot hide the end of a drag).
  useEffect(() => {
    let depth = 0
    const files = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files")
    const enter = (e: DragEvent) => { if (files(e)) { depth++; setDropping(true) } }
    const over = (e: DragEvent) => { if (files(e)) e.preventDefault() }
    const leave = (e: DragEvent) => { if (files(e) && --depth <= 0) { depth = 0; setDropping(false) } }
    const drop = (e: DragEvent) => {
      if (!files(e)) return
      depth = 0; setDropping(false)
      if (box.current?.contains(e.target as Node)) return // the box takes it itself
      e.preventDefault(); add.current(e.dataTransfer!.files)
    }
    const all = [["dragenter", enter], ["dragover", over], ["dragleave", leave], ["drop", drop]] as const
    for (const [n, f] of all) addEventListener(n, f as EventListener, true)
    return () => { for (const [n, f] of all) removeEventListener(n, f as EventListener, true) }
  }, [])

  function send(said: string, voiceId?: string) {
    const built = messageFor(said, files.items, voiceId)
    if (!built.message) return
    startChief(built)
  }
  async function voice(file: File, words: string) {
    setBusy(true)
    try {
      send(words, await uploadVoice(file)) // Done already wrote the words into the box (X6)
    } catch (e) { toast.error((e as Error).message) } finally { setBusy(false) }
  }

  const face = (mood: Mood) => <span className="absolute top-0 left-5 z-10 inline-flex md:left-[26px]"><Face m={LEAD} size={48} mood={mood} className="hidden md:inline-flex" /><Face m={LEAD} size={40} mood={mood} className="md:hidden" /></span>

  if (out) return (
    <div className="relative pt-5 md:pt-6">
      {face("sad")}
      <div className="rounded-[20px] border bg-sidebar px-4 pt-7 pb-3 md:px-6 md:pt-8 md:pb-4">
        <div className="flex items-center gap-4">
          <p className="min-h-12 flex-1 text-lg leading-snug tracking-tight text-muted-foreground md:min-h-0 md:text-xl">{CHIEF} is paused. You are out of credits.</p>
          <Button size="lg" className="hidden md:inline-flex" onClick={() => go("/settings/upgrade")}>Upgrade</Button>
        </div>
        <Button size="lg" className="mt-3 w-full md:hidden" onClick={() => go("/settings/upgrade")}>Upgrade</Button>
      </div>
    </div>
  )

  const showIdeas = ideas && focused && !value.trim() && !files.items.length && !dropping
  return (
    <div ref={box} className="relative pt-5 md:pt-6">
      {face(thread?.state === "working" ? "busy" : "")}
      <input ref={picker} type="file" multiple accept="audio/*,image/*,video/*,.pdf,.csv,.tsv,.txt,.md,.json,.doc,.docx,.xls,.xlsx,.ppt,.pptx" className="hidden" onChange={e => { files.add(e.target.files); e.target.value = "" }} />
      <Composer home value={value} onChange={setValue} onSend={t => send(t)} onVoice={voice} busy={busy} files={files} dropping={dropping}
        placeholder={`Ask ${CHIEF} for anything`} inputRef={input} onFocusChange={setFocused}
        tools={<Button type="button" size="icon" variant="ghost" className="size-9 rounded-full text-muted-foreground" aria-label="Attach a file" title="Attach a file" onClick={() => picker.current?.click()}><Paperclip /></Button>} />
      {showIdeas && (
        <div className="mt-2 overflow-hidden rounded-[14px] border bg-background">
          <div className="px-4 pt-2.5 pb-1 text-xs text-muted-foreground">Try one</div>
          {IDEAS.map((t, i) => {
            const Icon = KIND_ICON[t.kind] ?? Bot
            return (
              // mousedown keeps the box focused, so the tap lands before the list closes
              <button key={t.key} type="button" onMouseDown={e => e.preventDefault()} onClick={() => setValue(message(t))}
                className={cn("flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-muted/60", i && "border-t")}>
                <span className="grid size-[30px] shrink-0 place-items-center rounded-lg bg-muted"><Icon className="size-4" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{t.title}</span>
                  <span className="block truncate text-xs text-muted-foreground">{article(KIND_WORD[t.kind])}{t.apps.length ? ` · ${t.apps.map(a => a.name).join(", ")}` : " · No app needed"}</span>
                </span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
