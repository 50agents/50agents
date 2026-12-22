// The voice box (X6, D364; redone after P156): tap the mic, "Starting the microphone…" until the browser gives it, then a strip above the
// box with a live waveform, the time, Cancel and Done, while the words appear in the box itself as they are spoken (like dictating in Claude).
// Done keeps the words in the box and hands over the recording; it never sends. One microphone: the stream, the recorder, the analyser
// (drawn by `Bars`) and the speech recognition all share it.
import { useEffect, useReducer, useRef, useState, type ReactNode } from "react"
import { Loader2, Mic, X } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Bars } from "./bars"
import { voiceFile, pickType } from "./file"
import { clock, liveFailedBefore, markLive, recognitionLang, speechCtor, type Recognition } from "./speech"
import { modelLoadMs, prefetchWhenIdle, preload, writeOutOnDevice } from "./whisper-client"
import { reportVoice, type VoiceReport } from "./report"
import { IDLE, voiceReducer, wordsOf } from "./reducer"

type Take = { mr: MediaRecorder; stream: MediaStream; chunks: Blob[]; ac: AudioContext; rec: Recognition | null; from: number }
const MIN_MS = 700
/** Why the browser's own words stopped, in words a person reads. `no-speech` and `aborted` are ordinary and say nothing. */
/** The recognition errors that mean the browser's own words will not do here (`no-speech` and `aborted` are ordinary). */
const BROKEN = new Set(["not-allowed", "service-not-allowed", "network", "audio-capture", "language-not-supported"])

export type VoiceBoxOptions = {
  /** Done: the recording and its words (the browser's live words, or written out on this device when it caught none). Never empty, never a send. */
  onDone: (file: File, words: string) => void
  disabled?: boolean
}

export function useVoiceBox({ onDone, disabled }: VoiceBoxOptions) {
  const [state, dispatch] = useReducer(voiceReducer, IDLE)
  const [analyser, setAnalyser] = useState<AnalyserNode | null>(null)
  const [, tick] = useState(0)
  const take = useRef<Take | null>(null)
  const session = useRef(0) // a new number at every tap and every Cancel: an answer from an older one is dropped
  const heard = useRef("")
  const recLang = useRef("")
  const anyWords = useRef(false) // the browser has given some words (final or still being heard) in this recording
  const status = useRef(state.kind)
  status.current = state.kind
  const latest = useRef({ onDone })
  latest.current = { onDone }

  useEffect(() => {
    if (state.kind !== "recording" && state.kind !== "finishing") return
    const t = setInterval(() => tick(n => n + 1), 250)
    return () => clearInterval(t)
  }, [state.kind])
  useEffect(() => { prefetchWhenIdle() }, []) // the model is fetched quietly once the page is idle, on a desktop only
  useEffect(() => () => { session.current++; closeTake() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  function closeTake() {
    const t = take.current
    if (!t) return
    take.current = null
    t.rec?.abort(); t.stream.getTracks().forEach(x => x.stop()); t.ac.close().catch(() => {})
    if (t.mr.state !== "inactive") { t.mr.onstop = null; t.mr.stop() }
    setAnalyser(null)
  }

  function listen(t: Take) {
    const Ctor = speechCtor()
    if (!Ctor) return
    const rec = new Ctor()
    rec.continuous = true; rec.interimResults = true; rec.lang = recLang.current = recognitionLang(navigator.languages?.length ? navigator.languages : [navigator.language])
    rec.onresult = e => {
      if (!anyWords.current) markLive(localStorage, true) // the browser's own words work here
      anyWords.current = true
      let now = ""
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i]
        if (r.isFinal) heard.current = `${heard.current} ${r[0].transcript}`.trim()
        else now += r[0].transcript
      }
      dispatch({ type: "heard", words: heard.current, interim: now })
    }
    rec.onend = () => { if (status.current === "recording" && take.current === t) try { rec.start() } catch { /* already running */ } } // Chrome stops after a silence
    rec.onerror = e => { if (e?.error && BROKEN.has(e.error)) { markLive(localStorage, false); preload() } /* the browser's words failed: remember it, get the device ready */
      if (e?.error && e.error !== "no-speech" && e.error !== "aborted") reportVoice({ step: "recognition", code: e.error, lang: rec.lang, loadMs: modelLoadMs() })
      console.info("[voice] speech recognition:", e?.error ?? "error") }
    try { rec.start() } catch { /* not allowed: the recording goes on without words */ }
    t.rec = rec
  }

  async function start() {
    if (disabled || (state.kind !== "idle" && state.kind !== "refused" && state.kind !== "empty")) return
    const mine = ++session.current
    dispatch({ type: "tap" })
    // D385: the 76 MB model is fetched only when the browser's own words will not do: this browser has no speech recognition (see below), or none
    // arrive within 3 s of recording starting, or the recognition fails. Most people are on Chrome, Edge or Safari, and a phone on mobile data
    // should not pull 76 MB for nothing.
    heard.current = ""; anyWords.current = false
    if (!speechCtor() || liveFailedBefore(localStorage)) preload() // no live words here, or they failed here before: the model loads now, while the person speaks
    let stream: MediaStream
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") throw new Error("no microphone")
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    } catch (err) { reportVoice({ step: "mic", code: (err as Error)?.name || "error", message: String((err as Error)?.message ?? "").slice(0, 120) }); if (session.current === mine) dispatch({ type: "denied" }); return }
    if (session.current !== mine) { stream.getTracks().forEach(x => x.stop()); return } // Cancel was tapped while the browser was asking
    let mr: MediaRecorder
    try { const type = pickType(t => MediaRecorder.isTypeSupported(t)); mr = new MediaRecorder(stream, type ? { mimeType: type } : undefined) }
    catch (err) { reportVoice({ step: "recorder", code: (err as Error)?.name || "error", message: String((err as Error)?.message ?? "").slice(0, 120) }); stream.getTracks().forEach(x => x.stop()); if (session.current === mine) dispatch({ type: "denied" }); return }
    const chunks: Blob[] = []
    mr.ondataavailable = ev => { if (ev.data.size) chunks.push(ev.data) }
    const ac = new AudioContext(), an = ac.createAnalyser()
    ac.createMediaStreamSource(stream).connect(an)
    const t: Take = { mr, stream, chunks, ac, rec: null, from: Date.now() }
    heard.current = ""
    take.current = t
    mr.start()
    listen(t)
    setAnalyser(an)
    dispatch({ type: "granted" })
    setTimeout(() => { if (session.current === mine && status.current === "recording" && !anyWords.current) preload() }, 3000) // no live words yet: start loading the device's
  }

  function cancel() {
    session.current++
    closeTake()
    dispatch({ type: "cancel" })
  }

  /** Done: closes the recording, then keeps the words (the ones the browser heard, or written out) and hands over the file. Sends nothing. */
  function done() {
    const t = take.current
    if (!t || state.kind !== "recording") return
    const mine = session.current
    const words = wordsOf(state)
    const ms = Date.now() - t.from
    dispatch({ type: "done" })
    t.mr.onstop = async () => {
      if (session.current !== mine) return
      if (ms < MIN_MS) { dispatch({ type: "cancel" }); return void toast("That was too short to keep.") }
      const file = voiceFile(t.chunks, t.mr.mimeType)
      if (!file) { reportVoice({ step: "recorder", code: "nothing recorded", audioMs: ms, chars: t.chunks.length }); dispatch({ type: "cancel" }); return void toast.error("Nothing was recorded. Try again.") }
      let said = words
      let fail: VoiceReport | undefined, early = false
      if (!said) { // the browser caught none: write them out on this device
        const d = await writeOutOnDevice(file); said = d.text; fail = d.fail
        if (!d.wasReady) { // Done came before the model was ready: it is reported (shape only), and nothing is said to the person
          reportVoice({ step: "model", code: said ? "not ready at Done, words came" : "not ready at Done", waitedMs: d.waitedMs, loadMs: modelLoadMs() })
          early = !said.trim() && (fail?.step === "model" || fail?.step === "worker") // the model could not be got in time (offline, blocked, slow): not a silent recording
        }
      }
      if (session.current !== mine) return // Cancel while it was being written out: keep nothing
      if (early) { // the recording is kept with no error text; the person types what they said (the box asks nothing, the send waits for words)
        reportVoice({ ...fail!, speech: speechCtor() ? "yes" : "no", liveWords: anyWords.current, lang: recLang.current, loadMs: modelLoadMs() })
        latest.current.onDone(file, "")
        return void dispatch({ type: "finished" })
      }
      if (!said.trim()) { // a voice note with no words is never kept or sent; the crash log says why (shape only, never words)
        reportVoice({ ...(fail ?? { step: "words" as const, code: "empty", audioMs: ms }), speech: speechCtor() ? "yes" : "no", liveWords: anyWords.current, lang: recLang.current, loadMs: modelLoadMs() })
        return void dispatch({ type: "empty" })
      }
      latest.current.onDone(file, said.trim())
      dispatch({ type: "finished" })
    }
    take.current = null
    t.rec?.abort(); t.stream.getTracks().forEach(x => x.stop()); t.ac.close().catch(() => {})
    setAnalyser(null)
    t.mr.stop()
  }

  const elapsed = take.current ? Date.now() - take.current.from : 0
  const mic = <Button type="button" size="icon" variant="ghost" className="size-9 rounded-full" disabled={disabled} aria-label="Record a voice note" title="Record a voice note" onClick={start}><Mic /></Button>

  let strip: ReactNode = null
  if (state.kind === "asking") strip = (
    <div className="flex items-center gap-3 px-4 pt-3" role="status">
      <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" />
      <span className="flex-1 text-sm text-muted-foreground">Starting the microphone…</span>
      <Button type="button" variant="ghost" size="sm" onClick={cancel}>Cancel</Button>
    </div>
  )
  else if (state.kind === "refused") strip = (
    <div className="flex items-center gap-3 px-4 pt-3" role="alert">
      <Mic className="size-4 shrink-0 text-muted-foreground" />
      <span className="flex-1 text-sm">The microphone is blocked. Allow it in your browser's address bar, then try again.</span>
      <Button type="button" variant="outline" size="sm" onClick={start}>Try again</Button>
      <Button type="button" variant="ghost" size="icon-sm" onClick={() => dispatch({ type: "dismiss" })} aria-label="Close"><X /></Button>
    </div>
  )
  else if (state.kind === "recording") strip = (
    <div className="flex flex-col gap-1 px-4 pt-3" role="status">
      <div className="flex items-center gap-3">
        <span className="size-2.5 shrink-0 animate-pulse rounded-full bg-destructive" />
        <Bars analyser={analyser} className="h-9 min-w-0 flex-1 text-foreground" />
        <span className="w-10 shrink-0 text-right text-sm tabular-nums">{clock(elapsed)}</span>
        <Button type="button" variant="ghost" size="sm" onClick={cancel}>Cancel</Button>
        <Button type="button" size="sm" onClick={done}>Done</Button>
      </div>
    </div>
  )
  else if (state.kind === "finishing") strip = (
    <div className="flex items-center gap-3 px-4 pt-3" role="status">
      <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" />
      <span className="flex-1 text-sm text-muted-foreground">{state.writing ? "Writing out your words…" : "Finishing…"}</span>
      <Button type="button" variant="ghost" size="sm" onClick={cancel}>Cancel</Button>
    </div>
  )
  else if (state.kind === "empty") strip = (
    <div className="flex items-center gap-3 px-4 pt-3" role="status">
      <Mic className="size-4 shrink-0 text-muted-foreground" />
      <span className="flex-1 text-sm">Couldn't catch that. Try again or type it.</span>
      <Button type="button" variant="outline" size="sm" onClick={start}>Try again</Button>
      <Button type="button" variant="ghost" size="icon-sm" onClick={() => dispatch({ type: "dismiss" })} aria-label="Close"><X /></Button>
    </div>
  )
  /** The words so far, shown in the box while recording (never written to the person's draft until Done). */
  const liveText = state.kind === "recording" ? wordsOf(state) : ""
  return { mic, strip, liveText, /** the box is read-only while a recording is going on */ active: state.kind !== "idle" && state.kind !== "refused" && state.kind !== "empty", busy: state.kind !== "idle" }
}
