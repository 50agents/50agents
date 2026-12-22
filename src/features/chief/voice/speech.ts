// The browser's own speech recognition (Chrome, Safari): words as the person speaks, no server needed.
// Shared by the voice box (`use-voice-box.ts`) and the older review recorder in `../composer.tsx`.
export type Recognition = { continuous: boolean; interimResults: boolean; lang: string; start: () => void; stop: () => void; abort: () => void
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null; onend: (() => void) | null; onerror: ((e: { error?: string }) => void) | null }
/** Looked up when a recording starts, not when the page loads, so a browser that gains it late (or a test stand-in) still counts. */
export const speechCtor = () => (globalThis as unknown as { SpeechRecognition?: new () => Recognition }).SpeechRecognition
  ?? (globalThis as unknown as { webkitSpeechRecognition?: new () => Recognition }).webkitSpeechRecognition
export const SpeechRec = speechCtor()
/** True when this browser writes the words as the person speaks. */
export const liveWords = !!SpeechRec
export const clock = (ms: number) => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` }

/** The language the browser's speech recognition listens in. The browser's own language, with two India rules: a browser in Hindi listens in
 *  Hindi (`hi-IN`, written in Devanagari); any other India locale (`en-IN`, `ta-IN`, `gu-IN`…) listens in `en-IN`, which also copes with Hinglish, the
 *  way most people there type and speak to a chat. Everything else is the browser's language as it is. */
export function recognitionLang(languages: readonly string[]): string {
  const first = (languages[0] ?? "").trim()
  if (!first) return "en-US"
  const [lang, region] = first.replace("_", "-").split("-")
  if (lang.toLowerCase() === "hi") return "hi-IN"
  if ((region ?? "").toUpperCase() === "IN") return "en-IN"
  return first
}

const LIVE_FAILED = "voice-live-failed"
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">
/** This browser's own words failed here before (the speech service could not be reached, or it was blocked): the model is loaded when the mic is tapped, not after the failure. */
export const liveFailedBefore = (store: Store): boolean => { try { return store.getItem(LIVE_FAILED) === "1" } catch { return false } }
/** Remember the browser's words failed, or that they worked (so a one-off failure does not stay). */
export const markLive = (store: Store, worked: boolean) => { try { if (worked) store.removeItem(LIVE_FAILED); else store.setItem(LIVE_FAILED, "1") } catch { /* no storage */ } }
