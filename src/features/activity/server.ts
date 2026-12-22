// Activity: one receipt per thing done, by whom, in which app, to whom, when, the result. Any feature writes with receipt().
import { Hono } from "hono"
import { db } from "@/server/db"
import type { Feature } from "@/server/feature"
import { weekRange } from "./week"
import { allow, atLeast, LEGACY, person, ws } from "@/server/workspace"
import { CHIEF } from "@/lib/product"

/** `quiet`: kept for the task's history, left out of the feed (an approval: its run's row says "approved by you"). */
export type Receipt = { agent: string; what: string; app?: string; icon?: string; to?: string; ok?: boolean; detail?: string; link?: string; taskId?: number; quiet?: boolean
  /** The Chief chat the work came from, when known: one from a live check (`chief-smoke…`) marks the row as a test. */
  chat?: string | null }

/** Writes one receipt. Server only; every slice that does something calls it. `agent: "You"` is the signed-in person:
 *  stored under their name with their id (`by_person`), so a team reads who decided, and every viewer sees their own as "You". */
export function receipt(r: Receipt) {
  const p = r.agent === "You" ? person() : undefined
  const byPerson = r.agent === "You" ? p?.id ?? "you" : null
  const agent = p?.name || r.agent
  // written during a live check (the check's login, an agent it made, or work from the check's chat): kept for its journeys, out of everyone else's view
  const test = person()?.id === SMOKE || isCheckName(agent) || !!r.chat?.startsWith("chief-smoke")
  const link = r.link && /^https:\/\//.test(r.link) ? r.link : null
  db.prepare("INSERT INTO activity_event (at, agent, what, app, icon, to_whom, ok, detail, link, task_id, quiet, by_person, test) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(new Date().toISOString(), agent.slice(0, 60), r.what.slice(0, 300), r.app ?? null, r.icon && /^https:\/\//.test(r.icon) ? r.icon : null, r.to?.slice(0, 300) ?? null, r.ok === false ? 0 : 1, r.detail?.slice(0, 1000) ?? null, link, r.taskId ?? null, r.quiet ? 1 : 0, byPerson, test ? 1 : 0)
}

/** The live check's login (src/server/auth.ts) and the names of what it makes ("Smoke mail 123", its person "End-to-end check"). */
const SMOKE = "smoke"
const isCheckName = (agent: string) => /^Smoke /i.test(agent) || agent === "End-to-end check"
/** Rows the viewer sees: everyone but the live check never sees its test rows; the check sees them all (its journeys read them). */
const seen = () => (person()?.id === SMOKE ? "1 = 1" : "test = 0")
/** Rows from live checks written before they were marked: the check's person, or a name the check gives what it makes. */
const OLD_CHECKS = "test = 0 AND (by_person = 'smoke' OR agent LIKE 'Smoke %' OR agent = 'End-to-end check')"

/** One task's receipts, oldest first: its history on its page. */
export const historyOf = (taskId: number) => (db.prepare("SELECT * FROM activity_event WHERE task_id = ? ORDER BY id").all(taskId) as Row[]).map(event)

type Row = { id: number; at: string; agent: string; what: string; app: string | null; icon: string | null; to_whom: string | null; ok: number; detail: string | null; link: string | null; task_id: number | null; by_person: string | null }
/** Whether a person's row is the viewer's own (rows from before people, and with no one signed in, are). */
const mine = (byPerson: string | null) => !!byPerson && (byPerson === "you" || !person() || byPerson === person()!.id)
/** The author as the viewer reads it: "You" for their own decisions, else the name kept on the row. */
const authorOf = (r: { agent: string; by_person: string | null }) => (mine(r.by_person) ? "You" : r.agent)
const event = (r: Row) => ({ id: r.id, at: r.at, agent: authorOf(r), person: !!r.by_person, what: r.what, app: r.app, icon: r.icon, to: r.to_whom, ok: !!r.ok, detail: r.detail, link: r.link, taskId: r.task_id })

/** Who wrote a row, for its face: Captain (also rows from before the rename, "Chief"), Care, a person, an agent with its
 *  face, or "gone" (an agent since deleted, or anyone unknown): every row has a face. */
export type Who = { who: "captain" | "care" | "person" | "agent" | "gone"; face?: string; kind?: string }
type Known = Map<string, { name: string; kind: string; face: string }>
async function knownAgents(): Promise<Known> {
  const agents = await optional<{ allAgents?: () => readonly { name: string; kind: string; face: string }[] }>("../agents/server")
  try { return new Map((agents?.allAgents?.() ?? []).map(a => [a.name, a])) } catch { return new Map() } // Agents failing never stops Activity
}
const whoIs = (name: string, person: boolean, known: Known): Who => {
  if (person) return { who: "person" }
  if (name === CHIEF || name === "Chief") return { who: "captain" }
  if (name === "Care") return { who: "care" }
  const a = known.get(name)
  return a ? { who: "agent", face: a.face, kind: a.kind } : { who: "gone" }
}

const api = new Hono()
  // The feed: newest first, filtered by who did it, which app, or only what didn't work.
  // The latest 200 by default (the website); ?limit and ?before page it (the phone app).
  .get("/", async c => {
    const where = ["quiet = 0", seen()], args: string[] = []
    const agent = c.req.query("agent"), app = c.req.query("app"), since = c.req.query("since"), until = c.req.query("until")
    if (since) { where.push("at >= ?"); args.push(since) }
    if (until) { where.push("at < ?"); args.push(until) }
    if (agent === "You") { where.push(person() ? "by_person IN ('you', ?)" : "by_person IS NOT NULL"); if (person()) args.push(person()!.id) }
    else if (agent) { where.push("agent = ?"); args.push(agent) }
    if (c.req.query("people")) where.push("by_person IS NOT NULL")
    if (app) { where.push("app = ?"); args.push(app) }
    if (c.req.query("problems")) where.push("ok = 0")
    // ?results=N (Home's "Done for you", D217): the latest N pieces of work that went through, no decisions by people
    const results = Math.min(50, Math.max(0, Math.floor(Number(c.req.query("results")) || 0)))
    if (results) where.push("ok = 1", "by_person IS NULL")
    // ?limit=N&before=<id> (the phone app's paging): N rows older than that id, and `next` for the page after
    const before = Math.floor(Number(c.req.query("before")) || 0), limit = Math.min(200, Math.max(1, Math.floor(Number(c.req.query("limit")) || 200)))
    if (before > 0) { where.push("id < ?"); args.push(String(before)) }
    const n = results || limit
    const rows = db.prepare(`SELECT * FROM activity_event WHERE ${where.join(" AND ")} ORDER BY id DESC LIMIT ${n}`).all(...args) as Row[]
    const agents = [...new Set((db.prepare(`SELECT DISTINCT agent, by_person FROM activity_event WHERE quiet = 0 AND ${seen()} ORDER BY agent`).all() as { agent: string; by_person: string | null }[]).map(authorOf))]
    const apps = db.prepare(`SELECT app AS name, MAX(icon) AS icon FROM activity_event WHERE quiet = 0 AND ${seen()} AND app IS NOT NULL GROUP BY app ORDER BY app`).all() as { name: string; icon: string | null }[]
    const known = await knownAgents(), faces: Record<string, Who> = {}
    for (const r of rows) faces[authorOf(r)] ??= whoIs(r.agent, !!r.by_person, known)
    for (const a of agents) faces[a] ??= whoIs(a, a === "You", known)
    return c.json({ agents, apps, events: rows.map(event), faces, next: !results && rows.length === n ? rows[n - 1].id : null })
  })
  // The week's recap: what got done, by whom, what waited on the person, what failed, what Care did, the credits.
  .get("/recap", async c => c.json(await recap(c.req.query("week") === "last" ? "last" : "this")))
  // One-time cleanup (13 Nov): rows the live checks left before they were marked. Only the first workspace's Owner,
  // where the checks run; the count first, then the tap hides them (marked test, nothing deleted).
  .get("/cleanup", c => c.json({ count: ws().id === LEGACY && person()?.id !== SMOKE && atLeast("Owner") ? (db.prepare(`SELECT COUNT(*) n FROM activity_event WHERE ${OLD_CHECKS}`).get() as { n: number }).n : 0 }))
  .post("/cleanup", allow("Owner"), c => {
    if (ws().id !== LEGACY) return c.json({ error: "Only the first workspace has these." }, 400)
    return c.json({ hidden: Number(db.prepare(`UPDATE activity_event SET test = 1 WHERE ${OLD_CHECKS}`).run().changes) })
  })

/** A feature's server, found by path: the recap works without Agents or Settings. */
async function optional<T>(path: string): Promise<T | null> { try { return (await import(/* @vite-ignore */ path)) as T } catch { return null } }

const WORD: Record<string, string> = { agent: "AI agent", browser: "browser agent", automation: "automation", app: "app" }

/** The recap of a week (Monday 00:00 to now, or the week before), every number from receipts and Needs you's items. */
export async function recap(which: "this" | "last", now = new Date()) {
  const { zone } = await import("@/features/tasks/server")
  const { needsBetween } = await import("@/features/needs/server")
  const { since, until } = weekRange(now, zone(), which)
  const s = since.toISOString(), u = until.toISOString()
  const rows = db.prepare(`SELECT agent, ok, what, by_person FROM activity_event WHERE quiet = 0 AND ${seen()} AND at >= ? AND at < ? ORDER BY id DESC`).all(s, u) as { agent: string; ok: number; what: string; by_person: string | null }[]
  const known = await knownAgents()
  const settings = await optional<{ spentSince?: (iso: string) => number }>("../settings/server")
  const who = new Map<string, { name: string; who: Who["who"]; kind: string | null; face: string | null; done: number; failed: number; examples: string[] }>()
  for (const r of rows) {
    if (r.by_person || r.agent === "Care") continue // people's decisions and Care's fixes are counted apart
    const a = known.get(r.agent)
    const w = who.get(r.agent) ?? { name: r.agent, who: whoIs(r.agent, false, known).who, kind: r.agent === CHIEF || r.agent === "Chief" ? "main AI" : a ? WORD[a.kind] ?? a.kind : null, face: a?.face ?? null, done: 0, failed: 0, examples: [] }
    if (r.ok) { w.done++; if (w.examples.length < 2 && !w.examples.includes(r.what)) w.examples.push(r.what) } else w.failed++
    who.set(r.agent, w)
  }
  const work = rows.filter(r => !r.by_person && r.agent !== "Care")
  return {
    week: which, since: s, until: u,
    done: work.filter(r => r.ok).length, failed: work.filter(r => !r.ok).length,
    decisions: rows.filter(r => r.by_person).length, care: rows.filter(r => r.agent === "Care" && r.ok).length,
    byWho: [...who.values()].sort((a, b) => b.done + b.failed - (a.done + a.failed)),
    needs: needsBetween(s, u),
    // spentSince counts up to now: last week is what was spent since its Monday less what was spent since this Monday
    credits: settings?.spentSince ? (() => { try { return settings.spentSince!(s) - (which === "last" ? settings.spentSince!(u) : 0) } catch { return null } })() : null,
  }
}

/** Captain knows the week's numbers (a live line: it changes between messages), so "what got done this week?" is answered from real rows (no tool needed). */
async function live() {
  const r = await recap("this")
  const people = r.byWho.slice(0, 6).map(w => `${w.name} ${w.done} done${w.failed ? `, ${w.failed} didn't work` : ""}`).join("; ")
  return `This week so far (from Monday 00:00; the recap is on Activity, /activity): ${r.done} things done${people ? ` (${people})` : ""}, ${r.failed} didn't work, Care stepped in ${r.care} times; ${r.needs.asked} things waited on the person, ${r.needs.answered} answered${r.needs.avgMinutes !== null ? ` in ${r.needs.avgMinutes} min on average` : ""}, ${r.needs.waiting} still wait${r.credits !== null ? `; ${r.credits} credits spent` : ""}. Answer "what got done this week?" from these numbers only.`
}

export default {
  migrations: [`CREATE TABLE activity_event (
    id INTEGER PRIMARY KEY, at TEXT NOT NULL, agent TEXT NOT NULL, what TEXT NOT NULL, app TEXT, to_whom TEXT,
    ok INTEGER NOT NULL DEFAULT 1, detail TEXT, link TEXT, task_id INTEGER);
    CREATE INDEX activity_event_agent ON activity_event (agent, id);`,
    // 2: the app's logo on each row; a task's history is read by task_id.
    `ALTER TABLE activity_event ADD COLUMN icon TEXT;
    CREATE INDEX activity_event_task ON activity_event (task_id, id);`,
    // 3: receipts kept only for a task's history (approvals), out of the feed.
    `ALTER TABLE activity_event ADD COLUMN quiet INTEGER NOT NULL DEFAULT 0;
    UPDATE activity_event SET quiet = 1 WHERE agent = 'You' AND what LIKE 'Approved%';`,
    // 4: the person behind a row (auth): their id, "you" for rows from before people; none for Chief, agents, Care.
    `ALTER TABLE activity_event ADD COLUMN by_person TEXT;
    UPDATE activity_event SET by_person = 'you' WHERE agent = 'You';`,
    // 5: rows written during a live check, seen only by the check (older ones are hidden by the Owner's cleanup).
    `ALTER TABLE activity_event ADD COLUMN test INTEGER NOT NULL DEFAULT 0;`],
  api, live,
} satisfies Feature
