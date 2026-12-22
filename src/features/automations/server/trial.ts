// Read steps tried on real data (P43, job 1): before an automation goes live, and in its chat as a trial, each step that
// looks something up runs once with the inputs a run would give it (the window computed now, the kept real event, the
// answers of the reads before it). Nothing that changes anything ever runs here: only read steps. Pure apart from the
// runner passed in; tested in trial.test.ts.
import { isEmpty, pageOf } from "@/features/tasks/large"
import { fixedOf, isRead, pathsOf, TEST_AHEAD_MS, testsOf, windowAt, type Calc, type Path, type Plan, type Sched, type Step, type Value } from "./plan"

export type Tried = {
  step: string; say: string; app: string; action: string
  /** The inputs it ran with, as the app got them. */
  inputs: Record<string, unknown>
  ok: boolean; empty: boolean; count: number | null
  /** The app's error, in its words. */
  error?: string
  /** Not tried: the app had not answered within the time the plan can wait (draft_agent is a tool call viaSocket waits on). */
  slow?: boolean
  /** The try asked for this many items at most: a count that reaches it means "this many or more". */
  few?: number
  /** The app's answer, kept whole for the paths check and cut for people (`shown`). */
  result?: unknown
}
export type Runner = (app: string, action: string, inputs: Record<string, unknown>) => Promise<unknown>

/** What a path reads, given what a run would have: the event, the window, earlier steps' answers. */
export function read(path: Path, ctx: { event?: unknown; window?: Record<string, string>; steps: Record<string, unknown> }): unknown {
  const [head, ...rest] = path.split(".")
  let v: unknown = head === "event" ? ctx.event : head === "window" ? ctx.window : ctx.steps[head]
  for (const k of rest) v = v && typeof v === "object" ? (v as Record<string, unknown>)[k] : undefined
  return v
}
const asText = (v: unknown) => (v === undefined || v === null ? "" : typeof v === "string" ? v : JSON.stringify(v))

/** A step's fields as the app gets them: dotted keys nested ("pagination.maxResults"), every path filled in. */
export function resolve(fields: Record<string, Value>, ctx: Parameters<typeof read>[1]): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(fields)) {
    const val = "fixed" in v ? fixedOf(v) : "from" in v ? read(v.from, ctx) ?? "" : v.text.replace(/\{([^{}]+)\}/g, (_, p: string) => asText(read(p.trim(), ctx)))
    const keys = k.split(".")
    let at = out
    for (const x of keys.slice(0, -1)) at = (at[x] ??= {}) as Record<string, unknown>
    at[keys.at(-1)!] = val
  }
  return out
}

const TOTAL = /^(total|total_?results|total_?count|result_?size_?estimate|count)$/i
/** How many items a read answered: its largest list (one or two levels down), or the total the app says it has when that
 *  is larger (a try asks for a few items only), else null. */
export function countOf(result: unknown, o: { total?: boolean } = {}): number | null {
  let best: number | null = null
  const look = (x: unknown, d: number) => {
    if (Array.isArray(x)) { best = Math.max(best ?? 0, x.length); return }
    if (o.total && x && typeof x === "object") for (const [k, y] of Object.entries(x as Record<string, unknown>)) if (TOTAL.test(k) && typeof y === "number" && Number.isFinite(y) && y > 0 && Object.values(x as Record<string, unknown>).some(Array.isArray)) best = Math.max(best ?? 0, y)
    if (x && typeof x === "object" && d < 2) for (const y of Object.values(x as Record<string, unknown>)) look(y, d + 1)
  }
  look(typeof result === "string" ? (() => { try { return JSON.parse(result) } catch { return result } })() : result, 0)
  return best
}

/** Runs the plan's read steps in order, each once, as a run would. Stops at the first step that changes anything:
 *  what comes after it cannot be tried without doing it. */
export async function tryReads(plan: Plan, o: { event?: unknown; run: Runner; now?: number; few?: number; waitMs?: number; tz?: string; schedule?: Sched | null; look?: number }): Promise<Tried[]> {
  const ctx = { event: o.event, window: plan.window ? windowAt(plan.window, o.now, o.tz, o.schedule, o.look) : undefined, steps: {} as Record<string, unknown> }
  const out: Tried[] = [], until = o.waitMs ? Date.now() + o.waitMs : Infinity
  for (const s of plan.steps) {
    if (s.type === "action" && !isRead(s)) break
    if (s.type !== "action") continue
    const inputs = resolve(s.fields, ctx)
    if (o.few) fewer(inputs, o.few)
    try {
      const left = until - Date.now()
      const result = left === Infinity ? await o.run(s.app, s.action, inputs) : await Promise.race([o.run(s.app, s.action, inputs), new Promise(r => setTimeout(() => r(SLOW), Math.max(0, left)).unref?.())])
      if (result === SLOW) { out.push({ step: s.name, say: s.say, app: s.app, action: s.action, inputs, ok: true, empty: false, count: null, slow: true }); break }
      ctx.steps[s.name] = result
      out.push({ step: s.name, say: s.say, app: s.app, action: s.action, inputs, ok: true, empty: isEmpty(result), count: countOf(result, { total: !!o.few }), result, ...(o.few ? { few: o.few } : {}) })
    } catch (err) {
      const b = (err as { body?: { errorMsg?: { message?: string }; message?: string } }).body
      out.push({ step: s.name, say: s.say, app: s.app, action: s.action, inputs, ok: false, empty: false, count: null, error: String(b?.errorMsg?.message ?? b?.message ?? (err as Error).message).slice(0, 300) })
    }
  }
  return out
}

const SLOW = Symbol("slow")
const SIZE = /^(max|max_?results|max_?records|limit|per_?page|page_?size|size|number_?of_?(results|records|items))$/i
/** A try asks for a few items only (a size field at any depth, lowered to `n`): it shows the read works and finds
 *  something, and the app's total says how many. A big page made the try the slowest part of a draft (P45). */
export function fewer(inputs: Record<string, unknown>, n: number) {
  for (const [k, v] of Object.entries(inputs)) {
    if (v && typeof v === "object" && !Array.isArray(v)) fewer(v as Record<string, unknown>, n)
    else if (SIZE.test(k) && (v === "" || v === undefined || !(Number(v) <= n))) inputs[k] = n
  }
}

/** Paths later steps read from a tried step that its real answer does not have ("search.messages" when Gmail answered
 *  "emails"). Only for steps that answered something. */
export function missingPaths(plan: Plan, tried: Tried[]): string[] {
  const real = new Map(tried.filter(t => t.ok && !t.empty).map(t => [t.step, pathsOf(t.result)]))
  const paths: string[] = []
  const add = (p: Path) => { const [h, ...r] = p.split("."); if (real.has(h) && r.length && !real.get(h)![r.join(".")]) paths.push(p) }
  const inValue = (v: Value) => ("from" in v ? [v.from] : "text" in v ? [...v.text.matchAll(/\{([^{}]+)\}/g)].map(m => m[1].trim()) : [])
  const calcPaths = (c: Calc): Path[] => ("count" in c ? [c.count] : "sum" in c ? [c.sum] : "join" in c ? [c.join] : "filter" in c ? [c.filter] : "date" in c ? (c.date === "now" ? [] : [c.date]) : "number" in c ? [c.number] : "math" in c ? [c.a, c.b].filter((x): x is string => typeof x === "string") : inValue(c as Value))
  for (const s of plan.steps) {
    if ("when" in s && s.when) testsOf(s.when).forEach(t => add(t.path))
    if ("each" in s && s.each) add(s.each.over)
    if (s.type === "ai") s.from.forEach(add)
    else if (s.type === "action") Object.values(s.fields).flatMap(inValue).forEach(add)
    else if (s.type === "run" || s.type === "tool") Object.values(s.values ?? {}).flatMap(inValue).forEach(add)
    else if (s.type === "api") inValue(s.url).forEach(add)
    else if (s.type === "filter") testsOf(s.cond).forEach(t => add(t.path))
    else if (s.type === "set") Object.values(s.values).flatMap(calcPaths).forEach(add)
  }
  return [...new Set(paths)]
}

/** A lookup with nothing to search by (P203, D416, 10 Dec): a read step whose field takes its value from an earlier read
 *  that failed, found nothing, or has no value at that path, so the try ran it blank. HubSpot's deal event carries no company
 *  or contact and no viaSocket HubSpot action reads a deal's associations, so C04's plan searched companies by a blank name
 *  and contacts by a missing id, and was called tested because its filter stopped the test first. Reported when the lookup
 *  then failed or found nothing, or when the blank field is one it searches by (a name, an id, an email, a query). Only
 *  earlier reads count: a set or AI step is not worked out by `tryReads`, so a value from one is never called blank here. */
export type BlankLookup = { step: string; say: string; field: string; from: Path; source: string; why: "failed" | "empty" | "no value" }
const SEARCH_KEY = /(^|[_.])(id|ids|name|email|query|search|key|q)$|_id$|Id$|Name$/
const blank = (v: unknown) => v === undefined || v === null || (typeof v === "string" && !v.trim()) || (Array.isArray(v) && !v.length)
const valueAt = (o: Record<string, unknown>, key: string) => key.split(".").reduce<unknown>((x, k) => (x && typeof x === "object" ? (x as Record<string, unknown>)[k] : undefined), o)
export function blankLookups(plan: Plan, tried: Tried[]): BlankLookup[] {
  const by = new Map(tried.map(t => [t.step, t]))
  const steps = Object.fromEntries(tried.filter(t => t.ok && !t.slow).map(t => [t.step, t.result]))
  const out: BlankLookup[] = []
  for (const s of plan.steps) {
    const t = by.get(s.name)
    if (!t || t.slow || s.type !== "action") continue
    for (const [k, v] of Object.entries(s.fields)) {
      const paths = "from" in v ? [v.from] : "text" in v ? [...v.text.matchAll(/\{([^{}]+)\}/g)].map(m => m[1].trim()) : []
      const own = paths.filter(p => { const h = by.get(p.split(".")[0]); return !!h && h.step !== s.name })
      if (!own.length || !blank(valueAt(t.inputs, k))) continue
      // a text with words around its values is never blank as a whole; every value it reads must be
      if ("text" in v && own.some(p => !blank(read(p, { steps })))) continue
      if (!(!t.ok || t.empty || SEARCH_KEY.test(k))) continue
      const from = own[0], src = by.get(from.split(".")[0])!
      out.push({ step: s.name, say: s.say, field: k, from, source: src.say, why: !src.ok ? "failed" : src.empty ? "empty" : "no value" })
    }
  }
  return out
}
/** The refusal for each, naming the fix: read it from a path that has a value, or ask, never a plan that searches by nothing. */
export function blankWords(b: BlankLookup): string {
  const why = b.why === "failed" ? `"${b.source}" did not work` : b.why === "empty" ? `"${b.source}" found nothing` : `"${b.source}" has no value at ${b.from}`
  return `"${b.say}" has nothing to search by: its ${b.field} comes from ${b.from}, which was blank on the real data (${why}). A lookup that searches by nothing is never tested and never works`
}
export const BLANK_NEXT = "Read each from a path that has a value on the real data, then write_plan again. If nothing that comes in, and no read the app offers, holds it (an app that does not say which company or contact belongs to a deal), the app cannot reach it: call ask_person with one plain question (where to find it, or what to use instead), never a plan that searches by a blank value."

/** What a tried step found, in a few plain words for its card and its chat. */
/** The window's words after "found …": "in the last 24 hours", but "since the last run" or "today" as they are, and anything
 *  else in brackets (bench, 9 Dec: the card read "found nothing in since the last run"). */
export const inWindow = (say: string) => (/^(the|last|past|next)\b/i.test(say) ? ` in ${say}` : /^(since|from|between|before|after|over|during|for|in|within|until|today|yesterday|tomorrow|tonight|this|each|every)\b/i.test(say) ? ` ${say}` : ` (${say})`)

export function triedWords(t: Tried, window?: { say: string; ahead_minutes?: number }): string {
  if (t.slow) return "Not tried yet: the app was slow to answer. The first run shows what it finds"
  if (!t.ok) return `Tried now: it did not work (${t.error})`
  // a window that looks ahead was read 7 days on for the try, so the words say so
  const where = window ? `${inWindow(window.say)}${window.ahead_minutes !== undefined ? ` (looking up to ${Math.round(TEST_AHEAD_MS / 86_400_000)} days ahead for this try)` : ""}` : ""
  if (t.empty) return `Tried now: found nothing${where}`
  const more = t.few && t.count !== null && t.count >= t.few ? " or more" : ""
  return `Tried now: found ${t.count ?? "an answer"}${more}${t.count !== null ? (t.count === 1 && !more ? " item" : " items") : ""}${where}`
}

/** Subjects (or titles, names) of what a read found, for the receipt and checks. */
export function titlesOf(result: unknown, n = 50): string[] {
  const p = pageOf(result, 1, n, 1)
  const rows = p.paged ? ((p.answer.rows as unknown[]) ?? []) : []
  return rows.map(r => (r && typeof r === "object" ? String((r as Record<string, unknown>).subject ?? (r as Record<string, unknown>).title ?? (r as Record<string, unknown>).name ?? "") : "")).filter(Boolean)
}

export const readSteps = (plan: Plan): Step[] => plan.steps.filter(isRead)
