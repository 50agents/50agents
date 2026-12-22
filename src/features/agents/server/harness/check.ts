// A12 (D419, 10 Dec): quiet wakes cost almost nothing. A plan may carry one `check`: a single read in the agent's own apps
// whose empty answer means "nothing to do". At a scheduled wake our code makes that read first, with no AI call; empty ends
// the run as "Nothing new to do", anything else (or any doubt) goes on as before. Pure where it can be; the run's own step
// (normal.ts) is passed in as `send`, so this file never touches the step proxy.
import { kv } from "@/server/db"
import { isWriteAction } from "./find"
import { isSend } from "./sent"
import { catalogOf } from "./starts"
import type { Place } from "./places"

export { catalogOf }

/** After this many wakes in a row (FULL_EVERY - 1 skipped), the next one runs the full model whatever the check says. */
export const FULL_EVERY = 4
/** A check that takes longer than this counts as not empty. */
export const CHECK_LIMIT_MS = 30_000
export const CHECK_INPUT_MAX = 2_000
/** Added to the version's words when a change drops the check. */
export const CHECK_GONE = "Its quick check was removed; it now runs the model on every wake"

export type Check = { app: string; action: string; inputs: Record<string, unknown>; /** the app's name as people read it */ name: string }
type CatalogAction = { key: string; name?: string; type: "action" | "trigger" }
type Field = { key: string; required?: boolean; default?: unknown; preset?: unknown; shownWhen?: string }
export type Catalog = {
  appInfo: (slug: string) => Promise<{ serviceId: string; name: string; actions: CatalogAction[] } | null>
  fieldsOf: (serviceId: string, key: string, kind: "action" | "trigger") => Promise<Field[]>
}

const plain = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x)
const given = (v: unknown) => v !== undefined && v !== null && v !== ""

/** draft_agent's `check`, made safe (P70: an AI-written app or action is checked against the plan's apps and the real
 *  catalog before it is kept): `{ check }`, or `{ dropped }` with why in one sentence. Never throws. */
export async function cleanCheck(raw: unknown, o: { apps: string[]; catalog: Catalog | null; /** Tasks' rule: true when the action asks first (is a change) */ asks?: ((key: string) => boolean) | null }): Promise<{ check: Check } | { dropped: string }> {
  try {
    let b: unknown = raw
    if (typeof raw === "string") { try { b = JSON.parse(raw) } catch { return { dropped: 'check must be JSON like {"app": "gmail", "action": "<action key>", "inputs": {…}}.' } } }
    if (!plain(b)) return { dropped: 'check must be an object like {"app": "gmail", "action": "<action key>", "inputs": {…}}.' }
    const app = String(b.app ?? "").trim().toLowerCase(), action = String(b.action ?? "").trim()
    if (!app || !action) return { dropped: "check needs an app and an action." }
    if (!o.apps.map(a => a.toLowerCase()).includes(app)) return { dropped: `check's app ${app} is not one of the plan's apps.` }
    let inputs: unknown = b.inputs ?? {}
    if (typeof inputs === "string") { try { inputs = JSON.parse(inputs || "{}") } catch { return { dropped: "check's inputs must be a JSON object." } } }
    if (!plain(inputs)) return { dropped: "check's inputs must be a JSON object." }
    if (JSON.stringify(inputs).length > CHECK_INPUT_MAX) return { dropped: `check's inputs are longer than ${CHECK_INPUT_MAX.toLocaleString("en-US")} characters.` }
    if (!o.catalog) return { dropped: "the app catalog could not be read here, so the check could not be verified." }
    const info = await o.catalog.appInfo(app)
    if (!info) return { dropped: `${app} is not an app viaSocket knows.` }
    const act = info.actions.find(a => a.type === "action" && a.key === action)
    if (!act) return { dropped: `${info.name} has no action "${action}".` }
    if (isWriteAction(action) || isSend(action)) return { dropped: `${action} is not a read, so it cannot be a check.` }
    let asked = false
    try { asked = !!o.asks?.(action) } catch { asked = true }
    if (asked) return { dropped: `${action} is counted as a change in the person's apps, so it cannot be a check.` }
    const fields = await o.catalog.fieldsOf(info.serviceId, action, "action")
    const missing = fields.filter(f => f.required && !given(inputs[f.key]) && f.default === undefined && f.preset === undefined && !f.shownWhen).map(f => f.key)
    if (missing.length) return { dropped: `the check does not give ${missing.slice(0, 4).join(", ")}, which ${info.name}'s ${action} needs.` }
    return { check: { app, action, inputs, name: info.name } }
  } catch (err) {
    return { dropped: `the check could not be verified (${String((err as Error).message).slice(0, 80)}).` }
  }
}

/** The check an agent's config keeps, if it is well formed. */
export function checkOf(config: Record<string, unknown> | undefined | null): Check | null {
  const c = config?.check
  if (!plain(c) || typeof c.app !== "string" || typeof c.action !== "string" || !plain(c.inputs)) return null
  return { app: c.app, action: c.action, inputs: c.inputs, name: typeof c.name === "string" && c.name ? c.name : c.app.replace(/[-_]+/g, " ").replace(/\b\w/g, m => m.toUpperCase()) }
}

const META = new Set(["status", "harness", "note", "tips", "run_code", "link", "defaults", "read_from", "other_accounts", "about_accounts", "ok", "next", "found_nothing"])
/** Whether a read's answer says there is nothing: true only for an ok answer whose result is an empty list, an object whose
 *  only list is empty, a count of 0, or carrying `found_nothing`. Anything else, an error, a failed answer, one waiting on the
 *  person, non-JSON or another shape, is false: never skip work on a doubt. */
export function isEmpty(answer: unknown): boolean {
  if (!plain(answer)) return false
  if ("error" in answer || answer.ok === false) return false
  if ("status" in answer && answer.status !== "done") return false
  if (typeof answer.found_nothing === "string" && answer.found_nothing) return true
  let v: unknown
  if ("result" in answer) {
    v = answer.result
    if (typeof v === "string") { try { v = JSON.parse(v) } catch { return false } }
  } else v = Object.fromEntries(Object.entries(answer).filter(([k]) => !META.has(k)))
  if (Array.isArray(v)) return v.length === 0
  if (!plain(v)) return false
  const lists: unknown[][] = []
  const look = (x: unknown, depth: number) => {
    if (Array.isArray(x)) { lists.push(x); return }
    if (plain(x) && depth < 2) for (const y of Object.values(x)) look(y, depth + 1)
  }
  look(v, 0)
  if (lists.some(l => l.length > 0)) return false
  if (["count", "total", "total_count", "numResults", "resultSizeEstimate"].some(k => v[k] === 0)) return true
  return lists.length === 1
}

const canon = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "")
/** A place picked on the card wins: an input the check gives for a picked place's field (keys matched loosely, as the step
 *  proxy does) takes the picked value. */
export function withPlaces(check: Check, places: Place[]): Record<string, unknown> {
  const inputs = { ...check.inputs }
  for (const p of places.filter(x => canon(x.app) === canon(check.app))) {
    for (const [k, a] of Object.entries(p.values)) {
      const key = Object.keys(inputs).find(ik => canon(ik) === canon(k))
      if (key) inputs[key] = a.value
    }
  }
  return inputs
}

/** Makes the check's read through `send` (the run's own step, so it is one traced step) and says whether it came back empty.
 *  Slow (over `limit`), failed or odd: false. Never throws. */
export async function readEmpty(check: Check, places: Place[], send: (body: string) => Promise<unknown>, limit = CHECK_LIMIT_MS): Promise<boolean> {
  const body = JSON.stringify({ app: check.app, action: check.action, inputs: JSON.stringify(withPlaces(check, places)), summary: `Quick check of ${check.name}`, purpose: "Looks for anything new before the AI agent runs" })
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const answer = await Promise.race([send(body), new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error("too slow")), limit) })])
    return isEmpty(answer)
  } catch { return false } finally { if (timer) clearTimeout(timer) }
}

/** What a wake does about its check: nothing (no check, or not a scheduled wake), read it first, or run in full this once
 *  (the last skip was FULL_EVERY - 1 in a row). Only a scheduled wake: never Run now, Care's re-run, tasks, follow-ups,
 *  carry-ons, email or address wakes, trials or the first run. */
export type CheckPlan = { do: "none" } | { do: "check"; check: Check } | { do: "full" }
export function shouldCheck(why: string, config: Record<string, unknown> | undefined | null, skips: number): CheckPlan {
  if (why !== "schedule") return { do: "none" }
  const check = checkOf(config)
  if (!check) return { do: "none" }
  return skips >= FULL_EVERY - 1 ? { do: "full" } : { do: "check", check }
}

// ---------- skips in a row (kv, per agent) ----------
const skipKey = (agent: string) => `agents:check-skips:${agent}`
export const skipsOf = (agent: string): number => { const n = Number(kv.get<number>(skipKey(agent), 0)); return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0 }
export const addSkip = (agent: string) => { const n = skipsOf(agent) + 1; kv.set(skipKey(agent), n); return n }
export const resetSkips = (agent: string) => { if (skipsOf(agent) !== 0) kv.set(skipKey(agent), 0) }

/** Whether a change makes the check stale: the apps or the job changed, or the instructions did. */
export function checkStale(before: { apps: string[]; job: string }, after: { apps: string[]; job: string }, instructionsChanged: boolean): boolean {
  return instructionsChanged || before.job !== after.job || [...before.apps].sort().join(",") !== [...after.apps].sort().join(",")
}
