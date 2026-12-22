// Password sign-in (AUTH_MODE=password): for a copy you run yourself, with no 36Blocks. One workspace (the first one),
// email and password kept here (scrypt, a salt each), sessions like any other. The first Owner comes from OWNER_EMAIL and
// OWNER_PASSWORD at start; Owners and Admins add everyone else on Settings, Team, which hands back a one-time password to
// send. Ten wrong tries in 15 minutes for one email from one address, or thirty from one address, wait out the 15
// minutes; nobody can lock an email out from somewhere else (only 300 tries an email in 15 minutes from everywhere).
import { randomBytes, scrypt, scryptSync, timingSafeEqual } from "node:crypto"
import { Hono, type Context } from "hono"
import { getCookie } from "hono/cookie"
import { OWNER_EMAIL, OWNER_PASSWORD, PASSWORDS } from "./env"
import { authDb, LEGACY, person, type Role } from "./workspace"

authDb.exec("CREATE TABLE IF NOT EXISTS password (person TEXT PRIMARY KEY, hash TEXT NOT NULL, at TEXT NOT NULL, must_change INTEGER NOT NULL DEFAULT 0)")

export const MIN_PASSWORD = 10
const KEYLEN = 64
/** `scrypt$<salt>$<hash>`, both base64url. */
export function hashPassword(pw: string): string {
  const salt = randomBytes(16)
  return `scrypt$${salt.toString("base64url")}$${scryptSync(pw, salt, KEYLEN).toString("base64url")}`
}
/** Checks off the main thread (scrypt in libuv's pool), so sign-in tries never stall the server. */
export async function checkPassword(pw: string, stored: string): Promise<boolean> {
  const [kind, salt, hash] = stored.split("$")
  if (kind !== "scrypt" || !salt || !hash) return false
  const want = Buffer.from(hash, "base64url")
  const got = await new Promise<Buffer>((ok, no) => scrypt(pw, Buffer.from(salt, "base64url"), want.length, (err, k) => err ? no(err) : ok(k)))
  return want.length === got.length && timingSafeEqual(want, got)
}
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
/** A password a person picks: long enough, not only spaces. */
export const weak = (pw: string) => pw.trim().length < MIN_PASSWORD ? `A password of at least ${MIN_PASSWORD} characters.` : null
/** A one-time password for someone just added (they change it after signing in). */
export const tempPassword = () => randomBytes(12).toString("base64url")

const now = () => new Date().toISOString()
/** This request's session id: the cookie, or the phone app's Bearer. */
const sessionOf = (c: Context) => getCookie(c, "s") || /^Bearer (.+)$/.exec(c.req.header("authorization") ?? "")?.[1] || ""
/** Sets a person's password (a new one replaces the old). `mustChange`: a one-time password from Team. */
export function setPassword(personId: string, pw: string, mustChange = false) {
  authDb.prepare("INSERT INTO password (person, hash, at, must_change) VALUES (?, ?, ?, ?) ON CONFLICT(person) DO UPDATE SET hash = excluded.hash, at = excluded.at, must_change = excluded.must_change")
    .run(personId, hashPassword(pw), now(), mustChange ? 1 : 0)
}
/** Adds a person to the first workspace with a role and a password; their id is `pw-<random>`. */
export function addPerson(email: string, name: string, role: Role, pw: string, mustChange: boolean): string {
  const id = `pw-${randomBytes(9).toString("base64url").replace(/[^A-Za-z0-9]/g, "x")}`
  authDb.prepare("INSERT INTO person (id, name, email, created_at) VALUES (?, ?, ?, ?)").run(id, name || email.split("@")[0], email.toLowerCase(), now())
  authDb.prepare("INSERT INTO member (workspace, person, role, at, joined_at) VALUES (?, ?, ?, ?, NULL)").run(LEGACY, id, role, now())
  setPassword(id, pw, mustChange)
  return id
}
/** The person with this email who has a password, or null. */
export const byEmail = (email: string) => authDb.prepare("SELECT p.id, w.hash, w.must_change FROM person p JOIN password w ON w.person = p.id WHERE p.email = ?").get(email.trim().toLowerCase()) as { id: string; hash: string; must_change: number } | undefined ?? null

/** At start: the first Owner from OWNER_EMAIL and OWNER_PASSWORD, only while nobody has a password. */
export function seedOwner(): void {
  if (!PASSWORDS) return
  if ((authDb.prepare("SELECT COUNT(*) AS n FROM password").get() as { n: number }).n) return
  if (!OWNER_EMAIL || !OWNER_PASSWORD) { console.warn("[auth] password sign-in is on and nobody can sign in yet: set OWNER_EMAIL and OWNER_PASSWORD, then restart"); return }
  if (!EMAIL.test(OWNER_EMAIL) || weak(OWNER_PASSWORD)) { console.warn(`[auth] OWNER_EMAIL must be an email and OWNER_PASSWORD at least ${MIN_PASSWORD} characters`); return }
  addPerson(OWNER_EMAIL, OWNER_EMAIL.split("@")[0], "Owner", OWNER_PASSWORD, false)
  console.log("[auth] made the first Owner from OWNER_EMAIL; you can remove OWNER_PASSWORD from the environment now")
}

// Wrong tries in the last 15 minutes, by key: `ea:<email>|<address>` (10), `a:<address>` (30), `e:<email>` (300, so a
// spray from many addresses still slows down), `p:<person>` (10, the current password on /api/password).
const WINDOW = 15 * 60_000
const LIMIT: Record<string, number> = { ea: 10, a: 30, e: 300, p: 10 }
const misses = new Map<string, number[]>()
const recent = (k: string) => (misses.get(k) ?? []).filter(t => Date.now() - t < WINDOW)
export const tooMany = (...keys: string[]) => keys.some(k => recent(k).length >= (LIMIT[k.split(":")[0]] ?? 10))
export const missed = (...keys: string[]) => { for (const k of keys) misses.set(k, [...recent(k), Date.now()]) }
export const cleared = (k: string) => void misses.delete(k)
// forget keys whose tries are all older than the window, so the map never grows without end
setInterval(() => { for (const k of misses.keys()) if (!recent(k).length) misses.delete(k) }, WINDOW).unref()
// at most this many checks wait at once; more is a flood, answered at once without hashing
const MAX_CHECKS = 32
let checking = 0

/**
 * Checks a sign-in: the person's id when the email and password match, else why not. Never says which of the two was
 * wrong.
 */
export async function signInWith(email: string, pw: string, from: string): Promise<{ id: string; mustChange: boolean } | { error: string }> {
  const e = email.trim().toLowerCase(), kPair = `ea:${e}|${from}`, kFrom = `a:${from}`, kEmail = `e:${e}`
  if (tooMany(kPair, kFrom, kEmail)) return { error: "Too many tries. Wait 15 minutes and try again." }
  if (checking >= MAX_CHECKS) return { error: "Too many people are signing in right now. Try again in a minute." }
  const row = byEmail(e)
  checking++
  // a real check even for an unknown email, so the time taken says nothing about who has an account
  const ok = await checkPassword(pw, row?.hash ?? "scrypt$AAAAAAAAAAAAAAAAAAAAAA$" + "A".repeat(86)).finally(() => { checking-- })
  if (!row || !ok) { missed(kPair, kFrom, kEmail); return { error: "That email and password don't match." } }
  cleared(kPair)
  return { id: row.id, mustChange: !!row.must_change }
}
/** True while this person still has to swap a one-time password for their own (password sign-in only). */
export const mustChange = (personId: string) =>
  !!(authDb.prepare("SELECT must_change FROM password WHERE person = ?").get(personId) as { must_change: number } | undefined)?.must_change
/** Ends every other session of this person (after their password changes). */
export const endOtherSessions = (personId: string, keep: string) => void authDb.prepare("DELETE FROM session WHERE person = ? AND id <> ?").run(personId, keep)
/** A person removed from the workspace: their password goes too, so they can be added again later. */
export const forgetPassword = (personId: string) => void authDb.prepare("DELETE FROM password WHERE person = ?").run(personId)

/** `/api/password`: the signed-in person changes their own password. */
export const passwordApi = new Hono()
  .post("/", async c => {
    if (!PASSWORDS) return c.json({ error: "This copy signs in another way." }, 404)
    const p = person()
    const row = p ? authDb.prepare("SELECT hash FROM password WHERE person = ?").get(p.id) as { hash: string } | undefined : undefined
    if (!p || !row) return c.json({ error: "Sign in with a password first." }, 401)
    const b = await c.req.json<{ current?: string; next?: string }>().catch(() => ({} as { current?: string; next?: string }))
    if (tooMany(`p:${p.id}`)) return c.json({ error: "Too many tries. Wait 15 minutes and try again." }, 429)
    if (!await checkPassword(String(b.current ?? ""), row.hash)) { missed(`p:${p.id}`); return c.json({ error: "Your current password is not right." }, 400) }
    const bad = weak(String(b.next ?? ""))
    if (bad) return c.json({ error: bad }, 400)
    setPassword(p.id, String(b.next))
    const sid = sessionOf(c)
    if (sid) endOtherSessions(p.id, sid) // a stolen session elsewhere stops here
    return c.json({ ok: true })
  })
