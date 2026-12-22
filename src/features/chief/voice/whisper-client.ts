// The screen's side of the on-device Whisper: one worker per page, started only when the browser's own words will not do (the voice box
// calls `preload`), so the model is loading (or cached) by the time the person says Done. `writeOutOnDevice` is the call the voice box makes.
// Every failure comes back as a `VoiceReport` (shape only, never words) for the crash log.
import { to16k } from "./audio"
import { chooseModel, shouldPrefetch, type ModelName } from "./model"
import { liveFailedBefore, speechCtor } from "./speech"
import { reportVoice, type VoiceReport } from "./report"

type Out =
  | { type: "progress"; p: { progress?: number; status?: string } }
  | { type: "ready" }
  | { type: "words"; id: number; text: string; language: string; why?: string; scripts?: Record<string, number>; rawChars: number; ms: number }
  | { type: "error"; id?: number; phase: "load" | "write" | "prefetch"; last: string; message: string }
  | { type: "prefetched" }
/** `wasReady`: the model was loaded when Done came; `waitedMs`: how long the words took (the model's own wait included). */
type Raw = { text: string; fail?: VoiceReport }
type Done = Raw & { wasReady: boolean; waitedMs: number }
let worker: Worker | null = null
let next = 1
let loadStartedAt = 0
let loadMs: number | null = null
let chosen: ModelName = "base"
let ready = false
/** Whether the model is loaded in this page (so Done can write the words at once). */
export const modelReady = () => ready

/** The Whisper this device loads: small on a desktop-class browser, base on a phone (`chooseModel`); `localStorage["voice-model"]` overrides (the measuring harness). */
function modelHere(): ModelName {
  let override: string | null = null
  try { override = localStorage.getItem("voice-model") } catch { /* no storage */ }
  const nav = navigator as Navigator & { deviceMemory?: number; userAgentData?: { mobile?: boolean } }
  const mobile = nav.userAgentData?.mobile ?? (/Mobi|Android|iPhone|iPad/.test(nav.userAgent) || (/Mac/.test(nav.userAgent) && nav.maxTouchPoints > 1)) // an iPad says it is a Mac
  return chooseModel({ mobile, width: Math.max(screen.width, screen.height), memGb: nav.deviceMemory, cores: nav.hardwareConcurrency }, override)
}

/** The model this page loads, for reports. */
export const modelChosen = () => chosen
const waiting = new Map<number, { ok: (d: Raw) => void; audioMs: number }>()

/** How long the model took to load, when it has. */
export const modelLoadMs = () => loadMs

function start(): Worker {
  if (worker) return worker
  loadStartedAt = Date.now(); loadMs = null
  const w = new Worker(new URL("./whisper.worker.ts", import.meta.url), { type: "module" })
  chosen = modelHere()
  w.postMessage({ type: "model", model: chosen }) // which Whisper, before anything loads
  w.onmessage = (e: MessageEvent<Out>) => {
    const m = e.data
    if (m.type === "ready") { ready = true; loadMs = Date.now() - loadStartedAt; console.info(`[voice] model ready: ${chosen} in ${loadMs} ms`) }
    else if (m.type === "words") {
      const p = waiting.get(m.id); waiting.delete(m.id)
      p?.ok(m.text ? { text: m.text } : { text: "", fail: { step: "words", code: m.why ?? "empty", language: m.language, chars: m.rawChars, scripts: m.scripts, audioMs: p.audioMs, ms: m.ms, loadMs, model: chosen } })
    } else if (m.type === "error") {
      console.info("[voice] on-device words:", m.message)
      const fail: VoiceReport = { step: m.phase === "write" ? "worker" : "model", code: m.phase === "load" ? "load failed" : m.phase === "prefetch" ? "prefetch failed" : "write failed", message: m.message, last: m.last, loadMs, model: chosen }
      if (m.id !== undefined) { const p = waiting.get(m.id); waiting.delete(m.id); p?.ok({ text: "", fail }) } // the caller reports it with its own context
      else { reportVoice(fail); w.terminate(); worker = null } // the model could not load while it was being got ready (offline, blocked): the next try starts a fresh worker
      if (m.phase === "load" && m.id !== undefined) { w.terminate(); worker = null }
    }
  }
  w.onerror = ev => {
    const fail: VoiceReport = { step: "worker", code: "script error", message: `${ev.message ?? ""} ${(ev.filename ?? "").split("/").pop() ?? ""}:${ev.lineno ?? ""}`.trim(), loadMs }
    w.terminate(); worker = null
    if (waiting.size) for (const [, p] of waiting) p.ok({ text: "", fail })
    else reportVoice(fail)
    waiting.clear()
  }
  return (worker = w)
}

/** Starts loading the model now (a no-op when it is loading or loaded). */
export function preload() { try { start().postMessage({ type: "load" }) } catch (e) { reportVoice({ step: "worker", code: "no worker", message: String((e as Error)?.message ?? e), loadMs: null }) } }

/** The words in a recording, written out on this device. `text` is "" when none were caught or this browser cannot, and `fail` then says why. `wasReady` is
 *  whether the model was already loaded when Done came, `waitedMs` how long the words took. Never throws. */
export async function writeOutOnDevice(blob: Blob): Promise<Done> {
  const wasReady = ready, t0 = Date.now()
  const done = (r: Raw): Done => ({ ...r, wasReady, waitedMs: Date.now() - t0 })
  let audio: Float32Array
  try { audio = await to16k(blob) } catch (e) { return done({ text: "", fail: { step: "recorder", code: "decode failed", message: String((e as Error)?.message ?? e), audioMs: 0, loadMs } }) }
  if (!audio.length) return done({ text: "", fail: { step: "recorder", code: "no audio", audioMs: 0, loadMs } })
  try {
    const id = next++, w = start()
    return done(await new Promise<Raw>(ok => { waiting.set(id, { ok, audioMs: Math.round(audio.length / 16) }); w.postMessage({ type: "write", id, audio }, [audio.buffer]) }))
  } catch (e) { return done({ text: "", fail: { step: "worker", code: "no worker", message: String((e as Error)?.message ?? e), loadMs } }) }
}

let prefetchStarted = false
/** This browser's own words will not do here: no speech recognition, or it failed here before (Chrome, Edge and Safari people whose words work never download the model). */
const liveWillNotDo = () => !speechCtor() || liveFailedBefore(localStorage)
/** Fetches the model quietly in the background once the page is idle (D385: no visible download, ever), on a desktop only and never with data saver on, on
 *  2g or 3g or offline (`shouldPrefetch`). Nothing is shown, no progress, no line. The worker only downloads the files into the browser's cache; the model itself is
 *  started when the browser's own words will not do, and then loads from the cache in about a second. Once per page; a failure is reported to the crash log. */
export function prefetchWhenIdle() {
  if (prefetchStarted || typeof window === "undefined") return
  const nav = navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string }; userAgentData?: { mobile?: boolean } }
  const mobile = nav.userAgentData?.mobile ?? (/Mobi|Android|iPhone|iPad/.test(nav.userAgent) || (/Mac/.test(nav.userAgent) && nav.maxTouchPoints > 1))
  if (!shouldPrefetch({ mobile, width: Math.max(screen.width, screen.height), saveData: nav.connection?.saveData, effectiveType: nav.connection?.effectiveType, online: nav.onLine, hasCache: typeof caches !== "undefined", needed: liveWillNotDo() })) return
  prefetchStarted = true
  const go = () => { if (!liveWillNotDo()) return; try { start().postMessage({ type: "prefetch" }) } catch { /* no workers here */ } } // asked again at idle time: the flag may have changed
  const idle = () => ("requestIdleCallback" in window ? (window as unknown as { requestIdleCallback: (f: () => void, o: { timeout: number }) => void }).requestIdleCallback(go, { timeout: 20_000 }) : go())
  setTimeout(idle, 4000) // not at once: the page, its chat and the first answer come first
}
