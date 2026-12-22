// The credits ledger: every charge (an AI answer at the provider's cost times the markup, an app action at its flat
// price), and any grant a billing feature writes (not in this repo). The balance is the sum. Server only; other features call
// charge() through the helpers server.ts exports, never this table.
import { db } from "@/server/db"
import type { Requester } from "@/server/feature"
import { workspaceTz } from "./prefs"
import { creditsForAction, creditsForAi, creditsForFlow } from "../pricing"

export const MIGRATIONS = [
  `CREATE TABLE settings_ledger (
    id INTEGER PRIMARY KEY, at TEXT NOT NULL, month TEXT NOT NULL,
    owner TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL,
    source TEXT NOT NULL, what TEXT NOT NULL, model TEXT, cost_usd REAL, tokens INTEGER, credits REAL NOT NULL);
  CREATE INDEX settings_ledger_month ON settings_ledger (month, owner);`,
]

/** Months (and days) are counted in the workspace's zone, set on Settings. */
export const monthOf = (d = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: workspaceTz(), year: "numeric", month: "2-digit" }).format(d).slice(0, 7)

/**
 * Who did the work: Chief and Care are themselves, an agent by its id. A requester with no id (an automation still being
 * built, P49) gets one from its kind and name ("automation-r1-g4"), so an owner is always an id: no spaces, safe in a path.
 */
export const ownerOf = (by: Requester) => {
  if (by.kind === "chief" || by.kind === "care") return by.kind
  if (by.id) return by.id
  const slug = by.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48)
  return `${by.kind}-${slug || "unnamed"}`
}

/** What viaSocket's live answer reports in `usage` (tested 12 Nov): tokens and `cost` in dollars. */
export type Usage = { cost?: number; total_tokens?: number; input_tokens?: number; output_tokens?: number }
/** `app`: the app an action ran in ("Gmail"), shown in Usage's log. Optional: the log falls back to AI or the kind. */
export type Charge =
  | { by: Requester; what: string; usage: Usage; model?: string; app?: string }
  | { by: Requester; what: string; action: "read" | "change"; app?: string }
  /** An AI step in an automation's flow: the step's `creditsUsed` from the run history (viaSocket's credits). */
  | { by: Requester; what: string; flowCredits: number; app?: string }

/** Usage's log names the app each charge ran in. */
export const MIGRATION_APP = "ALTER TABLE settings_ledger ADD COLUMN app TEXT;"
/** D323: a charge no person started in that moment (1), one a person did (0), or not known (rows before, grants: NULL). */
export const MIGRATION_AUTO = "ALTER TABLE settings_ledger ADD COLUMN auto INTEGER; CREATE INDEX settings_ledger_at ON settings_ledger (at);"

/** Records one charge and returns the credits it cost. A charge of nothing (an answer with no cost) is not kept. */
export function charge(c: Charge & { auto?: boolean }, at = new Date()): number {
  const ai = "usage" in c || "flowCredits" in c
  const credits = "usage" in c ? creditsForAi(Number(c.usage.cost)) : "flowCredits" in c ? creditsForFlow(Number(c.flowCredits)) : creditsForAction(c.action)
  if (!credits) return 0
  db.prepare(`INSERT INTO settings_ledger (at, month, owner, name, kind, source, what, model, cost_usd, tokens, credits, app, auto)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    at.toISOString(), monthOf(at), ownerOf(c.by), c.by.name.slice(0, 120), c.by.kind, ai ? "ai" : "action",
    c.what.slice(0, 80), "usage" in c ? (c.model ?? null) : null, "usage" in c ? Number(c.usage.cost) : null,
    "usage" in c ? Number(c.usage.total_tokens) || null : null, -credits, typeof c.app === "string" && c.app.trim() ? c.app.trim().slice(0, 60) : null, c.auto === undefined ? null : c.auto ? 1 : 0)
  return credits
}

/** D323: what automatic work spent since a time (credits as kept, positive), and the top three who-and-what behind it. */
export function automaticSince(iso: string) {
  const total = (db.prepare("SELECT COALESCE(-SUM(credits), 0) c FROM settings_ledger WHERE auto = 1 AND credits < 0 AND at >= ?").get(iso) as { c: number }).c
  const top = db.prepare(`SELECT name, kind, what, -SUM(credits) credits FROM settings_ledger WHERE auto = 1 AND credits < 0 AND at >= ?
    GROUP BY owner, name, kind, what ORDER BY credits DESC LIMIT 3`).all(iso) as { name: string; kind: string; what: string; credits: number }[]
  return { total, top }
}

/** What Usage's log filters by: who, what kind of row, and a time window. */
export type LogQuery = { owner?: string; type?: "ai" | "action" | "automation" | "added"; from?: string; to?: string; before?: number; limit?: number }
export type LogRow = { id: number; at: string; owner: string; name: string; kind: string; source: string; what: string; app: string | null; model: string | null; credits: number }
/** Every row of the ledger, newest first: charges and credits added alike, so nothing is missing. */
export function logRows(q: LogQuery = {}): LogRow[] {
  const where: string[] = [], args: (string | number)[] = []
  if (q.owner) { where.push("owner = ?"); args.push(q.owner) }
  if (q.type === "ai") where.push("source = 'ai' AND kind <> 'automation'")
  if (q.type === "action") where.push("source = 'action' AND kind <> 'automation'")
  if (q.type === "automation") where.push("kind = 'automation' AND source IN ('ai', 'action')")
  if (q.type === "added") where.push("source NOT IN ('ai', 'action')")
  if (q.from) { where.push("at >= ?"); args.push(q.from) }
  if (q.to) { where.push("at < ?"); args.push(q.to) }
  if (q.before) { where.push("id < ?"); args.push(q.before) }
  const limit = Math.max(1, Math.min(10_000, q.limit ?? 50))
  return db.prepare(`SELECT id, at, owner, name, kind, source, what, app, model, credits FROM settings_ledger
    ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY id DESC LIMIT ${limit}`).all(...args) as LogRow[]
}

/** Which paid invoice a grant came from (used by a billing feature): one grant per invoice. */
export const MIGRATION_REF = "ALTER TABLE settings_ledger ADD COLUMN ref TEXT; CREATE INDEX settings_ledger_ref ON settings_ledger (ref);"

export const MIGRATION_PERIOD = `ALTER TABLE settings_ledger ADD COLUMN until TEXT;
  ALTER TABLE settings_ledger ADD COLUMN expired INTEGER;
  UPDATE settings_ledger SET until = date(month || '-01', '+1 month') || 'T00:00:00.000Z' WHERE source = 'plan';`

/** What counts as spending (an expired plan's leftover is not spending). */
export const SPENT = "source IN ('ai', 'action')"
export const nextMonthStart = (month: string) => { const [y, m] = month.split("-").map(Number); return new Date(Date.UTC(y, m, 1)).toISOString() }

const num = (sql: string, ...a: string[]) => Number((db.prepare(sql).get(...a) as { n: number | null }).n ?? 0)
/** Credits left: everything granted minus everything spent. */
/** Rounded to the hundredth the ledger keeps, so float leftovers (2e-14) never read as credits left: what shows as 0 is 0 (pattern 4). */
export const balance = () => Math.round(num("SELECT SUM(credits) n FROM settings_ledger") * 100) / 100 + 0
/** Credits spent in a month (a positive number). */
export const spentIn = (month = monthOf()) => -num(`SELECT SUM(credits) n FROM settings_ledger WHERE month = ? AND ${SPENT}`, month) + 0 // never -0
/** Credits that left from an instant on: spending plus credits taken away by hand. */
/** `after`: only rows recorded after that grant, so a charge in the same millisecond as the grant, but before it, is not taken from it. */
export const outflowSince = (iso: string, after = 0) => -num(`SELECT SUM(credits) n FROM settings_ledger WHERE at >= ? AND id > ? AND (${SPENT} OR source = 'adjust')`, iso, String(after)) + 0
/** Credits spent from an instant until now (a positive number), for a week or any span a month does not fit. */
export function spentSince(iso: string) {
  const d = new Date(iso)
  if (isNaN(d.getTime())) throw new RangeError(`spentSince: not a time: ${iso}`)
  return -num(`SELECT SUM(credits) n FROM settings_ledger WHERE at >= ? AND ${SPENT}`, d.toISOString()) + 0
}

/** Credits one owner (an agent's id, "chief", "care") spent from `fromIso` up to `toIso` (now when left out), positive. */
export function spentBy(owner: string, fromIso: string, toIso?: string) {
  const from = new Date(fromIso), to = toIso ? new Date(toIso) : new Date()
  if (isNaN(from.getTime()) || isNaN(to.getTime())) throw new RangeError(`spentBy: not a time: ${isNaN(from.getTime()) ? fromIso : toIso}`)
  return -num(`SELECT SUM(credits) n FROM settings_ledger WHERE owner = ? AND at >= ? AND at <= ? AND ${SPENT}`, owner, from.toISOString(), to.toISOString()) + 0 // never -0
}

/** The same as spentBy, only for the charges named in `whats` (an automation's build: "Plan", "Plan check", "Plan test";
 *  credits burn, 24 Nov: a build's own spend, never its automation's runs or Care's work). One bound placeholder each. */
export function spentByWhat(owner: string, fromIso: string, whats: string[], toIso?: string) {
  const from = new Date(fromIso), to = toIso ? new Date(toIso) : new Date()
  if (isNaN(from.getTime()) || isNaN(to.getTime())) throw new RangeError(`spentByWhat: not a time: ${isNaN(from.getTime()) ? fromIso : toIso}`)
  if (!whats.length) return 0
  return -num(`SELECT SUM(credits) n FROM settings_ledger WHERE owner = ? AND at >= ? AND at <= ? AND ${SPENT} AND what IN (${whats.map(() => "?").join(", ")})`, owner, from.toISOString(), to.toISOString(), ...whats) + 0
}

type Row = { owner: string; name: string; kind: string; ai: number; actions: number; answers: number; credits: number }
/** A month by who did the work, most credits first. */
export function byOwner(month = monthOf()) {
  return (db.prepare(`SELECT owner, MAX(name) name, MAX(kind) kind,
      -SUM(CASE WHEN source = 'ai' THEN credits ELSE 0 END) ai,
      SUM(CASE WHEN source = 'action' THEN 1 ELSE 0 END) actions,
      SUM(CASE WHEN source = 'ai' THEN 1 ELSE 0 END) answers,
      -SUM(credits) credits
    FROM settings_ledger WHERE month = ? AND ${SPENT} GROUP BY owner ORDER BY credits DESC`).all(month) as Row[])
}

/** The last `n` months, oldest first, each with what was spent (0 for a month with nothing). */
export function months(n = 6, now = new Date()) {
  const out: { month: string; credits: number }[] = []
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(now); d.setUTCDate(15); d.setUTCMonth(d.getUTCMonth() - i)
    out.push({ month: monthOf(d), credits: spentIn(monthOf(d)) })
  }
  return out
}

/** One owner's month: by day and by what it was spent on. */
export function ownerMonth(owner: string, month = monthOf()) {
  const rows = db.prepare(`SELECT at, source, what, model, credits FROM settings_ledger WHERE owner = ? AND month = ? AND ${SPENT} ORDER BY id`)
    .all(owner, month) as { at: string; source: string; what: string; model: string | null; credits: number }[]
  const days = new Map<string, number>(), whats = new Map<string, { credits: number; count: number }>(), models = new Set<string>()
  for (const r of rows) {
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: workspaceTz() }).format(new Date(r.at))
    days.set(day, (days.get(day) ?? 0) - r.credits)
    const w = whats.get(r.what) ?? { credits: 0, count: 0 }; w.credits -= r.credits; w.count++; whats.set(r.what, w)
    if (r.model) models.add(r.model)
  }
  return {
    days: [...days].map(([day, credits]) => ({ day, credits })),
    whats: [...whats].map(([what, w]) => ({ what, ...w })).sort((a, b) => b.credits - a.credits),
    models: [...models],
  }
}

