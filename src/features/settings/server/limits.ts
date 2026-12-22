// Caps before spending (D214: "I dont want any user misusing the limits and waste resources"): every
// agent may spend at most so much in one run and in one day, so a runaway stops with a plain reason. Defaults for every
// agent (200 a run, 1,000 a day, from his pass on the wireframe), and an agent's own limits may differ. Captain's own
// chats have no cap: only the balance. Agents asks capOf() before each step of a run.
import { kv } from "@/server/db"
import { workspaceTz } from "./prefs"
import { spentBy } from "./ledger"
import { creditWords } from "../pricing"

export type Limits = { run: number; day: number }
export const LIMITS_DEFAULT: Limits = { run: 200, day: 1000 }
const MAX = 1_000_000

/** The limits every agent has, unless its own differ. */
export const defaultLimits = (): Limits => ({ ...LIMITS_DEFAULT, ...kv.get<Partial<Limits>>("settings:limits", {}) })
/** One agent's limits: its own where set, else the defaults. */
export const limitsOf = (owner: string): Limits & { own: boolean } => {
  const own = kv.get<Partial<Limits> | null>(`settings:limits:${owner}`, null)
  return { ...defaultLimits(), ...(own ?? {}), own: !!own }
}

function check(p: { run?: unknown; day?: unknown }, base: Limits): Limits | string {
  const next = { ...base }
  for (const k of ["run", "day"] as const) {
    if (p[k] === undefined) continue
    const n = Math.round(Number(p[k]))
    if (!Number.isFinite(n) || n < 1 || n > MAX) return `${k === "run" ? "One run" : "One day"} is 1 to ${creditWords(MAX)} credits.`
    next[k] = n
  }
  if (next.run > next.day) return "One run can't be more than a day."
  return next
}
export function setDefaultLimits(p: { run?: unknown; day?: unknown }): Limits | string {
  const r = check(p, defaultLimits())
  if (typeof r !== "string") kv.set("settings:limits", r)
  return r
}
/** An agent's own limits; `null` puts it back on the defaults. */
export function setLimitsOf(owner: string, p: { run?: unknown; day?: unknown } | null): (Limits & { own: boolean }) | string {
  if (p === null) { kv.set(`settings:limits:${owner}`, null); return limitsOf(owner) }
  const r = check(p, limitsOf(owner))
  if (typeof r === "string") return r
  kv.set(`settings:limits:${owner}`, r)
  return { ...r, own: true }
}

/** Midnight today in the workspace's zone, as an instant. */
export function dayStart(now = new Date(), tz = workspaceTz()): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
    .formatToParts(now).map(p => [p.type, p.value]))
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second)
  const offset = asUtc - Math.floor(now.getTime() / 1000) * 1000 // the zone's offset at this instant
  return new Date(Date.UTC(+parts.year, +parts.month - 1, +parts.day) - offset).toISOString()
}

/**
 * Why this owner must stop now, or null: its run (since `runStartIso`) or its day reached its limit. Captain ("chief")
 * and Care have no cap. The words are what the person reads on the run.
 */
export function capOf(owner: string, runStartIso?: string, name = "This agent", now = new Date()): string | null {
  if (owner === "chief" || owner === "care") return null
  const l = limitsOf(owner)
  if (runStartIso && spentBy(owner, runStartIso, now.toISOString()) >= l.run)
    return `Stopped: this run reached its ${creditWords(l.run)}-credit limit. You can raise it in Settings, Autonomy.`
  if (spentBy(owner, dayStart(now), now.toISOString()) >= l.day)
    return `Stopped: ${name} reached its ${creditWords(l.day)}-credit limit for today. It picks up again tomorrow, or raise it in Settings, Autonomy.`
  return null
}
