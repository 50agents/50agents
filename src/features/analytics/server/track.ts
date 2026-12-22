// The server's half of analytics: it notes an event the moment it is confirmed here (a run ended, an app connected, a
// build made, credits paid) in the workspace's `analytics_outbox`; the open screen collects it (GET /api/analytics/pending)
// and sends it to PostHog from the browser. Nothing here calls PostHog, and nothing here may ever throw.
import { db } from "@/server/db"
import { ON_EMBARKO } from "@/server/env"
import { authDb, person, ws } from "@/server/workspace"
import { cleanEvent, kindWord, type EventName } from "../props"

/** The end-to-end check's person and a local run's person: never counted. */
export const TEST_PEOPLE = new Set(["smoke", "local"])
/** The PostHog project's public client token (POSTHOG_KEY). Unset: analytics is off everywhere, so a self-hosted copy
 *  never sends anything to anyone. */
export const posthogKey = () => (process.env.POSTHOG_KEY ?? "").trim()
/** Whether analytics is on for this person: only with POSTHOG_KEY set, then the hosted app for real people, or anywhere
 *  with POSTHOG=on. */
export const analyticsOn = (personId: string | null | undefined = person()?.id) =>
  !!posthogKey() && (process.env.POSTHOG === "on" || (ON_EMBARKO && !(personId && TEST_PEOPLE.has(personId))))

export const MIGRATIONS = [
  `CREATE TABLE analytics_outbox (id INTEGER PRIMARY KEY AUTOINCREMENT, event TEXT NOT NULL, props TEXT NOT NULL, person TEXT, at TEXT NOT NULL);
   CREATE TABLE analytics_claim (key TEXT PRIMARY KEY, at TEXT NOT NULL);`,
]

/** Notes an event for the screen to send. Unknown events and properties are dropped; a failure is swallowed. */
export function track(event: EventName, props: Record<string, unknown> = {}): void {
  try {
    if (!analyticsOn()) return
    const clean = cleanEvent(event, props)
    if (!clean) return
    db.prepare("INSERT INTO analytics_outbox (event, props, person, at) VALUES (?, ?, ?, ?)").run(event, JSON.stringify(clean), person()?.id ?? null, new Date().toISOString())
  } catch (err) { console.error("[analytics] track", (err as Error).message) }
}

/** Once per workspace for a key: true the first time only. */
export function claim(key: string): boolean {
  try { return db.prepare("INSERT OR IGNORE INTO analytics_claim (key, at) VALUES (?, ?)").run(key, new Date().toISOString()).changes === 1 } catch { return false }
}

/** When the workspace's maker signed up, as a time; the workspace's own start when that is not known. */
export function signupAt(): string {
  try {
    const r = authDb.prepare("SELECT p.created_at AS p, w.created_at AS w FROM workspace w LEFT JOIN person p ON p.id = w.created_by WHERE w.id = ?").get(ws().id) as { p: string | null; w: string } | undefined
    return r?.p || r?.w || new Date().toISOString()
  } catch { return new Date().toISOString() }
}
export const hoursSince = (iso: string, now = Date.now()) => Math.max(0, Math.round(((now - Date.parse(iso)) / 3_600_000) * 10) / 10)

/** A run of any kind ended. `first`: it is the workspace's first finished run. `activated` follows the first ok run, once. */
export function runEnded(kind: string, ok: boolean, first: boolean) {
  const k = kindWord(kind)
  track("run_completed", { kind: k, status: ok ? "ok" : "failed" })
  if (ok && first && claim("activated")) track("activated", { kind: k, hours_since_signup: hoursSince(signupAt()) })
}

/** A new person's first workspace, made in the last day by them: the only one that counts as a sign-up. */
export const SIGNUP_WINDOW_MS = 24 * 3_600_000
export function signupDue(personId: string, now = Date.now()): boolean {
  try {
    const p = authDb.prepare("SELECT created_at FROM person WHERE id = ?").get(personId) as { created_at: string } | undefined
    const made = authDb.prepare("SELECT COUNT(*) AS n FROM workspace WHERE created_by = ? AND deleted_at IS NULL").get(personId) as { n: number }
    const mine = authDb.prepare("SELECT 1 FROM workspace WHERE id = ? AND created_by = ?").get(ws().id, personId)
    return !!p && !!mine && made.n === 1 && now - Date.parse(p.created_at) < SIGNUP_WINDOW_MS && !db.prepare("SELECT 1 FROM analytics_claim WHERE key = 'signed_up'").get()
  } catch { return false }
}
