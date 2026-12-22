// A13 (D419, 10 Dec): run cost trims. Pure, tested in trim.test.ts.
// 1. An oversize tool answer is cut before it reaches the model: viaSocket sends every earlier tool answer of a run again
//    on each model round, so one 200-row read is paid for on every later step. The longest list is cut to its first rows
//    and the answer says how many there were and how to get at the rest (a filter, or run_code over the whole list).
// 2. The same call failing the same way twice is not made a third time: it is answered at once, so a loop stops costing.

/** An answer over this many characters (as JSON) is cut. About 3,000 tokens. */
export const ANSWER_MAX = 12_000
/** Rows always kept from a cut list, when they fit. */
export const ROWS_MIN = 3
/** A single text longer than this is cut once the list is cut and the answer is still over. */
export const TEXT_MAX = 2_000

type Found = { path: (string | number)[]; list: unknown[] }
/** The longest list in an answer, at most three levels in. */
function longest(v: unknown, path: (string | number)[] = [], depth = 0): Found | null {
  let best: Found | null = Array.isArray(v) && v.length > ROWS_MIN ? { path, list: v } : null
  if (depth >= 3 || !v || typeof v !== "object") return best
  for (const [k, x] of Array.isArray(v) ? v.map((x, i) => [i, x] as const) : Object.entries(v)) {
    const f = longest(x, [...path, k], depth + 1)
    if (f && (!best || JSON.stringify(f.list).length > JSON.stringify(best.list).length)) best = f
  }
  return best
}
function setAt(v: unknown, path: (string | number)[], to: unknown): unknown {
  if (!path.length) return to
  const [k, ...rest] = path
  if (Array.isArray(v)) { const c = v.slice(); c[k as number] = setAt(c[k as number], rest, to); return c }
  return { ...(v as Record<string, unknown>), [k]: setAt((v as Record<string, unknown>)[k as string], rest, to) }
}
const cutTexts = (v: unknown): unknown => typeof v === "string" ? (v.length > TEXT_MAX ? `${v.slice(0, TEXT_MAX)}… (cut: ${v.length} characters)` : v)
  : Array.isArray(v) ? v.map(cutTexts) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cutTexts(x)])) : v

/** The answer as the model gets it: unchanged when it fits; otherwise the longest list cut to the rows that fit (at least
 *  ROWS_MIN) with a `trimmed` note, then long texts cut. `cut` says whether anything was cut (for the trace). */
export function trimAnswer(answer: unknown, max = ANSWER_MAX): { answer: unknown; cut: boolean } {
  const size = (x: unknown) => JSON.stringify(x ?? null).length
  if (size(answer) <= max) return { answer, cut: false }
  let out = answer
  const f = longest(answer)
  if (f) {
    let keep = f.list.length
    // halve, then step down, until it fits or only ROWS_MIN are left
    while (keep > ROWS_MIN && size(setAt(answer, f.path, f.list.slice(0, keep))) > max * 0.9) keep = Math.max(ROWS_MIN, keep > 20 ? Math.floor(keep / 2) : keep - 1)
    out = setAt(answer, f.path, f.list.slice(0, keep))
    const where = f.path.length ? ` (at ${f.path.join(".")})` : ""
    const note = { total: f.list.length, shown: keep, next: `Only the first ${keep} of ${f.list.length} are shown${where}. To work over all of them, use a filter or a smaller page, or count, sort and pick with run_code over the whole list; never report the rest as missing.` }
    out = out && typeof out === "object" && !Array.isArray(out) ? { ...(out as object), trimmed: note } : { result: out, trimmed: note }
  }
  if (size(out) > max) out = cutTexts(out)
  return { answer: out, cut: size(out) !== size(answer) }
}

/** Repeated failures in a run: the same call (by its key) failing with the same error twice is not made a third time. */
export const FAILS_MAX = 2
export function failKey(err: string) { return err.replace(/\d{3,}/g, "#").replace(/\s+/g, " ").trim().slice(0, 160).toLowerCase() }
