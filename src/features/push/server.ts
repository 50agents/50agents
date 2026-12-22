// Push: the phone app's notifications, sent straight through Firebase Cloud Messaging (fcm.ts). The app registers its
// phone's FCM token here after sign-in (POST /api/push/devices) and takes it away before sign-out (DELETE). Any feature
// sends with notify(): Needs you when an item opens (that covers credits too), Tasks when a run fails. A tap opens `path`.
import { Hono } from "hono"
import { db } from "@/server/db"
import type { Feature } from "@/server/feature"
import { authDb, person, ws } from "@/server/workspace"
import { sendToToken, type Push } from "./fcm"

const now = () => new Date().toISOString()
/** Phones the app can run on. Only the tokens' shape is checked: FCM says the rest when we send. */
const PLATFORMS = new Set(["android", "ios"])
const okToken = (t: unknown): t is string => typeof t === "string" && /^[A-Za-z0-9_:\-]{20,4096}$/.test(t)
/** Paths a push may open: inside the app only ("/needs", "/tasks/12"); never another site, a scheme or "//". */
const okPath = (p: string) => /^\/(?!\/)[A-Za-z0-9_\-/?=&.%]{0,199}$/.test(p)

const api = new Hono()
  /** Saves (or refreshes) this phone's token for the signed-in person in this workspace. */
  .post("/devices", async c => {
    const p = person()
    if (!p) return c.json({ error: "Sign in first." }, 401)
    const b = await c.req.json().catch(() => ({})) as { token?: unknown; platform?: unknown }
    if (!okToken(b.token) || !PLATFORMS.has(String(b.platform))) return c.json({ error: "A token and a platform (android or ios) are needed." }, 400)
    // one row per token: a phone that signs in as someone else moves to them
    db.prepare("INSERT INTO push_device (token, person, platform, created_at, seen_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(token) DO UPDATE SET person = excluded.person, platform = excluded.platform, seen_at = excluded.seen_at")
      .run(b.token, p.id, String(b.platform), now(), now())
    return c.json({ ok: true })
  })
  /** Forgets this phone's token (sign-out, or the person turned notifications off). */
  .delete("/devices", async c => {
    const b = await c.req.json().catch(() => ({})) as { token?: unknown }
    if (!okToken(b.token)) return c.json({ error: "A token is needed." }, 400)
    db.prepare("DELETE FROM push_device WHERE token = ?").run(b.token)
    return c.json({ ok: true })
  })

type Device = { token: string; person: string }
/** Who gets a push for `to`: that person's phones; null means every Owner's and Admin's phone in this workspace (the
 *  same people a Needs you item with no person goes to). The local and smoke people never have phones. */
function devicesFor(to: string | null): Device[] {
  if (to) return db.prepare("SELECT token, person FROM push_device WHERE person = ?").all(to) as Device[]
  const admins = (authDb.prepare("SELECT person FROM member WHERE workspace = ? AND role IN ('Owner', 'Admin')").all(ws().id) as { person: string }[]).map(m => m.person)
  // a local run's person ("local", an Owner, never a member row) has phones only on a local run, where they own everything
  admins.push("local")
  return db.prepare(`SELECT token, person FROM push_device WHERE person IN (${admins.map(() => "?").join(", ")})`).all(...admins) as Device[]
}

/**
 * Sends a push to a person's phones (`to`: their id from person(); null: the workspace's Owners and Admins). Server only;
 * never throws and never waits on Google for the caller: the send runs after the current work. Dead tokens are forgotten.
 * Returns how many phones it will try.
 */
export function notify(to: string | null | undefined, p: Push): number {
  if (!p.title?.trim() || !okPath(p.path)) return 0
  let devices: Device[]
  try { devices = devicesFor(to ?? null) } catch { return 0 } // no push table (a test that loads only some features): nothing to send to
  const w = ws()
  if (devices.length) void (async () => {
    for (const d of devices) {
      const r = await sendToToken(d.token, p)
      if (r.ok) continue
      if (r.dead) try { db.prepare("DELETE FROM push_device WHERE token = ?").run(d.token) } catch { /* the workspace may be gone */ }
      else console.error(`[push ${w.id}] send failed`, r.error)
    }
  })()
  return devices.length
}

/** Tests only: the sends done so far, in order, without going through Google (fcm.ts's own stub covers that path). */
export const devicesForTest = (to: string | null) => devicesFor(to)

export default {
  migrations: [
    `CREATE TABLE push_device (token TEXT PRIMARY KEY, person TEXT NOT NULL, platform TEXT NOT NULL, created_at TEXT NOT NULL, seen_at TEXT NOT NULL);
     CREATE INDEX push_device_person ON push_device (person);`,
  ],
  api,
} satisfies Feature
