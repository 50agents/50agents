// Which records a crew member is due to work on, by what starts it (pure; tested in crew.test.ts). A member is given a
// record once for each start: once when it is added, once each time the field becomes the value, once for each date
// it goes quiet on. What it was given is remembered as a mark per record.
import { meets, valueOf, type Duty, type Rec } from "./spec"

const DAY = 86_400_000
/** At most this many records per run, so a big import never makes one huge run; the rest come next time. */
export const BATCH = 10

/** The records to give a duty now, and the mark to remember for each. `since`: when its member was made. */
export function due(m: Duty, recs: Rec[], seen: Map<number, string>, since: string, now = Date.now()): { rec: Rec; mark: string }[] {
  const st = m.starts
  if (st.on === "schedule") return []
  const out: { rec: Rec; mark: string }[] = []
  for (const r of recs) {
    if (r.list !== st.list) continue
    if (st.on === "added") {
      if (r.createdAt < since || seen.has(r.id) || !meets(r, st.where, now)) continue
      out.push({ rec: r, mark: "added" })
    } else if (st.on === "changed") {
      const v = String(valueOf(r, st.field) ?? "")
      if (v.toLowerCase() !== st.to.toLowerCase() || seen.get(r.id) === `is:${v}`) continue
      out.push({ rec: r, mark: `is:${v}` })
    } else {
      const v = valueOf(r, st.field), t = typeof v === "string" ? new Date(v).getTime() : NaN
      if (!Number.isFinite(t) || now - t < st.days * DAY || !meets(r, st.where, now) || seen.get(r.id) === `quiet:${v}`) continue
      out.push({ rec: r, mark: `quiet:${v}` })
    }
  }
  return out.slice(0, BATCH)
}

/** Records already in a "changed" member's state when it is made are not news: their marks, set at build. */
export function baseline(m: Duty, recs: Rec[]): { record: number; mark: string }[] {
  const st = m.starts
  if (st.on !== "changed") return []
  return recs.filter(r => r.list === st.list).map(r => ({ record: r.id, mark: `is:${String(valueOf(r, st.field) ?? "")}` }))
}

/** A scheduled duty's own due rule (each duty keeps its own, so a daily and a weekly one never collide): due when today
 *  is one of its days, its time has come in the workspace's zone, and it has not run today. `last` is the day it last ran. */
export function scheduleDue(d: Duty, last: string | null, now = new Date(), tz = "Asia/Kolkata"): string | null {
  const st = d.starts
  if (st.on !== "schedule") return null
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now).map(x => [x.type, x.value]))
  const today = `${p.year}-${p.month}-${p.day}`, day = String(p.weekday).slice(0, 3).toLowerCase(), hm = `${p.hour}:${p.minute}`
  const [h, m] = st.time.split(":").map(Number), at = `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`
  return st.days.includes(day) && hm >= at && last !== today ? today : null
}

/** The rehearsal: what each record-started duty would work on right now, from the real records, nothing sent. */
export function rehearse(duties: Duty[], recs: Rec[], now = Date.now()): { duty: string; records: Rec[] }[] {
  return duties.filter(d => d.starts.on !== "schedule").map(d => ({ duty: d.key, records: due({ ...d, starts: d.starts.on === "added" ? { ...d.starts } : d.starts }, recs, new Map(), "", now).map(x => x.rec) }))
}
