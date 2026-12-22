// Guards on what Apps does by itself (A1, 26 Nov, after the automations loop of 23 Nov, P103, and the deploys that cut
// builds off in silence, P106): who may hand an app's failed change to Care, what a restart leaves behind, and what a deploy
// has to wait for. Kept apart from server.ts so each rule is pure or small enough to test with stand-ins.
import { kv } from "@/server/db"

// ---------- no Care loop (P103 shape) ----------

/** An app hands a failed change to Care at most once in 6 hours (automations did the same per automation). */
export const CARE_HANDOFF_MS = 6 * 3_600_000
const handoffKey = (app: string) => `apps:care-handoff:${app}`
const careMadeKey = (app: string) => `apps:care-made:${app}`

/** Whether this app may hand a problem to Care now: not within 6 hours of the last time Care took one. */
export const mayHandToCare = (app: string, now = Date.now()) => now - kv.get<number>(handoffKey(app), 0) >= CARE_HANDOFF_MS
/** Kept only once Care took it: a hand-off Care refused does not use up the 6 hours. */
export const markHandedToCare = (app: string, now = Date.now()) => kv.set(handoffKey(app), now)

/** Care made (or is making) a change to this app. Whatever that change leaves is never handed back to Care. */
export const markCareMade = (app: string, now = Date.now()) => kv.set(careMadeKey(app), now)
/** Whether Care changed this app in the last 6 hours. */
export const careMadeRecently = (app: string, now = Date.now()) => now - kv.get<number>(careMadeKey(app), 0) < CARE_HANDOFF_MS

/** Whether a problem with this app goes to Care (a "fix it?" card). Never right after a change Care made, and at most once
 *  in 6 hours. `why` is what to tell the person when it does not, in plain words. */
export function handToCare(app: string, now = Date.now()): { ok: true } | { ok: false; why: string } {
  if (careMadeRecently(app, now)) return { ok: false, why: "Care made the last change here, so I'm not sending this back to Care. Ask Captain to look at it." }
  if (!mayHandToCare(app, now)) return { ok: false, why: "Care already took a fix for this app in the last 6 hours, so I'm not asking again yet. Ask Captain to look at it." }
  return { ok: true }
}
/** What a change Care asked for says when it did not work: its answer, never a new ask to Care. */
export const CARE_STOPPED = "That change did not work, and it was Care's, so it is not sent back to Care. Ask Captain to look at it."

// ---------- a restart is never silent (P106) ----------

export const RESTART_PLAN_WORDS = "50agents restarted while your plan was being made, so it stopped. Nothing was built. Tap Try again and it starts over."
export const RESTART_CREW_WORDS = "The restart cut this off."
const GRACE_MS = 60_000

const planKey = "apps:planning"
/** Plans being made are in memory; this keeps when each started, so a restart can tell the ones it cut off. */
export const planningMarks = () => kv.get<Record<string, string>>(planKey, {})
export const markPlanning = (id: string, now = Date.now()) => kv.set(planKey, { ...planningMarks(), [id]: new Date(now).toISOString() })
export const clearPlanning = (id: string) => { const m = planningMarks(); if (id in m) { delete m[id]; kv.set(planKey, m) } }

/** Build sessions marked planning that this server is not running (cut off by a restart), once a minute has passed since the
 *  mark (it is written just before the work starts). Pure. */
export function cutOffPlans(marks: Record<string, string>, running: (id: string) => boolean, now = Date.now()): string[] {
  return Object.entries(marks).filter(([id, at]) => now - Date.parse(at) > GRACE_MS && !running(id)).map(([id]) => id)
}

/** Crew members a restart cut off: no agent and no error, while this server is not making that app's crew and the app was
 *  not changed in the last minute (a change starts its crew work a moment later). Pure. */
export function cutOffMembers(app: { updatedAt: string; busy: boolean; missing: { key: string; hasError: boolean }[] }, now = Date.now()): string[] {
  if (app.busy || now - Date.parse(app.updatedAt) < GRACE_MS) return []
  return app.missing.filter(m => !m.hasError).map(m => m.key)
}

// ---------- deploys wait for app builds ----------

/** What a deploy would cut off, for GET /admin/building. `building` is the total, which the ship script reads; the rest says
 *  what it is made of. */
export function inFlight(c: { plans: number; crews: number; changes: number }) {
  return { building: c.plans + c.crews + c.changes, ...c }
}
