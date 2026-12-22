// Analytics (PostHog): what the screen needs to start it, the events the server confirmed, and the one-time sign-up.
import { Hono } from "hono"
import { db } from "@/server/db"
import type { Feature } from "@/server/feature"
import { authDb, person, ws } from "@/server/workspace"
import { cleanPerson, LAST_KEYS, refOf, TOUCH_KEYS } from "./props"
import { analyticsOn, claim, MIGRATIONS, posthogKey, signupDue } from "./server/track"

type Source = Record<string, string | undefined>
/** The person's saved first touch (src/server/auth.ts keeps it): the four UTMs, `lv`, and the referrer as host and path. */
function touchOf(personId: string): Record<string, string> {
  try {
    const r = authDb.prepare("SELECT source FROM person WHERE id = ?").get(personId) as { source: string | null } | undefined
    const s = (r?.source ? JSON.parse(r.source) : {}) as Source
    const out: Record<string, string> = {}
    for (const k of TOUCH_KEYS) { const v = k === "ref" ? refOf(s.referrer) : s[k]; if (v) out[k] = v }
    return out
  } catch { return {} }
}

/** The sign-up visit's own UTMs as `last_utm_*` (none when /login had none) and whether an ask came along (src/server/auth.ts). */
export function lastOf(personId: string): { last: Record<string, string>; draft: boolean } {
  try {
    const r = authDb.prepare("SELECT last_touch FROM person WHERE id = ?").get(personId) as { last_touch: string | null } | undefined
    const s = (r?.last_touch ? JSON.parse(r.last_touch) : {}) as Record<string, unknown>
    const last: Record<string, string> = {}
    for (const k of LAST_KEYS) { const v = s[k.replace("last_", "")]; if (typeof v === "string" && v) last[k] = v }
    return { last, draft: s.draft === true }
  } catch { return { last: {}, draft: false } }
}

const api = new Hono()
  // Everything the screen needs to start PostHog and identify the person. `enabled: false` means it starts nothing.
  .get("/context", c => {
    const p = person()
    if (!p || !analyticsOn(p.id)) return c.json({ enabled: false })
    const created = (authDb.prepare("SELECT created_at FROM person WHERE id = ?").get(p.id) as { created_at: string } | undefined)?.created_at
    const touch = touchOf(p.id)
    return c.json({
      enabled: true, key: posthogKey(), id: p.id, workspace: ws().id, touch,
      person: cleanPerson({ workspace_id: ws().id, signup_date: created, ...touch }),
      signedUp: signupDue(p.id),
    })
  })
  // The sign-up, once: the screen asks, and only the first ask (while it is due) gets `true`.
  .post("/signed-up", c => {
    const p = person()
    if (!p || !analyticsOn(p.id) || !signupDue(p.id) || !claim("signed_up")) return c.json({ ok: false })
    return c.json({ ok: true, touch: touchOf(p.id), ...lastOf(p.id) })
  })
  // Events the server confirmed that this person (or no one in particular) should send, oldest first.
  .get("/pending", c => {
    const p = person()
    if (!p || !analyticsOn(p.id)) return c.json({ events: [] })
    db.prepare("DELETE FROM analytics_outbox WHERE at < ?").run(new Date(Date.now() - 7 * 86_400_000).toISOString())
    const rows = db.prepare("SELECT id, event, props, at FROM analytics_outbox WHERE person IS NULL OR person = ? ORDER BY id LIMIT 50").all(p.id) as { id: number; event: string; props: string; at: string }[]
    return c.json({ events: rows.map(r => ({ id: r.id, event: r.event, props: JSON.parse(r.props), at: r.at })) })
  })
  .post("/ack", async c => {
    const { ids } = await c.req.json<{ ids?: unknown }>().catch(() => ({} as { ids?: unknown }))
    const p = person()
    const list = Array.isArray(ids) ? ids.filter((x): x is number => Number.isInteger(x)).slice(0, 100) : []
    for (const id of list) db.prepare("DELETE FROM analytics_outbox WHERE id = ? AND (person IS NULL OR person = ?)").run(id, p?.id ?? "")
    return c.json({ ok: true })
  })

export default { migrations: MIGRATIONS, api } satisfies Feature
