// A lookup answer the builder reads, made smaller without losing a field or an action (P167, 1 Dec, manager's call 2). Every turn's
// answers stay in the conversation and are sent again with each later turn, so a field list of 6,500 characters is paid for in every
// turn after it (rerun 5: a turn cost 12 credits at first and 35 at the end). Cutting the text off would lose fields silently, so
// the explaining text is shortened step by step, longest first, until the answer fits its budget; keys, labels, types, what is
// required, what a field waits on, its options and its presets are never touched. The full fields stay in the build's memory for
// the checks; only what the model reads is compact. Pure, tested in compact.test.ts.
import type { Field } from "./design"

export const LOOKUP_BUDGET = 2500

const clip = (s: string | undefined, n: number) => (s && s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s)
/** The fields with their text shortened to a level: 0 as they are, 1 to 3 shorter. A required field keeps more of its help. */
function level(fields: Field[], n: 0 | 1 | 2 | 3): Field[] {
  if (n === 0) return fields
  const help = [0, 120, 80, 0][n], reqHelp = [0, 160, 120, 90][n], when = [0, 220, 160, 120][n]
  return fields.map(f => {
    const keep = f.required ? reqHelp : help
    const { help: h, when: w, shownWhen: sw, ...rest } = f
    return { ...rest, ...(keep && h ? { help: clip(h, keep) } : {}), ...(w ? { when: clip(w, when) } : {}), ...(sw && n < 3 ? { shownWhen: clip(sw, 80) } : {}),
      ...(f.options && f.options.length > 12 ? { options: f.options.slice(0, 12) } : {}) } as Field
  })
}
/** A field list for the model: as is when it fits `budget` characters, else the shortest level that does (the last, if none). */
export function compactFields(fields: Field[], budget = LOOKUP_BUDGET): Field[] {
  let out = fields
  for (const n of [0, 1, 2, 3] as const) { out = level(fields, n); if (JSON.stringify(out).length <= budget) return out }
  return out
}

type Item = { key: string; name?: string; about?: string }
/** The events or actions of an app for the model: every key and name, the description shortened until the list fits. */
export function compactItems<T extends Item>(items: T[], budget = LOOKUP_BUDGET): T[] {
  for (const n of [160, 100, 60, 30, 0]) {
    const out = items.map(i => ({ ...i, ...(i.about && n ? { about: clip(i.about, n) } : {}) })) as T[]
    if (n === 0) for (const o of out) delete (o as Item).about
    if (JSON.stringify(out).length <= budget) return out
  }
  return items.map(i => { const { about: _a, ...rest } = i; return rest as T })
}
