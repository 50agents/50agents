// Chief's chat box and its pieces, exported for any screen that talks to Chief (Onboarding's welcome, D200):
// `Composer` (the box), `useAttachments` (files picked, dropped or pasted), `useRecorder` (a voice note with its words), `uploadFile`,
// `messageFor` (the message and file ids for /api/chief/send) and `FileChip`.
// CSV and text files under 100 KB go inside the message, so any model reads them; every other file is uploaded to
// /api/files and goes to viaSocket as an attachment.
import { useEffect, useRef, useState, type ReactNode, type Ref } from "react"
import { ArrowUp, FileText, Loader2, Mic, Pause, Square, Trash2, X } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { CHIEF } from "@/lib/product"
import { cn } from "@/lib/utils"
import { clock, liveWords, SpeechRec, type Recognition } from "./voice/speech"
import { addWords } from "./voice/reducer"
import { needsWords } from "./voice/file"
import { useVoiceBox } from "./voice/use-voice-box"

export { liveWords }

export type Attached = { key: string; name: string; status: "uploading" | "ready"; id?: string; text?: string }

const INLINE = /\.(csv|tsv|txt|md|json)$/i
const MAX_INLINE = 100_000
const MAX_UPLOAD = 25 * 1024 * 1024
/** A voice note's line: names the recording, so the bubble can play it back; what was said follows it. */
export const voiceLabel = (id: string) => `[Voice note: ${id}]`
export const fileLabel = (name: string) => `[Attached file: ${name}]`

/** Uploads one file to /api/files; resolves to its id, or throws with a line people read. */
export async function uploadFile(file: File): Promise<{ id: string; name: string; kind: string }> {
  const fd = new FormData()
  fd.append("file", file)
  const r = await fetch("/api/files", { method: "POST", body: fd })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.error || `${file.name} was not uploaded.`)
  return j
}

const uploaded = new WeakMap<File, string>()
/** Uploads a recording once: the words are written out from it at Done, and the send reuses the same file id. */
export async function uploadVoice(file: File): Promise<string> {
  const known = uploaded.get(file)
  if (known) return known
  const { id } = await uploadFile(file)
  uploaded.set(file, id)
  return id
}
/** The files waiting in a chat box: text ones read here, the rest uploading or uploaded. */
export function useAttachments() {
  const [items, setItems] = useState<Attached[]>([])
  async function add(list: FileList | File[] | null) {
    for (const f of Array.from(list ?? [])) {
      const key = crypto.randomUUID()
      if (INLINE.test(f.name) && f.size <= MAX_INLINE) { const text = await f.text(); setItems(xs => [...xs, { key, name: f.name, status: "ready", text }]); continue }
      if (f.size > MAX_UPLOAD) { toast.error(`${f.name} is over 25 MB.`); continue }
      setItems(xs => [...xs, { key, name: f.name, status: "uploading" }])
      uploadFile(f).then(
        u => setItems(xs => xs.map(x => (x.key === key ? { ...x, status: "ready", id: u.id } : x))),
        e => { setItems(xs => xs.filter(x => x.key !== key)); toast.error((e as Error).message) },
      )
    }
  }
  return { items, add, remove: (key: string) => setItems(xs => xs.filter(x => x.key !== key)), clear: () => setItems([]), ready: items.every(x => x.status === "ready"),
    /** Puts files back in the box (a stopped message, Stop). */
    restore: (xs: Attached[]) => setItems(xs) }
}

/** What goes to /api/chief/send: the words, text files inline, a line naming each uploaded file (so the chat shows a chip after a reload), and the ids. */
export function messageFor(said: string, items: Attached[], voiceId?: string): { message: string; files: string[] } {
  const parts = [voiceId ? voiceLabel(voiceId) : "", said.trim(), ...items.map(x => (x.text !== undefined ? `\`\`\`file ${x.name}\n${x.text.trimEnd()}\n\`\`\`` : fileLabel(x.name)))]
  return { message: parts.filter(Boolean).join("\n\n"), files: [...(voiceId ? [voiceId] : []), ...items.flatMap(x => (x.id ? [x.id] : []))] }
}

export const FileChip = ({ name, busy, voice, onRemove }: { name: string; busy?: boolean; voice?: boolean; onRemove?: () => void }) => (
  <span className="flex max-w-56 items-center gap-1.5 rounded-lg border bg-background px-2.5 py-1.5 text-xs">
    {busy ? <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" /> : voice ? <Mic className="size-3.5 shrink-0 text-muted-foreground" /> : <FileText className="size-3.5 shrink-0 text-muted-foreground" />}
    <span className="truncate">{name}</span>
    {onRemove && <button type="button" onClick={onRemove} aria-label={`Remove ${name}`} className="text-muted-foreground hover:text-foreground"><X className="size-3.5" /></button>}
  </span>
)

type Take = { mr: MediaRecorder; stream: MediaStream; chunks: Blob[]; type: string; ac: AudioContext; raf: number; rec: Recognition | null; from: number; before: number }

/**
 * The voice recorder ("like a recorder, not push to talk", with a transcript): tap the mic to start, a timer,
 * a level meter and the words as they are spoken; pause or stop; then review: play it back, fix the words, Delete or Send.
 * Nothing sends until Send. Records audio/webm, or audio/mp4 where the browser has no webm (Safari).
 */
export function useRecorder(onSend: (file: File, words: string) => void, disabled?: boolean) {
  const [state, setState] = useState<"idle" | "recording" | "paused" | "review">("idle")
  const [, tick] = useState(0)
  const [level, setLevel] = useState(0)
  const [words, setWords] = useState("")
  const [interim, setInterim] = useState("")
  const [review, setReview] = useState<{ file: File; url: string } | null>(null)
  const take = useRef<Take | null>(null)
  const status = useRef(state)
  status.current = state
  const heard = useRef("")

  useEffect(() => {
    if (state !== "recording") return
    const t = setInterval(() => tick(n => n + 1), 250)
    return () => clearInterval(t)
  }, [state])
  useEffect(() => () => { end(); if (review) URL.revokeObjectURL(review.url) }, []) // eslint-disable-line react-hooks/exhaustive-deps

  function listen(t: Take) {
    if (!SpeechRec) return
    const rec = new SpeechRec()
    rec.continuous = true; rec.interimResults = true; rec.lang = navigator.language || "en-US"
    rec.onresult = e => {
      let now = ""
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i]
        if (r.isFinal) heard.current = `${heard.current} ${r[0].transcript}`.trim()
        else now += r[0].transcript
      }
      setWords(heard.current); setInterim(now)
    }
    rec.onend = () => { if (status.current === "recording" && take.current === t) try { rec.start() } catch { /* already running */ } } // Chrome stops after a silence
    rec.onerror = () => {}
    try { rec.start() } catch { /* not allowed: the recording goes on without words */ }
    t.rec = rec
  }

  async function start() {
    if (disabled || take.current) return
    let stream: MediaStream
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }) } catch { return void toast.error("Allow the microphone to record a voice note.") }
    const type = MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : "audio/mp4"
    const mr = new MediaRecorder(stream, { mimeType: type })
    const chunks: Blob[] = []
    mr.ondataavailable = ev => { if (ev.data.size) chunks.push(ev.data) }
    // the level meter: how loud the microphone is, many times a second
    const ac = new AudioContext(), an = ac.createAnalyser()
    ac.createMediaStreamSource(stream).connect(an)
    const buf = new Uint8Array(an.fftSize)
    const t: Take = { mr, stream, chunks, type, ac, raf: 0, rec: null, from: Date.now(), before: 0 }
    const meter = () => {
      an.getByteTimeDomainData(buf)
      let sum = 0
      for (const v of buf) sum += ((v - 128) / 128) ** 2
      setLevel(Math.min(1, Math.sqrt(sum / buf.length) * 4))
      t.raf = requestAnimationFrame(meter)
    }
    meter()
    heard.current = ""; setWords(""); setInterim("")
    take.current = t
    mr.start()
    listen(t)
    setState("recording")
  }

  function pause() {
    const t = take.current
    if (!t || t.mr.state !== "recording") return
    t.mr.pause(); t.rec?.stop(); t.before += Date.now() - t.from
    setState("paused")
  }
  function resume() {
    const t = take.current
    if (!t || t.mr.state !== "paused") return
    t.mr.resume(); t.from = Date.now()
    setState("recording")
    status.current = "recording"
    listen(t)
  }
  /** Stops the microphone, the meter and the words; keeps nothing. */
  function end() {
    const t = take.current
    if (!t) return
    take.current = null
    cancelAnimationFrame(t.raf); t.rec?.abort(); t.stream.getTracks().forEach(x => x.stop()); t.ac.close().catch(() => {})
    if (t.mr.state !== "inactive") { t.mr.onstop = null; t.mr.stop() }
  }
  function stop() {
    const t = take.current
    if (!t) return
    const ms = t.before + (t.mr.state === "recording" ? Date.now() - t.from : 0)
    t.mr.onstop = () => {
      if (ms < 700) { setState("idle"); return void toast("That was too short to keep.") }
      const file = new File(t.chunks, `Voice note.${t.type === "audio/webm" ? "webm" : "m4a"}`, { type: t.type })
      setReview({ file, url: URL.createObjectURL(file) })
      setWords(w => `${w} ${interim}`.trim()); setInterim("")
      setState("review")
    }
    take.current = null
    cancelAnimationFrame(t.raf); t.rec?.abort(); t.stream.getTracks().forEach(x => x.stop()); t.ac.close().catch(() => {})
    t.mr.stop()
  }
  function discard() {
    end()
    if (review) URL.revokeObjectURL(review.url)
    setReview(null); setWords(""); setInterim(""); setState("idle")
  }
  function send() {
    if (!review) return
    onSend(review.file, words.trim())
    discard()
  }

  const t = take.current, ms = t ? t.before + (state === "recording" ? Date.now() - t.from : 0) : 0
  const mic = <Button type="button" size="icon" variant="ghost" className="size-9 rounded-full" disabled={disabled} aria-label="Record a voice note" title="Record a voice note" onClick={start}><Mic /></Button>
  const panel = state === "idle" ? null : state === "review" && review ? (
    <div className="flex flex-col gap-2 p-3">
      <audio controls src={review.url} className="w-full" aria-label="Play back your voice note" />
      <Textarea value={words} onChange={e => setWords(e.target.value)} rows={2} aria-label="What you said"
        placeholder={liveWords ? "No words were caught. Type what you said, or send the recording as it is." : "Your browser writes no words as you speak; the recording is sent as it is."}
        className="max-h-48 min-h-14 resize-none text-base md:text-sm" />
      <div className="flex items-center justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={discard}><Trash2 />Delete</Button>
        <Button type="button" size="sm" onClick={send} disabled={disabled}><ArrowUp />Send</Button>
      </div>
    </div>
  ) : (
    <div className="flex flex-col gap-2 p-3" role="status">
      <div className="flex items-center gap-3">
        <span className={cn("size-2.5 shrink-0 rounded-full bg-destructive", state === "recording" && "animate-pulse")} />
        <span className="w-10 text-sm tabular-nums">{clock(ms)}</span>
        <span className="h-1.5 w-24 overflow-hidden rounded-full bg-muted" aria-hidden><span className="block h-full rounded-full bg-foreground transition-[width] duration-75" style={{ width: `${state === "recording" ? Math.round(level * 100) : 0}%` }} /></span>
        <span className="flex-1" />
        {state === "recording"
          ? <Button type="button" variant="outline" size="icon" className="size-8 rounded-full" onClick={pause} aria-label="Pause"><Pause /></Button>
          : <Button type="button" variant="outline" size="icon" className="size-8 rounded-full" onClick={resume} aria-label="Go on recording"><Mic /></Button>}
        <Button type="button" size="sm" onClick={stop}><Square />Stop</Button>
      </div>
      <p className="min-h-5 text-sm">
        {words}{interim && <span className="text-muted-foreground"> {interim}</span>}
        {!words && !interim && <span className="text-muted-foreground">{liveWords ? (state === "paused" ? "Paused." : "Listening…") : "Recording. Your browser writes no words as you speak."}</span>}
      </p>
    </div>
  )
  return { mic, panel, busy: state !== "idle" }
}

export type ComposerProps = {
  value: string
  onChange: (s: string) => void
  /** The words; the files are in `files.items`. */
  onSend: (s: string) => void
  /** A recorded voice note the person sent from the box (Done fills the box, then they send), with the words in the box then (empty when none). */
  onVoice: (file: File, words: string) => void
  busy: boolean
  files: ReturnType<typeof useAttachments>
  placeholder?: string
  /** Buttons left of the mic (Chief puts its + menu here). */
  tools?: ReactNode
  /** Home's box: bigger words, an ink edge, room on top for Captain's face, "Enter to send" on desktop. */
  home?: boolean
  /** Something is being dragged over the page (Home takes a drop anywhere): the box says where it goes. */
  dropping?: boolean
  inputRef?: Ref<HTMLTextAreaElement>
  onFocusChange?: (focused: boolean) => void
  /** While busy: Send becomes Stop (a square, same place) and Esc in the box stops too ("just like Claude and ChatGPT"). */
  onStop?: () => void
  /** While busy, typed words go here instead (step 5, B2: a new ask while Captain works waits its turn); with words in the box the button is Send again. */
  onQueue?: (s: string) => void
}

/** The chat box: words, files (drop, paste, or `files.add` from a picker), hold to talk, send. */
export function Composer({ value, onChange, onSend, onVoice, busy, files, placeholder, tools, home, dropping, inputRef, onFocusChange, onStop, onQueue }: ComposerProps) {
  // X6: words appear in this box as they are spoken; Done keeps them and the recording sits beside them as a chip. Nothing sends until the person sends.
  // A recording with no words is not sent on its own (P156): the box asks for the words first.
  const [note, setNote] = useState<File | null>(null)
  const typed = useRef(value)
  typed.current = value
  const voice = useVoiceBox({ disabled: busy, onDone: (file, words) => { setNote(file); onChange(addWords(typed.current, words)) } })
  const wordless = needsWords(note, value)
  const queues = busy && !!onQueue && !!value.trim() && files.ready && !note
  const stoppable = busy && !!onStop && !queues
  const can = (!!value.trim() || files.items.length > 0) && files.ready && !busy && !voice.active && !wordless
  const go = () => {
    if (queues) onQueue!(value)
    else if (can && note) { const f = note, said = value.trim(); setNote(null); onChange(""); onVoice(f, said) }
    else if (can) onSend(value)
  }
  return (
    <form className={cn("flex flex-col bg-background", home ? "rounded-[20px] border-[1.5px] border-foreground pt-5 md:pt-6" : "rounded-3xl border focus-within:ring-[3px] focus-within:ring-ring/30", dropping && "border-dashed")}
      onSubmit={e => { e.preventDefault(); go() }}
      onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); e.stopPropagation(); files.add(e.dataTransfer.files) }}>
      {voice.strip}
      <>
        {(files.items.length > 0 || note) && <div className={cn("flex flex-wrap gap-1.5 px-3 pt-3", home && "order-2 px-4 pt-1 md:px-5")}>
          {note && <FileChip name="Voice note" voice onRemove={() => setNote(null)} />}
          {files.items.map(f => <FileChip key={f.key} name={f.name} busy={f.status === "uploading"} onRemove={() => files.remove(f.key)} />)}</div>}
        <Textarea ref={inputRef} value={voice.active ? addWords(value, voice.liveText) : value} readOnly={voice.active} onChange={e => { if (!voice.active) onChange(e.target.value) }} placeholder={dropping ? `Drop it here for ${CHIEF}` : placeholder ?? `Ask ${CHIEF}, or tell it what to do`} rows={2} aria-label={`Message ${CHIEF}`}
          onFocus={() => onFocusChange?.(true)} onBlur={() => onFocusChange?.(false)}
          onPaste={e => { if (e.clipboardData.files.length) { e.preventDefault(); files.add(e.clipboardData.files) } }}
          onKeyDown={e => { if (e.key === "Escape" && stoppable) { e.preventDefault(); return onStop!() } if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); go() } }}
          className={cn("resize-none border-0 bg-transparent shadow-none focus-visible:ring-0 dark:bg-transparent",
            home ? "order-1 max-h-72 min-h-12 px-4 pt-1 pb-1 text-lg leading-snug tracking-tight placeholder:text-muted-foreground/70 md:min-h-16 md:px-5 md:text-[23px] md:leading-[1.3]" : "max-h-60 min-h-16 px-4 pt-3.5 pb-1 text-base")} />
        <div className={cn("order-3 flex items-center gap-1 px-2.5 pb-2.5", home && "md:px-3.5 md:pb-3")}>
          {tools}
          {home && voice.mic}
          <span className="ml-auto" />
          {home && <span className="mr-2 hidden text-xs text-muted-foreground md:inline">Enter to send</span>}
          {!home && voice.mic}
          {stoppable
            // its own key and preventDefault: React would reuse one button, which is a Send again by the time the click's
            // default action runs, and the restored message would go straight back out
            ? <Button key="stop" type="button" size="icon" className={cn("size-9 rounded-full", home && "size-10 rounded-xl")} onClick={e => { e.preventDefault(); onStop!() }} aria-label="Stop" title="Stop (Esc)"><Square className="fill-current" /></Button>
            : <Button key="send" type="submit" size="icon" className={cn("size-9 rounded-full", home && "size-10 rounded-xl")} disabled={!can && !queues} aria-label="Send"><ArrowUp /></Button>}
        </div>
      </>
    </form>
  )
}
