// The source report: one row per source, read only from what the app already keeps. A source is a /go code, else the
// person's utm_source, else "direct". GET /api/admin/sources next to /api/admin/signups, same gate (operator only).
import { Hono } from "hono"
import { dbOf } from "./db"
import { GO_LINKS } from "./go-links"
import { allWorkspaces, authDb, LEGACY, operator, type Workspace } from "./workspace"
import type { Source } from "./auth"

export type SourceRow = {
  /** The /go code, or the utm_source, or "direct". */
  source: string
  kind: "go" | "utm" | "direct"
  /** /go clicks (a source that is not a /go code has none: null). */
  clicks: number | null
  signups: number
  /** They sent Captain a first message (a chat begun by that person; was "welcome done" until D240). */
  firstMessage: number
  /** An AI agent was built (it left "building"). */
  firstBuild: number
  /** An AI agent run ended "done". */
  firstRun: number
  /** A run started, or a Captain chat began, on days 7 to 14 after their workspace was made (day 7 included, day 14 not). */
  active7to14: number
}

const DAY = 86_400_000
const parse = (v: string | null): Source | null => { try { return v ? JSON.parse(v) as Source : null } catch { return null } }
/** Where a first touch came from: the /go code, else utm_source, else direct (pure). */
export const sourceKey = (s: Source | null): { source: string; kind: SourceRow["kind"] } =>
  s?.go ? { source: s.go, kind: "go" } : s?.utm_source ? { source: s.utm_source, kind: "utm" } : { source: "direct", kind: "direct" }

type Milestones = { firstMessage: boolean; firstBuild: boolean; firstRun: boolean; active7to14: boolean }
/** What one workspace's own database says (a table that is not there, because its feature failed to load, reads as no). */
export function milestones(w: Workspace, madeAt: string): Milestones {
  const h = dbOf(w)
  const one = (sql: string, ...a: string[]) => { try { return !!h.prepare(sql).get(...a) } catch { return false } }
  const from = new Date(Date.parse(madeAt) + 7 * DAY).toISOString(), to = new Date(Date.parse(madeAt) + 14 * DAY).toISOString()
  return {
    firstMessage: one("SELECT 1 FROM chief_thread WHERE person IS NOT NULL AND thread_id NOT LIKE 'chief-smoke%'"),
    firstBuild: one("SELECT 1 FROM agents_agent WHERE status <> 'building'"),
    // a run that did real work (Agents' RunResult.real: did_work 0 is a run that touched nothing or ran on a sample);
    // a workspace not opened since the column came has none yet, so it reads as before
    firstRun: (() => { try { return !!h.prepare("SELECT 1 FROM agents_run WHERE status = 'done' AND (did_work IS NULL OR did_work = 1)").get() } catch { return one("SELECT 1 FROM agents_run WHERE status = 'done'") } })(),
    // a Captain chat counts on the day it began: the app keeps no time for its later messages
    active7to14: one("SELECT 1 FROM agents_run WHERE started_at >= ? AND started_at < ?", from, to) || one("SELECT 1 FROM chief_thread WHERE at >= ? AND at < ?", from, to),
  }
}

export function sourceRows(): SourceRow[] {
  const rows = new Map<string, SourceRow>()
  const row = (source: string, kind: SourceRow["kind"]) => {
    let r = rows.get(source)
    if (!r) rows.set(source, r = { source, kind, clicks: kind === "go" ? 0 : null, signups: 0, firstMessage: 0, firstBuild: 0, firstRun: 0, active7to14: 0 })
    return r
  }
  for (const code of Object.keys(GO_LINKS)) row(code, "go") // a configured link shows even before its first click
  for (const k of authDb.prepare("SELECT code, SUM(n) AS n FROM go_click GROUP BY code").all() as { code: string; n: number }[]) row(k.code, "go").clicks = Number(k.n)

  const people = authDb.prepare("SELECT id, source FROM person WHERE id NOT IN ('smoke', 'local')").all() as { id: string; source: string | null }[]
  const live = new Map(allWorkspaces().map(w => [w.id, w]))
  // each person's first workspace of their own (the first workspace, the internal one, is not a customer's)
  const made = new Map<string, { id: string; at: string }>()
  for (const w of authDb.prepare("SELECT id, created_by, created_at FROM workspace WHERE created_by IS NOT NULL AND id <> ? AND deleted_at IS NULL ORDER BY created_at").all(LEGACY) as { id: string; created_by: string; created_at: string }[])
    if (!made.has(w.created_by)) made.set(w.created_by, { id: w.id, at: w.created_at })
  for (const p of people) {
    const { source, kind } = sourceKey(parse(p.source))
    // "unknown-go" clicks and the sign-ups that followed them (its redirect carries it as utm_source) are one row
    const r = row(source, rows.has(source) ? rows.get(source)!.kind : kind)
    r.signups++
    const m = made.get(p.id), w = m && live.get(m.id)
    if (!m || !w) continue
    const x = milestones(w, m.at)
    if (x.firstMessage) r.firstMessage++
    if (x.firstBuild) r.firstBuild++
    if (x.firstRun) r.firstRun++
    if (x.active7to14) r.active7to14++
  }
  return [...rows.values()].sort((a, b) => b.signups - a.signups || (b.clicks ?? 0) - (a.clicks ?? 0) || a.source.localeCompare(b.source))
}

/** GET /api/admin/sources: the rows. Whoever runs 50agents only, like sign-ups (not the test login). */
export const sources = new Hono().get("/sources", c => {
  if (!operator()) return c.json({ error: "Only whoever runs 50agents sees sources." }, 403)
  return c.json({ sources: sourceRows() })
})
