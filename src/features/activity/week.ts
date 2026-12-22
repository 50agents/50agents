// The recap's week: from Monday 00:00 in the workspace's time zone. Pure (tested in week.test.ts).

/** The zone's offset from UTC at an instant, in ms (positive east of UTC). */
function offset(at: Date, tz: string) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" }).formatToParts(at).map(x => [x.type, x.value]))
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(at.getTime() / 1000) * 1000
}

/** Monday 00:00 of the week `now` falls in (weeksBack 1: the week before), in `tz`, as an instant. */
export function weekStart(now: Date, tz: string, weeksBack = 0): Date {
  const local = new Date(now.getTime() + offset(now, tz)) // its wall clock, read with UTC getters
  const daysFromMonday = (local.getUTCDay() + 6) % 7
  const midnight = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() - daysFromMonday - 7 * weeksBack)
  return new Date(midnight - offset(new Date(midnight), tz))
}

/** This week (Monday to now) or last week (Monday to Monday). */
export function weekRange(now: Date, tz: string, which: "this" | "last") {
  return which === "this" ? { since: weekStart(now, tz), until: now } : { since: weekStart(now, tz, 1), until: weekStart(now, tz) }
}
