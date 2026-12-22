// The form's values, no React (tested in values.test.ts).

/** Up to 6 options of up to 24 characters show as taps; more, or longer, as a list to pick from. */
export const asTaps = (options: string[]) => options.length <= 6 && options.every(o => o.length <= 24)
/** While picking, a multiselect keeps its picks one per line (no option holds a line break), in the options' order. */
export const joinPicks = (options: string[], picked: Set<string>) => options.filter(o => picked.has(o)).join("\n")
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
/** The picks in a kept value (one per line) or in Captain's own default ("A, B" or "A; B"): an option counts when it stands
 *  whole between separators, so "Smith, John" is found as one option. */
export function splitPicks(options: string[], value: string) {
  const lines = value.split("\n").map(s => s.trim()).filter(Boolean)
  if (lines.every(l => options.includes(l))) return new Set(lines) // our own kept value, or one whole option
  return new Set(options.filter(o => new RegExp(`(^|[\\n,;]\\s*)${esc(o)}\\s*($|[\\n,;])`).test(value)))
}
/** What Captain gets: the picks joined by ", ", or by "; " when a picked option has a comma in it. */
export const picksOut = (options: string[], value: string) => { const p = options.filter(o => splitPicks(options, value).has(o)); return p.join(p.some(o => o.includes(",")) ? "; " : ", ") }
/** datetime-local gives "2026-12-01T09:00"; Captain gets "2026-12-01 09:00". */
export const datetimeOut = (v: string) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v) ? v.replace("T", " ") : v
/** Captain's "2026-12-01 09:00" (or ISO) as the pick's own value; any other default is passed on as it came, so it is never lost. */
export const datetimeIn = (v: string) => /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(v) ? v.replace(" ", "T").slice(0, 16) : v
