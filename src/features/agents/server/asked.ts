// What the person asked for, read from draft_agent's fields: the kind they named and whether a run starts on an
// app event. Pure, tested in asked.test.ts.

/** The kind the person named in their own words (draft_agent's asked_for), or null when they named none. */
export function kindAsked(words: string): string | null {
  const w = words.trim().toLowerCase()
  if (!w || /^(none|no|any|unsure|-)$/.test(w)) return null
  if (/automat/.test(w)) return "automation"
  if (/browser/.test(w)) return "browser"
  if (/\bapp\b/.test(w)) return "app"
  if (/agent/.test(w)) return "agent"
  return null
}

const DAYS = "day|morning|evening|night|week|weekday|weekend|month|hour|monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|wed|thu|fri|sat|sun"
/** A start that is an app event ("a new row in my sheet", "when a payment comes in"), not a schedule or a request. */
export function startsOnEvent(starts: string): boolean {
  const s = starts.trim()
  if (!s) return false
  if (new RegExp(`\\b(when (i|you|the person|they) asks?|only when asked|on request|manually|(every|each) (other )?(${DAYS})s?\\b|daily|weekly|monthly|hourly|at \\d)`, "i").test(s)) return false
  return /\b(new|added|updated|changed|arrives?|comes? in|received|submitted|created|replied|replies|each|every|whenever|as soon as)\b/i.test(s)
}

/** Which of its apps an AI agent watches for a start like "a new email": the app the words name, a mail app for mail, else its
 *  only app. Null when it names none. */
export function watchedApp(starts: string, apps: string[]): string | null {
  const list = apps.map(a => a.trim().toLowerCase()).filter(Boolean)
  const s = starts.toLowerCase()
  const named = list.find(a => a.split(/[-_]/).every(w => s.includes(w)))
  if (named) return named
  if (/\b(e-?mails?|mail|inbox)\b/.test(s)) return list.find(a => /mail|outlook/.test(a)) ?? null
  return list.length === 1 ? list[0] : null
}
