// Our own crash log, kept in DATA_DIR so it survives deploys (Embarko's hosted log resets on each one; live restarted on
// 22 Nov at 02:30 IST and nobody could see why). It holds the start-up line (time, Node, memory, and the previous run's last
// memory sample, so a restart nobody explained shows), every unhandled rejection and uncaught exception (ids and error text,
// never message content), and a memory line whenever the process passes MEMORY_ALERT_MB. The last ENTRIES lines are kept.
import fs from "node:fs"
import path from "node:path"
import { Hono } from "hono"
import { DATA_DIR, operator } from "./workspace"

export const ENTRIES = 200
export const MEMORY_ALERT_MB = 300
const file = () => path.join(DATA_DIR, "crash-log.jsonl")
const lastFile = () => path.join(DATA_DIR, "crash-last-sample.json")
const mb = (n: number) => Math.round(n / 1048576)

export type Sample = { at: string; rssMb: number; heapMb: number; upS: number }
export type Entry = { at: string; kind: "boot" | "rejection" | "exception" | "memory" | "widget" | "voice"; [k: string]: unknown }

/** The process's memory now, in MB, and how long it has run. */
export const sample = (now = new Date()): Sample => { const m = process.memoryUsage(); return { at: now.toISOString(), rssMb: mb(m.rss), heapMb: mb(m.heapUsed), upS: Math.round(process.uptime()) } }

/** An error as it may be kept: its kind, its first line cut short, and stack frames (file and line, no values). */
export function errorText(e: unknown): { error: string; stack?: string } {
  if (!(e instanceof Error)) { let t = "unknown"; try { t = String(e) } catch { /* a value that cannot be a string */ } return { error: t.split("\n")[0].slice(0, 200) } }
  const frames = (e.stack ?? "").split("\n").slice(1).map(l => l.trim()).filter(l => l.startsWith("at ")).slice(0, 8).join(" | ")
  return { error: `${e.name}: ${e.message.split("\n")[0].slice(0, 200)}`, ...(frames ? { stack: frames.slice(0, 1200) } : {}) }
}

let writes = 0
/** Adds one line; keeps the last ENTRIES. `err`: an error or rejection value, kept as `errorText` gives it. Never throws:
 *  a log that fails (an odd rejection value included) must not take the server with it. */
export function note(e: Omit<Entry, "at"> & { at?: string; err?: unknown }) {
  try {
    const { err, ...rest } = e
    const line = "err" in e ? { ...rest, ...errorText(err) } : rest
    fs.mkdirSync(DATA_DIR, { recursive: true })
    fs.appendFileSync(file(), JSON.stringify({ at: new Date().toISOString(), ...line }) + "\n")
    if (++writes % 20 === 0) trim()
  } catch { /* nowhere to write: carry on */ }
}
function trim() {
  try {
    const lines = fs.readFileSync(file(), "utf8").split("\n").filter(Boolean)
    if (lines.length > ENTRIES) fs.writeFileSync(file(), lines.slice(-ENTRIES).join("\n") + "\n")
  } catch { /* no file yet */ }
}

/** The kept lines, oldest first, and the last memory sample. */
export function read(): { entries: Entry[]; last: Sample | null } {
  let entries: Entry[] = [], last: Sample | null = null
  try { entries = fs.readFileSync(file(), "utf8").split("\n").filter(Boolean).slice(-ENTRIES).map(l => { try { return JSON.parse(l) as Entry } catch { return null } }).filter(Boolean) as Entry[] } catch { /* none */ }
  try { last = JSON.parse(fs.readFileSync(lastFile(), "utf8")) as Sample } catch { /* none */ }
  return { entries, last }
}

let alertedAt = 0, alertedMb = 0
/** One minute's sample: always kept as the last one (overwritten), and noted when past MEMORY_ALERT_MB (at most every 10
 *  minutes, unless 50 MB more than the last note). */
export function tick(now = new Date()) {
  const s = sample(now)
  try { fs.writeFileSync(lastFile(), JSON.stringify(s)) } catch { /* carry on */ }
  if (s.rssMb >= MEMORY_ALERT_MB && (now.getTime() - alertedAt > 10 * 60_000 || s.rssMb >= alertedMb + 50)) {
    alertedAt = now.getTime(); alertedMb = s.rssMb
    note({ kind: "memory", ...s })
  }
  return s
}

/** At start: the start-up line with the previous run's last sample (how it was just before it stopped), then a sample a minute. */
export function start(o: { every?: number } = {}) {
  const prev = read().last
  trim()
  note({ kind: "boot", node: process.version, pid: process.pid, ...sample(), previous: prev })
  const t = setInterval(() => tick(), o.every ?? 60_000)
  t.unref?.()
  return t
}

/** GET /api/admin/crash-log: for whoever runs 50agents only (as the other operator routes). */
export const crashLog = new Hono().get("/crash-log", c => {
  if (!operator()) return c.json({ error: "Only whoever runs 50agents can see this." }, 403)
  return c.json({ ...read(), memoryAlertMb: MEMORY_ALERT_MB, now: sample() })
})
  // P154 (manager, 30 Nov): a card any signed-in person's screen could not draw ("This part could not be shown"): which widget,
  // why, and the shape of its props (kinds and sizes from `src/widgets/fallback.ts`, never text). Only operators read it (above).
  // 2 KB a line at most; 30 a minute for the whole process, so a page that falls back in a loop cannot flood the log.
  .post("/widget-fallback", async c => {
    const raw = await c.req.text().catch(() => "")
    if (!raw || raw.length > 2048) return c.json({ ok: false }, 400)
    let body: Record<string, unknown>
    try { const j = JSON.parse(raw); if (!j || typeof j !== "object" || Array.isArray(j)) throw 0; body = j } catch { return c.json({ ok: false }, 400) }
    const now = Date.now()
    if (now - windowAt > 60_000) { windowAt = now; inWindow = 0 }
    if (++inWindow > 30) return c.json({ ok: true, kept: false })
    const { at: _at, kind: _kind, ...rest } = body
    note({ kind: "widget", ...rest })
    return c.json({ ok: true, kept: true })
  })
  // D385 (manager, 30 Nov): why a voice note failed on someone's browser (the live words, the on-device model, the worker), from
  // `src/features/chief/voice/report.ts`: reason codes, a script count, sizes, times and the browser's brand; never the words. Same limits.
  .post("/voice-report", async c => {
    const raw = await c.req.text().catch(() => "")
    if (!raw || raw.length > 2048) return c.json({ ok: false }, 400)
    let body: Record<string, unknown>
    try { const j = JSON.parse(raw); if (!j || typeof j !== "object" || Array.isArray(j)) throw 0; body = j } catch { return c.json({ ok: false }, 400) }
    const now = Date.now()
    if (now - voiceWindowAt > 60_000) { voiceWindowAt = now; voiceInWindow = 0 }
    if (++voiceInWindow > 30) return c.json({ ok: true, kept: false })
    const { at: _at, kind: _kind, ...rest } = body
    note({ kind: "voice", ...rest })
    return c.json({ ok: true, kept: true })
  })
let windowAt = 0, inWindow = 0
let voiceWindowAt = 0, voiceInWindow = 0
