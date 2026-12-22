// The real item a test runs on must be the newest one the start's own settings let in (P160 flag 2, 1 Dec). The builder reads
// the event while it is still working out the plan, often with no settings, and the person's picks on the set-up card (a
// label, a sender, a subject) come after, so the test ran on whatever arrived last (an Instagram notification for a start
// that is "emails from Priya"). Before the test, each real event is read again with the plan's own start settings when they
// differ from what it was read with. Pure apart from `read`; tested in reread.test.ts.
import { isEmptyEvent, isSampleEvent } from "./shape"

export type Seen = { real: boolean; sample: unknown; settings?: Record<string, unknown> }
type Start = { type: string; app?: string; event?: string; inputs?: Record<string, unknown> }

const blank = (v: unknown): boolean => v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length) || (!!v && typeof v === "object" && !Array.isArray(v) && Object.values(v).every(blank))
/** Settings as the start would send them: dotted keys nested, empty values gone, keys in order. */
export function nest(flat: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(flat)) {
    const keys = k.split(".")
    let at = out
    for (const x of keys.slice(0, -1)) at = (at[x] && typeof at[x] === "object" ? at[x] : (at[x] = {})) as Record<string, unknown>
    at[keys.at(-1)!] = v
  }
  return out
}
export function clean(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(clean)
  if (x && typeof x === "object") return Object.fromEntries(Object.entries(nest(x as Record<string, unknown>)).filter(([, v]) => !blank(v)).sort(([a], [b]) => a < b ? -1 : 1).map(([k, v]) => [k, clean(v)]))
  return x
}
export const sameSettings = (a: unknown, b: unknown) => JSON.stringify(clean(a ?? {})) === JSON.stringify(clean(b ?? {}))

/** Reads again each real event whose start settings differ from the ones it was read with. `read` answers the newest item the
 *  settings let in, or null when none does or it could not be read; then the old item stays, as the best there is. Returns
 *  the events read again that gave a new item. */
export async function rereadForPlan(events: Record<string, Seen>, starts: Start[], read: (app: string, event: string, settings: Record<string, unknown>) => Promise<unknown>): Promise<string[]> {
  const done: string[] = []
  for (const s of starts) {
    if (s.type !== "event" || !s.app || !s.event) continue
    const k = `${s.app}:${s.event}`, seen = events[k]
    if (!seen?.real || sameSettings(seen.settings, s.inputs)) continue
    const got = await read(s.app, s.event, s.inputs ?? {}).catch(() => null)
    if (got && !isEmptyEvent(got) && !isSampleEvent(got)) { events[k] = { real: true, sample: got, settings: s.inputs ?? {} }; done.push(k) }
    else seen.settings = s.inputs ?? {} // nothing matches (or it could not be read): do not ask again for these settings
  }
  return done
}
