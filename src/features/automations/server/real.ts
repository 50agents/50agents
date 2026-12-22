// Every choice from the person's account in a plan is a real one (the team's live retry, 22 Nov: a Google Docs step reached
// "ready" with its folder set to the word "yeppa" and no document; the test holds writes back, so nothing ever tried it).
// Before a plan is tested, each account field it sets by hand (a sheet, a tab, a folder, a channel, a user) is looked up in
// the account's real list, or in what this build made. Pure apart from the lister, so it is tested with a stand-in.
import { fixedOf, type Plan } from "./plan"
import type { Field } from "./design"

export type Lister = (app: string, key: string, field: string, chosen: Record<string, unknown>, search?: string) => Promise<{ options: { label: string; value: unknown }[]; more: boolean; error?: string }>

const same = (a: unknown, b: unknown) => String(a) === String(b) || JSON.stringify(a) === JSON.stringify(b)
/** Every string inside what `make` answered (the new spreadsheet's id, its tab's id): those are real too. */
export function idsIn(made: unknown[]): string[] {
  const out = new Set<string>()
  const walk = (v: unknown, depth: number): void => {
    if (depth > 6 || v === null || v === undefined) return
    if (typeof v === "string" || typeof v === "number") { out.add(String(v)); return }
    if (Array.isArray(v)) { v.forEach(x => walk(x, depth + 1)); return }
    if (typeof v === "object") for (const x of Object.values(v as Record<string, unknown>)) walk(x, depth + 1)
  }
  made.forEach(m => walk(m, 0))
  return [...out]
}

/** What a plan sets by hand in a field: its fixed value (a list read from JSON), or nothing for a value from the event or a template. */
function handSet(v: unknown): unknown[] | null {
  if (v === undefined || v === null || v === "") return null
  if (typeof v === "object" && !Array.isArray(v)) {
    if (!("fixed" in (v as object))) return null
    const x = fixedOf(v as never)
    return x === undefined || x === null || x === "" ? null : Array.isArray(x) ? x : [x]
  }
  return Array.isArray(v) ? v : [v]
}

/** The account choices in a plan that are not real, each in words for the builder. Unknown (the list could not be read, or
 *  it is longer than one page and a search did not find it) is never called wrong. */
export async function notReal(plan: Plan, fieldsOf: (app: string, key: string, event: boolean) => Field[] | undefined, list: Lister, made: string[]): Promise<string[]> {
  const targets = [
    ...plan.starts.flatMap(s => (s.type === "event" ? [{ say: s.say, app: s.app, key: s.event, values: (s.inputs ?? {}) as Record<string, unknown>, event: true }] : [])),
    ...plan.steps.flatMap(s => (s.type === "action" ? [{ say: s.say, app: s.app, key: s.action, values: s.fields as Record<string, unknown>, event: false }] : [])),
  ]
  const jobs: Promise<string | null>[] = []
  for (const t of targets) for (const f of fieldsOf(t.app, t.key, t.event) ?? []) {
    if (!f.fromAccount) continue
    const vals = handSet(t.values[f.key])
    if (!vals) continue
    const chosen = Object.fromEntries((f.needs ?? []).flatMap(k => { const v = handSet(t.values[k]); return v ? [[k, v.length === 1 ? v[0] : v]] : [] }))
    jobs.push((async () => {
      let left = vals.filter(x => !made.includes(String(x)))
      if (!left.length) return null
      const o = await list(t.app, t.key, f.key, chosen).catch(() => null)
      if (!o || (o.error && !o.options.length)) return null
      left = left.filter(x => !o.options.some(op => same(op.value, x)))
      if (left.length && o.more) {
        // a long list: look each one up by search before calling it wrong
        const found = await Promise.all(left.map(x => list(t.app, t.key, f.key, chosen, String(x)).then(r => r.options.some(op => same(op.value, x) || same(op.label, x))).catch(() => true)))
        left = left.filter((_, i) => !found[i])
        if (left.length) return null // still unsure on a long list: not called wrong
      }
      if (!left.length) return null
      const some = o.options.slice(0, 5).map(op => op.label).join(", ")
      const label = f.label || f.key
      return `"${t.say}": ${label} is set to ${left.map(x => `"${String(x)}"`).join(", ")}, which is not one of their real ${label.toLowerCase()} choices${some ? ` (some real ones: ${some})` : ""}. Use a real one from read_action's choices, the id of what make answered, or call setup to ask the person.`
    })())
  }
  return (await Promise.all(jobs)).filter((x): x is string => !!x)
}

/** Words a finished step never says about itself (the team's live retry, 22 Nov: "…; the new yeppa folder, document and tab still
 *  need to be available" was a step's own words on a plan called ready). */
const UNFINISHED = /\b(still (need|needs|has to|have to|must)|need(s)? to be (made|created|available|set ?up|chosen|connected|filled)|not (yet )?(made|created|available|chosen|connected|set ?up)|is missing|are missing|placeholder|to be (filled|chosen|decided|confirmed)|tbd|todo)\b/i
/** The steps whose own words say something is not there yet, each in words for the builder. */
export function unfinished(plan: Plan): string[] {
  return [...plan.starts.map(s => s.say), ...plan.steps.map(s => s.say)].filter(x => UNFINISHED.test(x ?? ""))
    .map(x => `"${x}" says something is not there yet. A plan is ready only when every step can run now: make or choose what it needs (call setup to ask the person), then write it again.`)
}
