// The automation builder's credit caps ("make it a 1000 from 500 and add a control in the operator panel for
// me to adjust this whenever i want"): what one build may spend, and what one owner's builds may spend in a day. One pair for
// all of 50agents, kept in the first workspace's kv, so the operator changes them from Settings › Usage without a deploy.
// Read at every budget check; anything missing or out of bounds falls back to the defaults.
import { kv } from "@/server/db"
import { inWorkspace, legacy } from "@/server/workspace"

export type Caps = { build: number; day: number }
export const CAPS_KEY = "automations:caps"
export const DEFAULT_CAPS: Caps = { build: 1000, day: 2000 }
export const CAP_MIN = 50, CAP_MAX = 10_000

const whole = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= CAP_MIN && n <= CAP_MAX

/** Why a pair is refused, in plain words, else null. Per build at most the day cap. */
export function capsError(c: { build?: unknown; day?: unknown }): string | null {
  if (!whole(c.build) || !whole(c.day)) return `Both are whole numbers from ${CAP_MIN} to ${CAP_MAX.toLocaleString("en-US")}.`
  if (c.build > c.day) return "A build's limit can be at most the day's limit."
  return null
}

/** The caps in force now: the operator's, else the defaults. */
export function caps(): Caps {
  try {
    const c = inWorkspace(legacy(), undefined, () => kv.get<Partial<Caps> | null>(CAPS_KEY, null))
    return c && !capsError(c) ? { build: c.build!, day: c.day! } : DEFAULT_CAPS
  } catch { return DEFAULT_CAPS }
}

/** Keeps a new pair; the caller has checked it with `capsError`. */
export function setCaps(c: Caps) { inWorkspace(legacy(), undefined, () => kv.set(CAPS_KEY, { build: c.build, day: c.day })) }
