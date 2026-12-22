// Times and days on chat messages, and "Made <date>" on an agent page (D340, 26 Nov). Pure and client-safe: the zone is the
// workspace's (settings/workspace), and a zone the browser does not know falls back to the browser's own.

const okZone = (tz?: string) => {
  if (!tz) return undefined
  try { new Intl.DateTimeFormat("en", { timeZone: tz }); return tz } catch { return undefined }
}

/** "11:42 AM" in the zone; "" when there is no time or it is not a date. */
export function timeOf(iso: string | undefined | null, tz?: string): string {
  const d = iso ? new Date(iso) : null
  if (!d || Number.isNaN(d.getTime())) return ""
  return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", timeZone: okZone(tz) })
}

/** The calendar day in the zone, as "2026-11-26"; "" when it is not a date. */
export function dayKey(iso: string | undefined | null, tz?: string): string {
  const d = iso ? new Date(iso) : null
  if (!d || Number.isNaN(d.getTime())) return ""
  return new Intl.DateTimeFormat("en-CA", { timeZone: okZone(tz), year: "numeric", month: "2-digit", day: "2-digit" }).format(d)
}

export const sameDay = (a: string | undefined | null, b: string | undefined | null, tz?: string) => {
  const x = dayKey(a, tz)
  return !!x && x === dayKey(b, tz)
}

/** "23 Nov", with the year when it is not this year (`now` decides). */
export function dateWords(iso: string, tz?: string, now: Date = new Date()): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ""
  const z = okZone(tz)
  const year = (x: Date) => new Intl.DateTimeFormat("en", { timeZone: z, year: "numeric" }).format(x)
  const other = year(d) !== year(now)
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(other ? { year: "numeric" } : {}), timeZone: z })
}

/** "Today", "Yesterday", else "Mon 23 Nov" (the year added when not this year). */
export function dayLabel(iso: string, tz?: string, now: Date = new Date()): string {
  const key = dayKey(iso, tz)
  if (!key) return ""
  if (key === dayKey(now.toISOString(), tz)) return "Today"
  if (key === dayKey(new Date(now.getTime() - 86_400_000).toISOString(), tz)) return "Yesterday"
  const d = new Date(iso), z = okZone(tz)
  const wd = d.toLocaleDateString("en-GB", { weekday: "short", timeZone: z })
  return `${wd} ${dateWords(iso, tz, now)}`
}

/** "Monday 23 November 2026, 6:14 PM" for a tooltip. */
export function fullWhen(iso: string, tz?: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ""
  const z = okZone(tz)
  const wd = d.toLocaleDateString("en-GB", { weekday: "long", timeZone: z })
  return `${wd} ${d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: z })}, ${timeOf(iso, tz)}`
}
