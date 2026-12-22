// One agent's history in one workspace, for the operator (24 Nov: Testing 16's credits burned; which of Care, its chat or
// Captain kept changing an automation). Read only, operator only, ids and short labels, never message or app content.
import { Hono } from "hono"
import { db } from "./db"
import { getWorkspace, inWorkspace, operator } from "./workspace"

const ID = /^[A-Za-z0-9_-]{1,64}$/
const short = (s: unknown, n = 160) => (typeof s === "string" ? s.replace(/\s+/g, " ").slice(0, n) : s)
const rows = (sql: string, ...args: string[]) => { try { return db.prepare(sql).all(...args) as Record<string, unknown>[] } catch (e) { return [{ error: (e as Error).message.slice(0, 120) }] } }

/** GET /api/admin/agent-history/:workspace/:agent?from=<ISO>&to=<ISO> (at most 3 days apart). */
export const agentHistory = new Hono().get("/agent-history/:workspace/:agent", c => {
  if (!operator()) return c.json({ error: "Only whoever runs 50agents can see this." }, 403)
  const w = getWorkspace(c.req.param("workspace")), agent = c.req.param("agent")
  if (!w || !ID.test(agent)) return c.json({ error: "No such workspace or agent." }, 404)
  const from = new Date(c.req.query("from") ?? ""), to = new Date(c.req.query("to") ?? "")
  if (isNaN(from.getTime()) || isNaN(to.getTime()) || to <= from || to.getTime() - from.getTime() > 3 * 86400_000) return c.json({ error: "from and to are ISO times, at most 3 days apart" }, 400)
  const f = from.toISOString(), t = to.toISOString()
  return c.json(inWorkspace(w, undefined, () => ({
    workspace: w.id, agent, from: f, to: t,
    status: rows("SELECT status, kind FROM agents_agent WHERE id = ?", agent),
    versions: rows("SELECT n, by, at, what, undone FROM agents_version WHERE agent = ? AND at BETWEEN ? AND ? ORDER BY n", agent, f, t).map(r => ({ ...r, what: short(r.what, 120) })),
    runs: rows("SELECT id, status, why, started_at, ended_at FROM agents_run WHERE agent = ? AND started_at BETWEEN ? AND ? ORDER BY id", agent, f, t),
    careIssues: rows("SELECT id, kind, state, tries, created_at, updated_at, closed_at, title FROM care_issue WHERE agent = ? AND updated_at >= ? AND created_at <= ? ORDER BY id", agent, f, t).map(r => ({ ...r, title: short(r.title, 100) })),
    careSteps: rows("SELECT s.issue, s.at, s.kind, s.text FROM care_step s JOIN care_issue i ON i.id = s.issue WHERE i.agent = ? AND s.at BETWEEN ? AND ? ORDER BY s.id", agent, f, t).map(r => ({ ...r, text: short(r.text, 140) })),
    // each build's step lines and its last test per step: what it did and the error, never a value it read (24 Nov RCA)
    builds: rows("SELECT id, state, error, created_at, updated_at, progress, track FROM automations_build WHERE created_at BETWEEN ? AND ? AND (id LIKE ? OR words LIKE ?) ORDER BY created_at", f, t, `%${agent}%`, `%${agent}%`).map(r => {
      const parse = (s: unknown) => { try { return JSON.parse(String(s ?? "null")) } catch { return null } }
      const progress = (parse(r.progress) as unknown[] | null ?? []).map(p => typeof p === "string" ? short(p, 160) : short(JSON.stringify(p), 160))
      const tr = parse(r.track) as { stations?: { key?: string; mark?: string; say?: string; test?: { did?: string; error?: string } }[]; tested?: { real?: boolean; ok?: boolean; ran?: unknown[]; held?: unknown[] } } | null
      const test = tr ? { ok: tr.tested?.ok, real: tr.tested?.real, ran: tr.tested?.ran?.length, held: tr.tested?.held?.length, steps: (tr.stations ?? []).map(s => `${s.key} ${s.mark}: ${short(s.say, 60)} -> ${s.test?.did ?? "no test"}${s.test?.error ? ` (${short(s.test.error, 120)})` : ""}`) } : null
      return { id: r.id, state: r.state, error: short(r.error, 160), created_at: r.created_at, updated_at: r.updated_at, progress, test }
    }),
    allBuildsInWindow: rows("SELECT COUNT(*) AS n, state FROM automations_build WHERE created_at BETWEEN ? AND ? GROUP BY state", f, t),
  })))
})
