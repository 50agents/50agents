// What an event looks like when no real one can be read yet (P34, 16 Nov): an empty sheet has no row, a new inbox no
// email. The planner then plans from the event's shape: viaSocket's example output for that event (`sample_output` in
// the catalog), with the columns the person named in place of the example's own. Pure, tested in shape.test.ts.

/** True when what sampleEvent gave is no event at all. */
/** The words viaSocket's (and the apps') own samples carry, seen on live: HubSpot's "Brian Halligan (Sample Contact)",
 *  Trello's "This is a sample payload", Calendly's "This data is only sample of an original data", Typeform's "This is the
 *  sample response of original data". Never the bare word: "Sample invoice" in a real Gmail subject is real
 *  (test-honest-1208). A new sample text seen on live is added here. */
export const SAMPLE_TEXTS: RegExp[] = [
  /\(sample [a-z][a-z ]{1,30}\)\s*$/i, // a name ending "(Sample Contact)", "(Sample Deal)"
  /\bthis is an? sample (payload|response|data|event)\b/i,
  /\bthis is the sample (payload|response|data|event)\b/i,
  /\bthis data is only (an? )?sample\b/i,
  /\bsample (response|data) of (an? )?original data\b/i,
]
/** viaSocket's own sample of an event, not a real one: marked by viasocketHelp (Calendly), or a value in one of its known
 *  sample texts (`SAMPLE_TEXTS`; live tests, 21 Nov: HubSpot and Trello samples passed as real, so Run now pushed them
 *  through the real steps). Any app; never per app. */
export function isSampleEvent(x: unknown): boolean {
  if (!x || typeof x !== "object") return false
  if ("viasocketHelp" in (x as object)) return true
  const strings: string[] = []
  const walk = (v: unknown, d: number) => { if (strings.length > 400 || d > 5) return; if (typeof v === "string") strings.push(v); else if (v && typeof v === "object") for (const y of Object.values(v as object)) walk(y, d + 1) }
  walk(x, 0)
  return strings.some(v => SAMPLE_TEXTS.some(r => r.test(v)))
}

export function isEmptyEvent(x: unknown): boolean {
  if (x === null || x === undefined || x === "") return true
  if (Array.isArray(x)) return x.length === 0
  if (typeof x === "object") {
    const v = Object.values(x as Record<string, unknown>)
    return v.length === 0 || v.every(isEmptyEvent)
  }
  return false
}

/**
 * The event's shape to plan from: the catalog's example, with a row's `values` (Google Sheets and other row events)
 * rebuilt from the named columns, so a step can read `event.values.Email`. Null when there is nothing to plan from.
 * Never kept for Run now: it is not a real event.
 */
export function shapeOf(example: unknown, columns: string[] = []): Record<string, unknown> | null {
  if (!example || typeof example !== "object" || Array.isArray(example)) return null
  const out = JSON.parse(JSON.stringify(example)) as Record<string, unknown>
  const cols = [...new Set(columns.map(c => String(c).trim()).filter(Boolean))].slice(0, 40)
  if (cols.length && out.values && typeof out.values === "object" && !Array.isArray(out.values)) out.values = Object.fromEntries(cols.map(c => [c, ""]))
  return Object.keys(out).length ? out : null
}
