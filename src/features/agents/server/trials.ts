// A9 (D419, 10 Dec): a trial's record kept on disk. Try it first runs a hidden agent that is removed afterwards, with its run
// and steps, so the trace route answered 404 for it and a restart forgot a good trial (Build it then ran the job again).
// Kept here by the trial's key (the plan's id, or a crew member's `<plan>:<member>`): what the card shows, its steps as the
// trace kept them and its usage. Read by `trialFor` in engine.ts and by the trace route; cleared once its plan is built
// and the build has read it, when its plan is dropped, or 14 days after it ran (`purgeTrials`, on the timer).
import { db } from "@/server/db"

export const TRIAL_MIGRATION = `CREATE TABLE IF NOT EXISTS agents_trial (key TEXT PRIMARY KEY, run INTEGER, body TEXT NOT NULL,
  steps TEXT NOT NULL DEFAULT '[]', usage TEXT, at TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS agents_trial_run ON agents_trial (run)`

/** How long a kept trial lasts when its plan is neither built nor dropped. */
export const TRIAL_KEEP_DAYS = 14
/** A built plan's trial is kept this long after the build started, in case the build is picked up again after a restart. */
export const BUILT_KEEP_MS = 24 * 3600_000

type Row = { key: string; run: number | null; body: string; steps: string; usage: string | null; at: string }
const parse = <T>(s: string | null, or: T): T => { try { return s ? JSON.parse(s) as T : or } catch { return or } }

/** Keeps a finished trial (replacing the one before for the same key). Never a running one. */
export function keepTrial(key: string, run: number | null, body: object, steps: unknown[], usage: unknown) {
  db.prepare("INSERT OR REPLACE INTO agents_trial (key, run, body, steps, usage, at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(key, run, JSON.stringify(body), JSON.stringify(steps), usage ? JSON.stringify(usage) : null, new Date().toISOString())
}
/** The kept trial of a key, as the card shows it. */
export function keptTrial<T>(key: string): T | null {
  const r = db.prepare("SELECT body FROM agents_trial WHERE key = ?").get(key) as Pick<Row, "body"> | undefined
  return r ? parse<T | null>(r.body, null) : null
}
/** A kept trial's steps and usage by its run, for the trace route once the hidden agent and its run are gone. */
export function keptTrace<S, U>(run: number): { steps: S[]; usage: U | null } | null {
  const r = db.prepare("SELECT steps, usage FROM agents_trial WHERE run = ?").get(run) as Pick<Row, "steps" | "usage"> | undefined
  return r ? { steps: parse<S[]>(r.steps, []), usage: parse<U | null>(r.usage, null) } : null
}
export const forgetTrial = (key: string) => { db.prepare("DELETE FROM agents_trial WHERE key = ?").run(key) }
/** Clears trials older than TRIAL_KEEP_DAYS, those of dropped plans, and those of plans whose agent was made over
 *  BUILT_KEEP_MS ago (by the agent's own time, never the trial's: a day-old trial must last through its plan's build). A crew
 *  member's key is `<plan>:<member>`, so its plan part is what is matched. */
export function purgeTrials(now = Date.now()): number {
  const old = new Date(now - TRIAL_KEEP_DAYS * 86400_000).toISOString(), built = new Date(now - BUILT_KEEP_MS).toISOString()
  const plan = "substr(key, 1, instr(key || ':', ':') - 1)"
  return Number(db.prepare(`DELETE FROM agents_trial WHERE at < ?
    OR ${plan} IN (SELECT id FROM agents_draft WHERE status = 'dropped')
    OR ${plan} IN (SELECT d.id FROM agents_draft d JOIN agents_agent a ON a.id = d.agent WHERE d.status = 'built' AND a.created_at < ?)`).run(old, built).changes)
}
