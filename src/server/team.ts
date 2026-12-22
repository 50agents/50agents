// The workspace's people (auth slice 2: "user management should be the priority"). 36Blocks keeps the company's
// members and roles; we mirror them in our member table, which the gate checks on every request (so a removed person is
// out at once). Every change goes to 36Blocks with the acting person's own 36Blocks token, then to our table.
// Invites: 36Blocks' addUser puts them in the company at once (it sends no email); the screen gives a link to send them,
// and they sign in with that email and land here.
// With AUTH_MODE=password there is no 36Blocks: our member table is the team, and adding someone (or "New password")
// answers a one-time password the screen copies into the invite; they pick their own at first sign-in.
import { Hono } from "hono"
import { PASSWORDS, PUBLIC_URL, SIGN_IN } from "./env"
import { addPerson, byEmail, forgetPassword, setPassword, tempPassword } from "./password"
import { dropToken, roleOf, sessionOf } from "./auth"
import { allow, authDb, person, ws, type Role } from "./workspace"

const API = "https://routes.msg91.com/api"
type Body = { data?: unknown; errors?: unknown; status?: string; hasError?: boolean }
class Refused extends Error { constructor(public status: number, msg: string) { super(msg) } }

/** One 36Blocks call as the signed-in person. A refused token is set aside: they sign in again. */
async function call<T>(c: Parameters<typeof sessionOf>[0], method: string, path: string, body?: unknown): Promise<T> {
  const s = sessionOf(c)
  if (!s?.token) throw new Refused(409, "Sign in again to change your team.")
  const r = await fetch(`${API}/${path}`, { method, headers: { proxy_auth_token: s.token, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined })
  const j = await r.json().catch(() => ({})) as Body
  if (r.status === 401) { dropToken(s.id); throw new Refused(409, "Sign in again to change your team.") }
  if (!r.ok || j.hasError) {
    const msg = JSON.stringify(j.errors ?? j.data ?? "").replace(/[{}"[\]]/g, " ").replace(/\s+/g, " ").trim().slice(0, 200)
    throw new Refused(r.status === 403 ? 403 : 400, msg || "That was not accepted. Try again.")
  }
  return j.data as T
}

type BlockUser = { user_id: number; name: string; email: string; role?: string | null }
type BlockRole = { id: number; name: string; is_hidden?: boolean }
const roles = async (c: Parameters<typeof sessionOf>[0]) => (await call<{ data: BlockRole[] }>(c, "GET", "c/roles?itemsPerPage=100")).data ?? []
/** The block's role for ours: an exact name first, else the first whose name reads as it. */
async function roleId(c: Parameters<typeof sessionOf>[0], want: Role) {
  const list = (await roles(c)).filter(r => !r.is_hidden)
  const hit = list.find(r => r.name.toLowerCase() === want.toLowerCase()) ?? list.find(r => roleOf(r.name) === want)
  if (!hit) throw new Refused(400, `This sign-in has no ${want} role.`)
  return hit.id
}

type Member = { id: string; name: string; email: string; role: Role; joined: boolean; you: boolean }
const ours = (): Member[] => (authDb.prepare(`SELECT p.id, p.name, p.email, m.role, m.joined_at FROM member m JOIN person p ON p.id = m.person
  WHERE m.workspace = ? AND p.id NOT IN ('smoke', 'local') ORDER BY CASE m.role WHEN 'Owner' THEN 0 WHEN 'Admin' THEN 1 ELSE 2 END, p.name`).all(ws().id) as { id: string; name: string; email: string; role: Role; joined_at: string | null }[])
  .map(r => ({ id: r.id, name: r.name, email: r.email, role: r.role, joined: !!r.joined_at, you: r.id === person()?.id }))

/** Brings our member table in line with 36Blocks: new people in, roles current, people removed there out. */
export function mirror(list: BlockUser[]) {
  const w = ws().id, at = new Date().toISOString(), keep = new Set<string>()
  for (const u of list) {
    const id = String(u.user_id); keep.add(id)
    authDb.prepare("INSERT INTO person (id, name, email, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, email = excluded.email").run(id, u.name || u.email, (u.email || "").toLowerCase(), at)
    authDb.prepare("INSERT INTO member (workspace, person, role, at, joined_at) VALUES (?, ?, ?, ?, NULL) ON CONFLICT(workspace, person) DO UPDATE SET role = excluded.role").run(w, id, roleOf(u.role), at)
  }
  // an empty list or a full page (200, the one page read) can't be trusted to say who left: nobody is removed then (step 7
  // review, 24 Nov: removal now also archives the person's own memory)
  if (!list.length || list.length >= MIRROR_PAGE) return
  for (const m of authDb.prepare("SELECT person FROM member WHERE workspace = ?").all(w) as { person: string }[]) {
    if (!keep.has(m.person) && m.person !== "smoke" && m.person !== "local") leave(m.person)
  }
}
/** The one page of 36Blocks users `sync` reads. */
export const MIRROR_PAGE = 200
/** Out of this workspace now: their membership and their sessions here. */
function leave(personId: string) {
  void import("@/features/needs/server").then(m => m.handOver?.(personId)).catch(() => {}) // what waited on them goes to the Owners and Admins
  void import("./account").then(a => a.forgetPersonMemory(personId)).catch(() => {}) // D324: their own memory leaves with them
  authDb.prepare("DELETE FROM member WHERE workspace = ? AND person = ?").run(ws().id, personId)
  authDb.prepare("DELETE FROM session WHERE workspace = ? AND person = ?").run(ws().id, personId)
}

async function sync(c: Parameters<typeof sessionOf>[0]) {
  const d = await call<{ users?: BlockUser[] }>(c, "GET", `c/getCompanyUsers?itemsPerPage=${MIRROR_PAGE}`)
  if (Array.isArray(d?.users)) mirror(d.users)
}

const fail = (c: { json: (b: unknown, s: number) => Response }, err: unknown) =>
  err instanceof Refused ? c.json({ error: err.message, signIn: err.status === 409 }, err.status as 400) : (console.error("[team]", err), c.json({ error: "That did not work. Try again in a moment." }, 500))

const target = (id: string) => ours().find(m => m.id === id)

export const team = new Hono()
  /** Everyone in the workspace. Owners and Admins also get 36Blocks' current list (and who may change what). */
  .get("/", async c => {
    // A local run without sign-in has no 36Blocks company to manage (AUTH_LOCAL=1 turns sign-in on).
    if (!SIGN_IN && !sessionOf(c)) return c.json({ members: ours(), you: null, canManage: false, signIn: false, local: true, link: `${PUBLIC_URL}/login` })
    const p = person(), admin = p?.role === "Owner" || p?.role === "Admin"
    if (PASSWORDS) return c.json({ members: ours(), you: p ? { id: p.id, role: p.role } : null, canManage: admin, signIn: false, passwords: true, link: `${PUBLIC_URL}/login` })
    let signIn = false
    if (admin) await sync(c).catch(err => { if (err instanceof Refused && err.status === 409) signIn = true; else console.error("[team] sync", (err as Error).message) })
    return c.json({ members: ours(), you: p ? { id: p.id, role: p.role } : null, canManage: admin, signIn, link: `${PUBLIC_URL}/login` })
  })
  /** Adds someone to the company at once, with a role; they sign in with that email from the link. */
  .post("/invite", allow("Admin"), async c => {
    const b = await c.req.json().catch(() => ({})) as { email?: string; role?: string }
    const email = String(b.email ?? "").trim().toLowerCase()
    const role: Role = b.role === "Admin" ? "Admin" : "Member"
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return c.json({ error: "That email does not look right." }, 400)
    if (ours().some(m => m.email === email)) return c.json({ error: "They are already in this workspace." }, 400)
    if (PASSWORDS) {
      if (byEmail(email)) return c.json({ error: "Someone with that email already has a password here." }, 400)
      const password = tempPassword()
      addPerson(email, email.split("@")[0], role, password, true)
      return c.json({ ok: true, email, password, link: `${PUBLIC_URL}/login` })
    }
    try {
      await call(c, "POST", "c/addUser", { user: { email, name: email.split("@")[0] }, role_id: await roleId(c, role) })
      await sync(c)
      return c.json({ ok: true, email, link: `${PUBLIC_URL}/login` })
    } catch (err) { return fail(c, err) }
  })
  .post("/:id{[A-Za-z0-9_-]{1,40}}/role", allow("Admin"), async c => {
    const m = target(c.req.param("id")), b = await c.req.json().catch(() => ({})) as { role?: string }
    const role: Role | null = b.role === "Admin" || b.role === "Member" ? b.role : null
    if (!m || !role) return c.json({ error: "No such person, or that role." }, 400)
    if (m.role === "Owner") return c.json({ error: "The Owner's role stays." }, 400)
    if (m.you) return c.json({ error: "Someone else changes your role." }, 400)
    if (PASSWORDS) { authDb.prepare("UPDATE member SET role = ? WHERE workspace = ? AND person = ?").run(role, ws().id, m.id); return c.json({ ok: true }) }
    try {
      await call(c, "PUT", `c/updateCUserRole/${m.id}`, { role_id: await roleId(c, role) })
      authDb.prepare("UPDATE member SET role = ? WHERE workspace = ? AND person = ?").run(role, ws().id, m.id)
      return c.json({ ok: true })
    } catch (err) { return fail(c, err) }
  })
  .post("/:id{[A-Za-z0-9_-]{1,40}}/remove", allow("Admin"), async c => {
    const m = target(c.req.param("id"))
    if (!m) return c.json({ error: "No such person." }, 404)
    if (m.role === "Owner") return c.json({ error: "The Owner can't be removed." }, 400)
    if (m.you) return c.json({ error: "You can't remove yourself." }, 400)
    if (PASSWORDS) { leave(m.id); forgetPassword(m.id); return c.json({ ok: true }) }
    try {
      await call(c, "DELETE", `c/removeUser/${m.id}`)
      leave(m.id)
      return c.json({ ok: true })
    } catch (err) { return fail(c, err) }
  })
  /** Password sign-in only: a new one-time password for someone who forgot theirs (their sessions end). */
  .post("/:id{[A-Za-z0-9_-]{1,40}}/password", allow("Admin"), async c => {
    if (!PASSWORDS) return c.json({ error: "This copy signs in another way." }, 404)
    const m = target(c.req.param("id"))
    if (!m) return c.json({ error: "No such person." }, 404)
    if (m.you) return c.json({ error: "Change your own on Settings, Team." }, 400)
    // only someone above them: an Admin resets a Member's, an Owner anyone's (so an Admin can't sign in as another Admin)
    if (m.role !== "Member" && person()?.role !== "Owner") return c.json({ error: "Only an Owner resets an Admin's or an Owner's password." }, 403)
    const password = tempPassword()
    setPassword(m.id, password, true)
    authDb.prepare("DELETE FROM session WHERE person = ?").run(m.id)
    return c.json({ ok: true, email: m.email, password, link: `${PUBLIC_URL}/login` })
  })
