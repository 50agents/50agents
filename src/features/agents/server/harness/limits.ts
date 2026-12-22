// A11 (D419, 10 Dec): the run's total wait for its AI, and the hourly spend alert. Pure, tested in limits.test.ts.
import { RUN_MINUTES } from "../../limits"

export const RUN_WAIT_MS = RUN_MINUTES * 60_000
/** Below this much time left, no next model is tried: the run ends with what it has. */
export const FALLBACK_MIN_MS = 60_000

/** How long one AI call of a run may wait, given when the run's waiting began. Never under 30 s, so a call that starts
 *  just before the deadline still gets a fair look; the run's total is then RUN_WAIT_MS plus at most that. */
export const callLimit = (since: number, now = Date.now()) => Math.max(30_000, since + RUN_WAIT_MS - now)
/** Whether there is still time for the next model after the first failed. */
export const timeForFallback = (since: number, now = Date.now()) => since + RUN_WAIT_MS - now >= FALLBACK_MIN_MS

/** The hourly spend alert: an AI agent's last hour is about 3 times its usual hour (its last 7 days' average) and at least
 *  SPEND_FLOOR credits. A new agent with no week behind it is judged on the floor alone, at 3 times it. */
export const SPEND_FLOOR = 15
export const SPEND_TIMES = 3
export function spendAlert(hour: number, week: number, weekHours = 7 * 24): boolean {
  if (!(hour >= SPEND_FLOOR)) return false
  const usual = week > hour ? (week - hour) / Math.max(1, weekHours - 1) : 0
  return usual > 0 ? hour >= SPEND_TIMES * usual : hour >= SPEND_TIMES * SPEND_FLOOR
}
export const spendWords = (name: string, hour: number) =>
  `I spent about ${Math.round(hour)} credits in the last hour, about ${SPEND_TIMES} times my usual. Pause me if that is not what you want, or tell me here what changed.`

/** What the hourly look needs, so the test passes stand-ins. */
export type SpendDeps = {
  agents: () => { id: string; name: string; kind: string; status: string; app: string | null }[]
  spentBy: (owner: string, fromIso: string) => number
  told: (id: string) => number | null
  setTold: (id: string, at: number) => void
  say: (id: string, text: string) => void
  receipt: (name: string, text: string) => void
}
/** Once per agent a day at most (`ALERT_GAP_MS`), on the timer: every live AI agent (not an app's crew member, whose app
 *  watches its own) whose last hour is past `spendAlert` gets one line in its chat and one receipt in Activity. Never pauses
 *  anything: the person decides. Returns the agents told. */
export const ALERT_GAP_MS = 24 * 3600_000
export function spendAlerts(d: SpendDeps, now = Date.now()): string[] {
  const hourAgo = new Date(now - 3600_000).toISOString(), weekAgo = new Date(now - 7 * 24 * 3600_000).toISOString(), told: string[] = []
  for (const a of d.agents()) {
    if (a.kind !== "agent" || a.status !== "live" || a.app) continue
    const last = d.told(a.id)
    if (last !== null && now - last < ALERT_GAP_MS) continue
    const hour = d.spentBy(a.id, hourAgo)
    if (!(hour >= SPEND_FLOOR)) continue
    if (!spendAlert(hour, d.spentBy(a.id, weekAgo))) continue
    d.setTold(a.id, now)
    d.say(a.id, spendWords(a.name, hour))
    d.receipt(a.name, `Spent about ${Math.round(hour)} credits in an hour, about ${SPEND_TIMES} times its usual`)
    told.push(a.id)
  }
  return told
}
