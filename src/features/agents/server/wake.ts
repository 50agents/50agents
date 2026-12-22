// When an agent wakes: a schedule (days and a time in the workspace's zone), or "watch": an AI agent that looks for what is
// new in one of its apps every few minutes (an AI agent may start on new email, checked about every 15 minutes,
// the pace of viaSocket's own Gmail trigger). Exact app events stay with Automations.
import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"

// The zone is Settings' `workspaceTz()` (the person sets it in Settings, so it changes while the app runs), loaded by
// path so Agents runs without Settings; without it, or before it loads, WORKSPACE_TZ or UTC.
const FALLBACK = process.env.WORKSPACE_TZ || "UTC"
let fromSettings: (() => unknown) | null = null
const settingsFile = path.join(import.meta.dirname, "../../settings/server.ts")
if (fs.existsSync(settingsFile)) void import(pathToFileURL(settingsFile).href)
  .then((m: { workspaceTz?: () => unknown }) => { if (typeof m.workspaceTz === "function") fromSettings = m.workspaceTz })
  .catch(err => console.error("[agents] settings/server.ts did not load, schedules use", FALLBACK, err))
const valid = (z: string) => { try { new Intl.DateTimeFormat("en", { timeZone: z }); return true } catch { return false } }
/** The workspace's time zone now. */
export function zone(): string {
  try { const z = fromSettings?.(); if (typeof z === "string" && z && valid(z)) return z } catch { /* Settings' failure is its own */ }
  return FALLBACK
}
/** Tests only: the zone Settings would answer (null: as without Settings). */
export const zoneForTest = (fn: (() => unknown) | null) => { fromSettings = fn }
export const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const
export type Day = (typeof DAYS)[number]
export type Wake = { type: "schedule"; days: Day[]; time: string } | { type: "watch"; app: string; minutes: number; /** the app's start (stage 6; none: Gmail's new email) */ event?: string; fields?: Record<string, string | number | boolean>; /** the start in words */ word?: string } | { type: "manual" }
/** How often a watching AI agent looks for what is new: the pace of viaSocket's Gmail trigger. */
export const WATCH_MINUTES = 15

/** Checks and cleans what an AI or a screen sends; null when it is not a schedule we can keep. */
export function cleanWake(w: unknown): Wake | null {
  const o = w as { type?: string; days?: unknown; time?: unknown; app?: unknown } | null
  if (!o || o.type === "manual") return o ? { type: "manual" } : null
  if (o.type === "watch") {
    const app = typeof o.app === "string" ? o.app.trim().toLowerCase().slice(0, 60) : ""
    if (!app) return null
    const w = o as { event?: unknown; fields?: unknown; word?: unknown }
    const event = typeof w.event === "string" && /^[A-Za-z0-9_]{1,80}$/.test(w.event) ? w.event : undefined
    const fields = w.fields && typeof w.fields === "object" && !Array.isArray(w.fields)
      ? Object.fromEntries(Object.entries(w.fields as Record<string, unknown>).filter(([k, v]) => /^[A-Za-z0-9_.]{1,80}$/.test(k) && ["string", "number", "boolean"].includes(typeof v)).slice(0, 20).map(([k, v]) => [k, typeof v === "string" ? v.slice(0, 500) : v as number | boolean]))
      : undefined
    const word = typeof w.word === "string" ? w.word.replace(/[\r\n]+/g, " ").trim().slice(0, 80) : undefined
    return { type: "watch", app, minutes: WATCH_MINUTES, ...(event ? { event } : {}), ...(fields && Object.keys(fields).length ? { fields } : {}), ...(word ? { word } : {}) }
  }
  const days = Array.isArray(o.days) ? [...new Set(o.days.map(d => String(d).slice(0, 3).toLowerCase()))].filter((d): d is Day => (DAYS as readonly string[]).includes(d)) : []
  const m = typeof o.time === "string" ? /^(\d{1,2}):(\d{2})$/.exec(o.time.trim()) : null
  if (!days.length || !m || +m[1] > 23 || +m[2] > 59) return null
  return { type: "schedule", days: DAYS.filter(d => days.includes(d)), time: `${m[1].padStart(2, "0")}:${m[2]}` }
}

/** The zone's offset from UTC at that moment, in minutes. */
function offset(at: Date, tz: string) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(at).map(x => [x.type, x.value]))
  return (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - at.getTime()) / 60_000
}

/** The next time after `from` the schedule says to wake, as an ISO time; null for manual. */
export function nextRun(w: Wake, from = new Date(), tz = zone()): string | null {
  if (w.type === "watch") return null // viaSocket watches and calls our hook (harness H2, server/harness/watch.ts): our timer never runs it
  if (w.type !== "schedule") return null
  const [h, mi] = w.time.split(":").map(Number)
  for (let i = 0; i < 8; i++) {
    const local = new Date(from.getTime() + offset(from, tz) * 60_000 + i * 86_400_000) // the zone's calendar day, i days on
    const y = local.getUTCFullYear(), mo = local.getUTCMonth(), d = local.getUTCDate()
    const guess = new Date(Date.UTC(y, mo, d, h, mi))
    const at = new Date(guess.getTime() - offset(guess, tz) * 60_000)
    if (at > from && w.days.includes(DAYS[new Date(Date.UTC(y, mo, d)).getUTCDay()])) return at.toISOString()
  }
  return null
}

const NAMES: Record<Day, string> = { sun: "Sunday", mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday" }
/** "Weekdays at 9:00", "Every day at 18:30", "Monday and Thursday at 8:00". */
export function wakeWords(w: Wake): string {
  if (w.type === "watch") return w.word ? `${w.word}, checked about every ${w.minutes} minutes` : `New ${appWord(w.app)}, checked about every ${w.minutes} minutes`
  if (w.type !== "schedule") return "When you ask"
  const t = w.time.replace(/^0/, "")
  const k = w.days.join(",")
  const days = k === DAYS.join(",") ? "Every day" : k === "mon,tue,wed,thu,fri" ? "Weekdays" : k === "sun,sat" ? "Weekends"
    : w.days.length === 1 ? `Every ${NAMES[w.days[0]]}` : w.days.map(d => NAMES[d]).join(", ").replace(/, ([^,]*)$/, " and $1")
  return `${days} at ${t}`
}

/** "email" for a mail app, else the app's name as words ("google sheets" items). */
const appWord = (app: string) => /mail|outlook/.test(app) ? "email" : `${app.replace(/[-_]+/g, " ")} items`
