// Why a voice note failed, for the crash log (D385, manager 30 Nov: the team's first real try said "Couldn't catch that" and nothing said why).
// Reason codes, a count of letters by script, sizes, times and the browser's brand: never the words. Posted to `POST /api/admin/voice-report`,
// kept as kind "voice" (`src/server/crashlog.ts`), once per same report per page load, at most 10 a load; never throws.
export type VoiceReport = {
  /** where it failed: the live words, the microphone, the recorder, the worker or model, or the words out of the model */
  step: "recognition" | "mic" | "recorder" | "worker" | "model" | "words"
  /** the browser's recognition error code, the microphone error's name, or the reason in short words */
  code?: string
  /** the error's first line (a model or worker failure: it names the file and the HTTP status, never anything the person said) */
  message?: string
  /** the last step of the model's load (its status and the file's name) */
  last?: string
  lang?: string; language?: string; chars?: number; scripts?: Record<string, number>; audioMs?: number; ms?: number; loadMs?: number | null
  /** which on-device Whisper this device chose (base or small) */
  model?: string
  /** how long Done waited for the words, when the model was not ready yet */
  waitedMs?: number
  speech?: "yes" | "no"; liveWords?: boolean
}

/** The browser's brand and version (Chrome, Edge, Brave and Chromium say it in `userAgentData`; others by their user agent), the platform and the language. */
export function whoAmI(nav: Pick<Navigator, "userAgent" | "language" | "onLine"> & { userAgentData?: { brands?: { brand: string; version: string }[]; platform?: string; mobile?: boolean }; hardwareConcurrency?: number; deviceMemory?: number }) {
  const brands = (nav.userAgentData?.brands ?? []).filter(b => !/not.?a.?brand/i.test(b.brand)).map(b => `${b.brand}/${b.version}`).join(" ")
  const ua = nav.userAgent ?? ""
  const brand = brands || ua.replace(/\([^)]*\)/g, "").replace(/\s+/g, " ").trim().slice(0, 100)
  const mobile = nav.userAgentData?.mobile ?? /Mobi|Android|iPhone/.test(ua)
  return { brand: brand.slice(0, 120), platform: (nav.userAgentData?.platform ?? (/iPhone|iPad/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Mac/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "")).slice(0, 20), mobile, locale: (nav.language ?? "").slice(0, 20), online: nav.onLine, cores: nav.hardwareConcurrency, memGb: nav.deviceMemory }
}

/** The entry as it is posted: the report and who sent it, at most 2 KB. */
export function entryOf(r: VoiceReport, nav: Parameters<typeof whoAmI>[0]) {
  const e: Record<string, unknown> = { ...r, ...whoAmI(nav) }
  if (typeof e.message === "string") e.message = e.message.slice(0, 200)
  if (typeof e.last === "string") e.last = e.last.slice(0, 120)
  let json = JSON.stringify(e)
  if (json.length > 2048) { delete e.message; delete e.last; json = JSON.stringify(e) }
  return JSON.parse(json) as Record<string, unknown>
}

const sent = new Set<string>()
export function reportVoice(r: VoiceReport) {
  try {
    const entry = entryOf(r, navigator as never), key = JSON.stringify(entry)
    if (sent.has(key) || sent.size >= 10) return
    sent.add(key)
    void fetch("/api/admin/voice-report", { method: "POST", headers: { "content-type": "application/json" }, body: key, credentials: "same-origin" }).catch(() => {})
  } catch { /* reporting never breaks a screen */ }
}
