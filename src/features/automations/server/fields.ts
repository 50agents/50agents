// Fields that resolve (builder v2 S1, D397/D398, 8 Dec). The builder writes field names the way a person reads them
// ("Expense ID"); apps send them the way their systems name them (Google Forms: `__Expense_ID__`, every character other
// than a letter, digit or "_" in the question title becomes "_", viaSocket docs). The old check refused such a path with
// "use a path the real event has" and named nothing, so the builder guessed for hundreds of credits (Testing 16, 1 to 8 Dec:
// Google Forms 0 of 13 built). Here: one clear match is corrected in the plan, with a note; otherwise the refusal names the
// nearest real fields, or lists what the event has. Pure, tested in fields.test.ts.
import type { Plan } from "./plan"

/** A field name as a person would match it: lowercase, letters and digits only ("__Expense_ID__" and "Expense ID" are equal). */
export const canon = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "")

/** The real paths (as in `pathsOf`) whose name matches `path` once both are canonical: the whole path first, then its last part. */
export function nearPaths(path: string, real: Record<string, true>, max = 4): string[] {
  const want = canon(path), last = canon(path.split(".").at(-1) ?? "")
  const keys = Object.keys(real)
  const whole = keys.filter(k => canon(k) === want)
  if (whole.length) return whole.slice(0, max)
  return want ? keys.filter(k => canon(k.split(".").at(-1) ?? "") === last && last.length > 0).slice(0, max) : []
}

/** The top-level names an event has, for a refusal that names what is there (`responseId, createTime, __Expense_ID__, ...`). */
export function topKeys(real: Record<string, true>, max = 30): string[] {
  const top = [...new Set(Object.keys(real).map(k => k.split(".")[0]))]
  return top.length > max ? [...top.slice(0, max), `and ${top.length - max} more`] : top
}

const EXACT = /^event\.(.+)$/
const IN_TEXT = /\{\s*event\.([^{}]+?)\s*\}/g

/** Every `event.` path the plan reads, wherever it sits (a `from`, a condition, an each, an AI step's inputs, a {template}). */
function eventPathsIn(o: unknown, out: Set<string>) {
  if (typeof o === "string") {
    const m = EXACT.exec(o.trim())
    if (m) out.add(m[1].trim())
    for (const x of o.matchAll(IN_TEXT)) out.add(x[1].trim())
  } else if (Array.isArray(o)) o.forEach(v => eventPathsIn(v, out))
  else if (o && typeof o === "object") Object.values(o).forEach(v => eventPathsIn(v, out))
}

function rewrite(o: unknown, map: Map<string, string>): unknown {
  if (typeof o === "string") {
    const m = EXACT.exec(o.trim())
    if (m && map.has(m[1].trim())) return `event.${map.get(m[1].trim())}`
    return o.replace(IN_TEXT, (all, p: string) => (map.has(p.trim()) ? `{event.${map.get(p.trim())}}` : all))
  }
  if (Array.isArray(o)) { for (let i = 0; i < o.length; i++) o[i] = rewrite(o[i], map); return o }
  if (o && typeof o === "object") { for (const [k, v] of Object.entries(o)) (o as Record<string, unknown>)[k] = rewrite(v, map); return o }
  return o
}

/** Corrects, in place, every `event.` path that is not in the real event(s) but matches exactly one real path once both are
 *  canonical, the same one in every way the automation starts. Returns one note per correction, for the builder. Paths with
 *  no match or several are left for `check`, which names the candidates. `starts`: the real paths of each way in (an event
 *  start's sample, an outside form's entry); none means nothing to match against. */
export function resolveEventPaths(plan: Plan, starts: Record<string, true>[]): string[] {
  if (!starts.length) return []
  const used = new Set<string>()
  for (const s of plan.steps ?? []) eventPathsIn(s, used)
  eventPathsIn(plan.title, used)
  const map = new Map<string, string>()
  for (const p of used) {
    if (starts.every(r => r[p])) continue
    const picks = starts.map(r => nearPaths(p, r, 2))
    const one = picks[0]?.length === 1 ? picks[0][0] : null
    if (one && picks.every(x => x.length === 1 && x[0] === one)) map.set(p, one)
  }
  if (!map.size) return []
  plan.steps = rewrite(plan.steps, map) as Plan["steps"]
  if (plan.title) plan.title = rewrite(plan.title, map) as Plan["title"]
  return [...map].map(([from, to]) => `event.${from} is event.${to} in the real event: corrected in the plan`)
}
