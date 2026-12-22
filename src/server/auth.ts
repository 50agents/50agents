// Sign-in, workspaces and sessions (auth slice 1). With AUTH_MODE=password people sign in with an email and password kept
// here (password.ts), in one workspace. With AUTH_MODE=36blocks they sign in with 36Blocks:
import { FAVICON } from "./favicon"
// its screen gives a `proxy_auth_token`; we read the person with viaSocket's `login.details`, find (or make) their workspace,
// a 36Blocks company, and keep a session of ours in an HTTP-only cookie. The 36Blocks token stays on the server.
import { randomBytes, timingSafeEqual, createHash } from "node:crypto"
import { Hono, type MiddlewareHandler } from "hono"
import { getCookie, setCookie, deleteCookie } from "hono/cookie"
import type { LoginUser } from "viasocket-apps"
import { BLOCK_REF, LEGACY_OWNER_EMAIL, ON_EMBARKO, PASSWORDS, SECURE_COOKIES, SIGN_IN, SMOKE_KEY, SMOKE_LOGIN, TRUST_PROXY } from "./env"
import { endOtherSessions, mustChange, setPassword, signInWith, weak, MIN_PASSWORD } from "./password"
import { viasocket } from "./viasocket"
import { signInPage as signIn } from "./signin-page"
import { authDb, createWorkspace, getWorkspace, inWorkspace, legacy, LEGACY, operator, person as currentPerson, workspaceOfCompany, ws, type Person, type Role, type Workspace } from "./workspace"

const DAY = 86_400_000
const SESSION_DAYS = 30
const RECHECK_MS = 15 * 60_000
const API = "https://routes.msg91.com/api"
const same = (a = "", b = "") => !!a && !!b && timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest())

/** 36Blocks' role name, read into ours. The company's creator is its Owner. */
export function roleOf(name: string | null | undefined): Role {
  const n = (name ?? "").toLowerCase()
  if (/owner|creator|super/.test(n)) return "Owner"
  if (/admin/.test(n)) return "Admin"
  return "Member"
}

// ---- 36Blocks calls -------------------------------------------------------------------------------------------------
const details = (token: string) => viasocket().login.details(token)
async function createCompany(token: string, name: string): Promise<{ id: string } | { error: string; unauthorized?: true }> {
  const r = await fetch(`${API}/c/createCompany`, { method: "POST", headers: { proxy_auth_token: token, "content-type": "application/json" }, body: JSON.stringify({ company: { name } }) })
  const body = await r.json().catch(() => null) as { data?: { id?: number; message?: string }; errors?: unknown; status?: string } | null
  if (r.ok && body?.data?.id) return { id: String(body.data.id) }
  if (r.status === 422) return { error: "That name is taken. Add your city or a word to make it yours." }
  if (r.status === 401) return { error: "Please sign in again to finish.", unauthorized: true }
  console.error("[auth] createCompany", r.status, JSON.stringify(body).slice(0, 300))
  return { error: "That did not work. Try again in a moment." }
}
/** Moves a 36Blocks session into one company; the answer is the token for it. */
async function enter(token: string, companyId: string) {
  const { jwt } = await viasocket().login.switchCompany(token, companyId)
  return jwt ?? token
}

// ---- people, members, sessions --------------------------------------------------------------------------------------
type SessionRow = { id: string; person: string; workspace: string | null; token: string | null; checked_at: string; expires_at: string; refresh: string | null; base: string | null }
const iso = (ms = Date.now()) => new Date(ms).toISOString()

function savePerson(u: LoginUser) {
  authDb.prepare("INSERT INTO person (id, name, email, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, email = excluded.email").run(String(u.id), u.name || u.email, u.email.toLowerCase(), iso())
}
/** A member who signed in: their role, and when they first came in. */
function saveMember(w: Workspace, personId: string, role: Role) {
  authDb.prepare("INSERT INTO member (workspace, person, role, at, joined_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(workspace, person) DO UPDATE SET role = excluded.role, joined_at = coalesce(member.joined_at, excluded.joined_at)").run(w.id, personId, role, iso(), iso())
}
function personIn(w: Workspace, personId: string): Person | null {
  const r = authDb.prepare("SELECT p.id, p.name, p.email, m.role FROM person p JOIN member m ON m.person = p.id WHERE p.id = ? AND m.workspace = ?").get(personId, w.id) as Person | undefined
  return r ?? null
}
function newSession(personId: string, workspace: string | null, token: string | null, ms = SESSION_DAYS * DAY, refresh: string | null = null, base: string | null = null) {
  const id = randomBytes(32).toString("base64url")
  authDb.prepare("INSERT INTO session (id, person, workspace, token, checked_at, expires_at, refresh, base) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(id, personId, workspace, token, iso(), iso(Date.now() + ms), refresh, base ?? token)
  return id
}
/** This request's session id: the website's `s` cookie, or the phone app's `Authorization: Bearer <id>` (the same id). */
const sidOf = (c: Parameters<MiddlewareHandler>[0]) => getCookie(c, "s") || (/^Bearer ([A-Za-z0-9_-]{20,})$/.exec(c.req.header("authorization") ?? "")?.[1] ?? "")
/** The signed-in session of this request (Team needs its 36Blocks token). */
export const sessionOf = (c: Parameters<MiddlewareHandler>[0]) => getSession(sidOf(c)) ?? null
/** 36Blocks refused the token: set it aside until the person signs in again. */
export const dropToken = (sessionId: string) => authDb.prepare("UPDATE session SET token = NULL WHERE id = ?").run(sessionId)
const getSession = (id: string) => authDb.prepare("SELECT * FROM session WHERE id = ? AND expires_at > ?").get(id, iso()) as SessionRow | undefined
const dropSession = (id: string) => authDb.prepare("DELETE FROM session WHERE id = ?").run(id)

/** The workspace a signed-in 36Blocks user should land in: the current company if it is one of ours, else the first of ours. */
async function landing(token: string, u: LoginUser): Promise<{ w: Workspace; token: string; u: LoginUser } | null> {
  const cur = u.currentCompany && workspaceOfCompany(String(u.currentCompany.id))
  if (cur) return { w: cur, token, u }
  const ours = u.companies.map(c => workspaceOfCompany(String(c.id))).find(Boolean)
  if (!ours) return null
  const t = await enter(token, ours.companyId!)
  return { w: ours, token: t, u: await details(t) }
}

function cookieOut(c: Parameters<MiddlewareHandler>[0], id: string, ms = SESSION_DAYS * DAY) {
  setCookie(c, "s", id, { httpOnly: true, secure: SECURE_COOKIES, sameSite: "Lax", maxAge: Math.floor(ms / 1000), path: "/" })
}

// ---- pages ------------------------------------------------------------------------------------------------------------
const esc = (s: string) => s.replace(/[&<>"']/g, ch => `&#${ch.charCodeAt(0)};`)
const page = (title: string, body: string) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title>${FAVICON}
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Schibsted+Grotesk:wght@400;600&display=swap">
<style>body{margin:0;min-height:100dvh;display:grid;place-items:center;font-family:'Schibsted Grotesk',system-ui,sans-serif;background:#fff;color:#0a0a0a}main,form{width:min(360px,calc(100% - 32px));display:grid;gap:12px}h1{font-size:22px;margin:0}p{margin:0;color:#737373;font-size:14px}.err{color:#dc2626}input,button{font:inherit;font-size:16px;padding:10px 12px;border-radius:8px;border:1px solid #e5e5e5}button{background:#171717;color:#fff;border:0;cursor:pointer}</style>
${body}</html>`

/** The sign-in page; for the phone app (app = true) 36Blocks returns to /auth/callback/app. */
const signInPage = (error = "", app = false) => PASSWORDS ? passwordPage(error) : signIn(BLOCK_REF, error, app ? "/auth/callback/app" : "/auth/callback")
/** Password sign-in's page (AUTH_MODE=password). */
const passwordPage = (error = "", email = "") => page("Sign in · 50agents", `<form method="post" action="/auth/password"><h1>Sign in</h1>
${error ? `<p class="err">${esc(error)}</p>` : ""}<input name="email" type="email" aria-label="Email" placeholder="you@business.com" value="${esc(email)}" autocomplete="username" required autofocus>
<input name="password" type="password" aria-label="Password" placeholder="Password" autocomplete="current-password" required><button>Sign in</button>
<p>Forgot it? Ask your workspace's Owner or an Admin to set a new one on Settings, Team.</p></form>`)
const changePage = (error = "") => page("New password · 50agents", `<form method="post" action="/auth/password/change"><h1>Pick your own password</h1>
<p>You signed in with a one-time password. Pick one only you know, at least ${MIN_PASSWORD} characters.</p>
${error ? `<p class="err">${esc(error)}</p>` : ""}<input name="password" type="password" aria-label="New password" autocomplete="new-password" minlength="${MIN_PASSWORD}" required autofocus><button>Save and go on</button></form>`)

const namePage = (who: string, claim: boolean, error = "", value = "", more = false) => page("Your business · 50agents", `<form method="post" action="/auth/workspace${more ? "?new=1" : ""}"><h1>${more ? "A new workspace" : "Your business"}</h1>
<p>${more ? "One workspace per business. Its agents, apps, connections and credits are its own; a new one starts with no free credits." : `Hi ${esc(who)}. One workspace per business; you can invite your team next.`}${claim ? " Your current 50agents workspace moves here, with everything in it." : ""}</p>
${more ? `<p><a href="/">Back</a></p>` : ""}
${error ? `<p class="err">${esc(error)}</p>` : ""}<input name="name" aria-label="Business name" placeholder="Acme Traders" value="${esc(value)}" minlength="3" maxlength="50" required autofocus><button>Create workspace</button></form>`)

// ---- routes -----------------------------------------------------------------------------------------------------------
export const auth = new Hono()

// ---- where sign-ups come from ------------------------------------------------------------------------------------------
/** The website's links carry utm_* and lv; they are kept in a cookie across 36Blocks' round trip, with the referrer and the time. */
// lv: the landing version (orbit, stage, strip), added by the website to every link so ad UTMs never hide it.
const UTM = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "lv"] as const
// go: the /go code that brought them (src/server/go-links.ts); only that route sets it, never a query string.
export type Source = Partial<Record<(typeof UTM)[number], string>> & { referrer?: string; landing?: string; go?: string; at: string }
function sourceOf(c: Parameters<MiddlewareHandler>[0]): Source | null {
  const s: Source = { at: iso() }
  for (const k of UTM) { const v = c.req.query(k); if (v) s[k] = v.slice(0, 100) }
  const ref = c.req.header("referer") ?? ""
  if (ref && !ref.startsWith(new URL(c.req.url).origin)) s.referrer = ref.slice(0, 300)
  return Object.keys(s).length > 1 ? s : null
}
/** Keeps a source in the `src` cookie across 36Blocks' round trip (a day). First touch only: a cookie already there stays. */
export function keepSourceCookie(c: Parameters<MiddlewareHandler>[0], s: Source) {
  if (!getCookie(c, "src")) setCookie(c, "src", Buffer.from(JSON.stringify(s)).toString("base64url"), { httpOnly: true, secure: SECURE_COOKIES, sameSite: "Lax", maxAge: 86_400, path: "/" })
}
const readSource = (c: Parameters<MiddlewareHandler>[0]): Source | null => {
  try { const v = getCookie(c, "src"); return v ? JSON.parse(Buffer.from(v, "base64url").toString("utf8")) as Source : null } catch { return null }
}
/** First touch only: a later visit never replaces it. */
const keepSource = (personId: string, s: Source | null) => { if (s) authDb.prepare("UPDATE person SET source = ? WHERE id = ? AND source IS NULL").run(JSON.stringify(s), personId) }

// ---- last touch: the UTMs of the /login visit itself (kept apart from the first touch above, which never changes) ------------
for (const sql of ["ALTER TABLE person ADD COLUMN last_touch TEXT"]) try { authDb.exec(sql) } catch { /* already there */ }
const LAST = ["utm_source", "utm_medium", "utm_campaign", "utm_content"] as const
/** The four UTMs of this /login address, plain and short; null when it carries none. */
export function lastTouchOf(query: (k: string) => string | undefined): Record<string, string> | null {
  const out: Record<string, string> = {}
  for (const k of LAST) { const v = query(k); if (v) out[k] = v.slice(0, 100) }
  return Object.keys(out).length ? out : null
}
/** The newest /login visit decides: its UTMs replace the last touch, and a visit without any clears it. */
function keepLastTouch(c: Parameters<MiddlewareHandler>[0], t: Record<string, string> | null) {
  if (t) setCookie(c, "lt", Buffer.from(JSON.stringify(t)).toString("base64url"), { httpOnly: true, secure: SECURE_COOKIES, sameSite: "Lax", maxAge: 86_400, path: "/" })
  else if (getCookie(c, "lt")) deleteCookie(c, "lt", { path: "/" })
}
const readLastTouch = (c: Parameters<MiddlewareHandler>[0]): Record<string, string> | null => {
  try { const v = getCookie(c, "lt"); return v ? lastTouchOf(k => (JSON.parse(Buffer.from(v, "base64url").toString("utf8")) as Record<string, string>)[k]) : null } catch { return null }
}
/** Saved on sign-in, with whether an ask came along; read once by `signed_up`. A callback that arrives without UTMs (36Blocks
 *  can call back twice, or a person signs in again before naming a workspace) never wipes the UTMs already saved: only a
 *  newer /login visit that had UTMs replaces them. The ask flag only ever turns on here. */
export function saveLastTouch(personId: string, t: Record<string, string> | null, draft: boolean) {
  let before: Record<string, unknown> = {}
  try { const r = authDb.prepare("SELECT last_touch FROM person WHERE id = ?").get(personId) as { last_touch: string | null } | undefined; before = r?.last_touch ? JSON.parse(r.last_touch) : {} } catch { before = {} }
  const kept: Record<string, string> = {}
  if (!t) for (const k of LAST) if (typeof before[k] === "string") kept[k] = before[k] as string
  authDb.prepare("UPDATE person SET last_touch = ? WHERE id = ?").run(JSON.stringify({ ...(t ?? kept), draft: draft || before.draft === true }), personId)
}

// ---- the ask a search page sends (spec search-draft, 18 Nov) ---------------------------------------------------------------
/** Search pages link to /login?draft=<ask>. It is kept in the `draft` cookie across 36Blocks' round trip (an hour) and,
 *  once signed in, the person lands on /chief/new?draft=<ask>: Captain's box holds it and they press Enter themselves.
 *  Never send=1 from here: a link from outside must not make Captain act on words the person did not send. */
export const DRAFT_MAX = 500
/** Plain text only: control characters out (new lines and tabs stay), at most 500 characters. Never rendered as HTML. */
export function cleanDraft(v: string | null | undefined): string {
  // eslint-disable-next-line no-control-regex
  return [...(v ?? "").replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g, "")].slice(0, DRAFT_MAX).join("").trim()
}
/** Where a signed-in person lands: Captain with the ask in the box when there is one, else Home. */
export const landingPath = (draft: string) => (draft ? `/chief/new?draft=${encodeURIComponent(draft)}&from=search` : "/")
const readDraft = (c: Parameters<MiddlewareHandler>[0]) => {
  try { const v = getCookie(c, "draft"); return v ? cleanDraft(Buffer.from(v, "base64url").toString("utf8")) : "" } catch { return "" }
}
/** "Confirm it's you" (Settings > Team) signs out and back in, then returns to the screen it came from: a path on this app only. */
const backPath = (v: unknown): v is string => typeof v === "string" && /^\/(?![/\\])[A-Za-z0-9/_-]{0,80}$/.test(v)
// ---- the phone app's sign-in (Google refuses sign-in inside an app's web view) ----------------------------------------
/** The app opens /login?app=1 in the phone's real browser. That browser signs in as on the website; at the landing it
 *  goes back to the app with a one-time code (2 minutes, used once), and the app swaps it at POST /auth/app for the
 *  session. A plain /login visit clears the mark, so a website sign-in in the same browser is never sent to the app. */
export const APP_RETURN = "fiftyagents://sign-in"
const APP_CODE_MS = 2 * 60_000
authDb.exec("CREATE TABLE IF NOT EXISTS app_code (hash TEXT PRIMARY KEY, session TEXT NOT NULL, expires_at TEXT NOT NULL)")
const hashOf = (code: string) => createHash("sha256").update(code).digest("hex")
function appCode(sid: string) {
  authDb.prepare("DELETE FROM app_code WHERE expires_at <= ?").run(iso())
  const code = randomBytes(32).toString("base64url")
  authDb.prepare("INSERT INTO app_code (hash, session, expires_at) VALUES (?, ?, ?)").run(hashOf(code), sid, iso(Date.now() + APP_CODE_MS))
  return code
}

/** The landing after sign-in: the kept ask is used once, then its cookie goes. A sign-in the app started goes back to the app. */
const landHere = (c: Parameters<MiddlewareHandler>[0], sid: string, forApp = false) => {
  // The mark stays until it runs out (15 min) or a plain /login clears it: 36Blocks can call back twice, and whichever
  // callback the browser ends up showing must also go back to the app, not to the website.
  if (forApp || getCookie(c, "app")) {
    deleteCookie(c, "s", { path: "/" }) // the session belongs to the app, not to this browser
    return c.redirect(`${APP_RETURN}?code=${appCode(sid)}`)
  }
  const back = getCookie(c, "back")
  if (back) { deleteCookie(c, "back", { path: "/" }); if (backPath(back)) return c.redirect(back) }
  deleteCookie(c, "lt", { path: "/" })
  const d = readDraft(c)
  if (d) deleteCookie(c, "draft", { path: "/" })
  return c.redirect(landingPath(d))
}

auth.get("/login", c => {
  const draft = cleanDraft(c.req.query("draft"))
  if (!SIGN_IN) return c.redirect(landingPath(draft))
  // Already signed in, in a workspace, with an ask: straight to Captain, no sign-in page.
  const sess = getSession(getCookie(c, "s") ?? "")
  const w = sess?.workspace ? getWorkspace(sess.workspace) : null
  if (draft && sess && w && personIn(w, sess.person)) return c.redirect(landingPath(draft))
  // The newest ask wins (unlike the source, which is first touch).
  if (draft) setCookie(c, "draft", Buffer.from(draft).toString("base64url"), { httpOnly: true, secure: SECURE_COOKIES, sameSite: "Lax", maxAge: 3600, path: "/" })
  if (c.req.query("app") === "1") setCookie(c, "app", "1", { httpOnly: true, secure: SECURE_COOKIES, sameSite: "Lax", maxAge: 900, path: "/" })
  else if (getCookie(c, "app") && c.req.query("again") !== "1") deleteCookie(c, "app", { path: "/" })
  const forApp = c.req.query("app") === "1" || (c.req.query("again") === "1" && !!getCookie(c, "app"))
  if (c.req.query("again") === "1") return c.html(signInPage("Please sign in again to finish.", forApp))
  keepLastTouch(c, lastTouchOf(k => c.req.query(k)))
  const s = sourceOf(c)
  if (s) keepSourceCookie(c, s)
  return c.html(signInPage("", forApp))
})

/** 36Blocks lands here (redirect with ?proxy_auth_token=, or our page posts it). The phone app's sign-in lands on
 *  /auth/callback/app: the mark is in the address, so it survives 36Blocks' round trip even where a cookie is not sent
 *  (a cross-site form post) or was cleared on the way. */
auth.on(["GET", "POST"], ["/auth/callback", "/auth/callback/app"], async c => {
  if (PASSWORDS) return c.redirect("/login") // this copy signs in with passwords only
  const forApp = c.req.path.endsWith("/app") || !!getCookie(c, "app")
  // carried on to "Your business" (a first sign-in names its workspace there, same site, before going back to the app)
  if (forApp) setCookie(c, "app", "1", { httpOnly: true, secure: SECURE_COOKIES, sameSite: "Lax", maxAge: 900, path: "/" })
  const form = c.req.method === "POST" ? await c.req.parseBody() : {}
  const token = c.req.method === "POST" ? String(form.proxy_auth_token ?? "") : c.req.query("proxy_auth_token") ?? ""
  const refresh = (c.req.method === "POST" ? String(form.refresh_token ?? "") : c.req.query("refresh_token") ?? "") || null
  if (!token) return c.html(signInPage(c.req.query("error_description") || "Sign-in did not finish. Try again.", forApp), 400)
  let u: LoginUser
  try { u = await details(token) } catch (err) { console.error("[auth] getDetails", (err as Error).message); return c.html(signInPage("Sign-in did not finish. Try again.", forApp), 401) }
  savePerson(u)
  keepSource(String(u.id), readSource(c))
  saveLastTouch(String(u.id), readLastTouch(c), !!readDraft(c)) // the lt cookie stays until they land (landHere): a second callback must still find it
  const land = await landing(token, u).catch(err => { console.error("[auth] landing", err); return null })
  if (!land) { cookieOut(c, newSession(String(u.id), null, token, DAY, refresh, token), DAY); return c.redirect("/auth/workspace") }
  saveMember(land.w, String(u.id), roleOf(land.u.currentCompany?.role?.name))
  const sid = newSession(String(u.id), land.w.id, land.token, SESSION_DAYS * DAY, refresh, token)
  cookieOut(c, sid)
  return landHere(c, sid, forApp)
})

/** First sign-in with no workspace of ours: name the business, which makes its 36Blocks company. */
auth.get("/auth/workspace", c => {
  if (PASSWORDS) return c.redirect("/") // password sign-in keeps one workspace
  const s = getSession(getCookie(c, "s") ?? "")
  if (!s?.token) return c.redirect(s ? "/auth/logout" : "/login")
  const more = c.req.query("new") === "1" // "New workspace" from the account menu, by someone already in one
  if (s.workspace && !more) return c.redirect("/")
  const p = authDb.prepare("SELECT name, email FROM person WHERE id = ?").get(s.person) as { name: string; email: string }
  return c.html(namePage(p.name, claims(p.email), "", "", !!s.workspace))
})
auth.post("/auth/workspace", async c => {
  if (PASSWORDS) return c.redirect("/")
  const sid = getCookie(c, "s") ?? "", s = getSession(sid)
  if (!s?.token) return c.redirect(s ? "/auth/logout" : "/login")
  const more = !!s.workspace
  if (more && c.req.query("new") !== "1") return c.redirect("/")
  const p = authDb.prepare("SELECT name, email FROM person WHERE id = ?").get(s.person) as { name: string; email: string }
  const name = String((await c.req.parseBody()).name ?? "").trim().replace(/\s+/g, " ")
  if (name.length < 3 || name.length > 50) return c.html(namePage(p.name, claims(p.email), "A name of 3 to 50 letters.", name, more), 400)
  // The sign-in token, not a company's own (36Blocks refuses that here); renewed once if it ran out; else sign in again.
  let base = s.base ?? s.token
  let made = await createCompany(base, name)
  if ("unauthorized" in made) {
    const fresh = await freshBase(s).catch(() => null)
    if (fresh) { base = fresh; made = await createCompany(base, name) }
    if ("unauthorized" in made) { dropSession(sid); deleteCookie(c, "s", { path: "/" }); return c.redirect("/login?again=1") }
  }
  if ("error" in made) return c.html(namePage(p.name, claims(p.email), made.error, name, more), 400)
  const token = await enter(base, made.id)
  const w = createWorkspace(made.id, name, claims(p.email), s.person)
  const src = (authDb.prepare("SELECT source FROM person WHERE id = ?").get(s.person) as { source: string | null } | undefined)?.source ?? (readSource(c) ? JSON.stringify(readSource(c)) : null)
  authDb.prepare("UPDATE workspace SET source = coalesce(source, ?), created_by = coalesce(created_by, ?) WHERE id = ?").run(src, s.person, w.id)
  const u = await details(token).catch(() => null)
  saveMember(w, s.person, u ? roleOf(u.currentCompany?.role?.name) : "Owner")
  dropSession(sid)
  const newSid = newSession(s.person, w.id, token, SESSION_DAYS * DAY, (getSession(sid) ?? s).refresh, base)
  cookieOut(c, newSid)
  return landHere(c, newSid)
})

/** Password sign-in (AUTH_MODE=password): a session in the first workspace; a one-time password asks for a new one first. */
/** The client's address, for counting wrong tries: the socket's, or behind your own proxy (TRUST_PROXY) the right-most
 *  X-Forwarded-For entry, the one that proxy added. A client can't pick it by sending the header itself. */
const fromOf = (c: Parameters<MiddlewareHandler>[0]) => {
  if (TRUST_PROXY) { const hops = (c.req.header("x-forwarded-for") ?? "").split(",").map(h => h.trim()).filter(Boolean); if (hops.length) return hops[hops.length - 1] }
  return (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming?.socket?.remoteAddress || "direct"
}
auth.post("/auth/password", async c => {
  if (!PASSWORDS) return c.redirect("/login")
  const form = await c.req.parseBody()
  const email = String(form.email ?? "").slice(0, 200), pw = String(form.password ?? "").slice(0, 500)
  const r = await signInWith(email, pw, fromOf(c))
  if ("error" in r) return c.html(passwordPage(r.error, email), 401)
  const w = legacy()
  if (!personIn(w, r.id)) return c.html(passwordPage("You are not in this workspace any more. Ask its Owner.", email), 403)
  keepSource(r.id, readSource(c))
  authDb.prepare("UPDATE member SET joined_at = coalesce(joined_at, ?) WHERE workspace = ? AND person = ?").run(iso(), w.id, r.id)
  const sid = newSession(r.id, w.id, null)
  cookieOut(c, sid)
  if (r.mustChange) return c.redirect("/auth/password/change")
  return landHere(c, sid)
})
// Only for a one-time password: everyone else changes theirs on Settings, Team, which asks for the current one first.
auth.get("/auth/password/change", c => {
  const s = PASSWORDS ? getSession(sidOf(c)) : undefined
  if (!s) return c.redirect("/login")
  if (!mustChange(s.person)) return c.redirect("/")
  return c.html(changePage())
})
auth.post("/auth/password/change", async c => {
  const s = PASSWORDS ? getSession(sidOf(c)) : undefined
  if (!s) return c.redirect("/login")
  if (!mustChange(s.person)) return c.redirect("/")
  const pw = String((await c.req.parseBody()).password ?? "").slice(0, 500), bad = weak(pw)
  if (bad) return c.html(changePage(bad), 400)
  setPassword(s.person, pw)
  endOtherSessions(s.person, s.id)
  return landHere(c, s.id)
})

/** Search engines: only the sign-in page may be crawled; every other page also says noindex (index.html, the pages here). */
auth.get("/robots.txt", c => c.text("User-agent: *\nAllow: /login\nDisallow: /\n"))
const claims = (email: string) => !!LEGACY_OWNER_EMAIL && email.toLowerCase() === LEGACY_OWNER_EMAIL && legacy().companyId === null

/** The phone app swaps its one-time code for the session: the id goes in `Authorization: Bearer`, and the cookie is set
 *  too, for the app's own web views (naming a new workspace). Each code works once, for 2 minutes. */
auth.post("/auth/app", async c => {
  const body = await c.req.json().catch(() => null) as { code?: unknown } | null
  const code = typeof body?.code === "string" ? body.code : ""
  const row = code ? authDb.prepare("DELETE FROM app_code WHERE hash = ? RETURNING session, expires_at").get(hashOf(code)) as { session: string; expires_at: string } | undefined : undefined
  const s = row && row.expires_at > iso() ? getSession(row.session) : undefined
  if (!s) return c.json({ error: "That sign-in ran out. Please sign in again." }, 401)
  cookieOut(c, s.id, Math.max(1000, Date.parse(s.expires_at) - Date.now()))
  return c.json({ token: s.id, workspace: !!s.workspace })
})

auth.on(["GET", "POST"], "/auth/logout", async c => {
  const sid = sidOf(c), s = getSession(sid)
  if (s?.token) await viasocket().login.logout(s.token).catch(() => {})
  if (sid) dropSession(sid)
  deleteCookie(c, "s", { path: "/" })
  const next = c.req.query("next")
  if (backPath(next)) setCookie(c, "back", next, { httpOnly: true, secure: SECURE_COOKIES, sameSite: "Lax", maxAge: 3600, path: "/" })
  return c.redirect("/login")
})

/** The end-to-end check's login: a 1-hour session for the "smoke" person in the legacy workspace, where the check runs. */
/** Workspaces the test login may enter besides the first: those whose Owner runs 50agents (OPERATOR_EMAILS), never anyone
 *  else's (his "new space" with Gmail connected is the test workspace now). */
export function testable(): { id: string; name: string }[] {
  const emails = (process.env.OPERATOR_EMAILS ?? "").toLowerCase().split(",").map(e => e.trim()).filter(Boolean)
  if (!emails.length) return []
  return (authDb.prepare(`SELECT DISTINCT w.id, w.name FROM workspace w JOIN member m ON m.workspace = w.id AND m.role = 'Owner' JOIN person p ON p.id = m.person
    WHERE w.deleted_at IS NULL AND w.id <> ? AND lower(p.email) IN (${emails.map(() => "?").join(", ")}) ORDER BY w.created_at`).all(LEGACY, ...emails) as { id: string; name: string }[])
}

/**
 * The end-to-end check's login (same key as always): a 1-hour session for the "smoke" person. Without ?ws, the first
 * workspace, as Owner. With ?ws=<id>, an operator's own workspace, as Admin (it can't delete, export or change the team).
 * ?list=1 answers which workspaces it may enter: names and ids only.
 */
auth.post("/auth/test", c => {
  if (!(SMOKE_LOGIN || !SIGN_IN) || !SMOKE_KEY || !same(c.req.header("x-50agents-smoke"), SMOKE_KEY)) return c.json({ error: "no" }, 401)
  if (c.req.query("list") === "1") return c.json({ workspaces: [{ id: LEGACY, name: legacy().name, first: true }, ...testable()] })
  const want = c.req.query("ws")
  const w = !want || want === LEGACY ? legacy() : testable().some(t => t.id === want) ? getWorkspace(want) : null
  if (!w) return c.json({ error: "The test login can only enter the first workspace or one owned by whoever runs 50agents." }, 403)
  authDb.prepare("INSERT OR IGNORE INTO person (id, name, email, created_at) VALUES ('smoke', 'End-to-end check', 'smoke@50agents.test', ?)").run(iso())
  saveMember(w, "smoke", w.id === LEGACY ? "Owner" : "Admin")
  cookieOut(c, newSession("smoke", w.id, null, 3600_000), 3600_000)
  return c.json({ ok: true, workspace: { id: w.id, name: w.name } })
})

// ---- the gate -----------------------------------------------------------------------------------------------------------
const LOCAL: Person = { id: "local", name: "You", email: "local@localhost", role: "Owner" }
const open = (p: string) => p.startsWith("/hooks/") || p.startsWith("/tasks/") || p.startsWith("/files/") || p.startsWith("/open/") || p.startsWith("/auth/") || p === "/api/health" || p === "/login" || p === "/robots.txt"

/** A new sign-in token from the session's refresh token (it rotates); kept as the session's base. Null when it can't. */
async function freshBase(s: SessionRow): Promise<string | null> {
  if (!s.refresh) return null
  const r = await fetch(`${API}/c/refreshToken`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ refresh_token: s.refresh }) })
  const body = await r.json().catch(() => null) as { data?: { proxy_auth_token?: string; refresh_token?: string } } | null
  const t = body?.data?.proxy_auth_token
  authDb.prepare("UPDATE session SET base = ?, refresh = ? WHERE id = ?").run(t ?? s.base, t ? body?.data?.refresh_token ?? null : null, s.id)
  return r.ok && t ? t : null
}

/** Renews a run-out 36Blocks token with the session's refresh token (it rotates), back inside the workspace's company. */
async function renew(s: SessionRow, w: Workspace): Promise<string | null> {
  if (!s.refresh) return null
  const r = await fetch(`${API}/c/refreshToken`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ refresh_token: s.refresh }) })
  const body = await r.json().catch(() => null) as { data?: { proxy_auth_token?: string; refresh_token?: string } } | null
  const t = body?.data?.proxy_auth_token
  if (!r.ok || !t) { authDb.prepare("UPDATE session SET refresh = NULL WHERE id = ?").run(s.id); return null }
  const token = w.companyId ? await enter(t, w.companyId).catch(() => t) : t
  authDb.prepare("UPDATE session SET token = ?, refresh = ?, base = ? WHERE id = ?").run(token, body?.data?.refresh_token ?? null, t, s.id)
  return token
}

/**
 * Keeps the person's name and role current from 36Blocks, now and then, without holding up the request. It never signs
 * anyone out: who is in a workspace is our member table (the team screen keeps it in step with 36Blocks); a 36Blocks
 * token that ran out is renewed, or set aside until they sign in again (only team changes need it).
 */
function recheck(s: SessionRow, w: Workspace) {
  if (!s.token || Date.now() - Date.parse(s.checked_at) < RECHECK_MS) return
  authDb.prepare("UPDATE session SET checked_at = ? WHERE id = ?").run(iso(), s.id)
  void (async () => {
    let token = s.token!
    let u: LoginUser
    try { u = await details(token) } catch (err) {
      const status = (err as { status?: number | null }).status
      if (status !== 401 && status !== 403) return // 36Blocks down: try again next time
      const fresh = await renew(s, w).catch(() => null)
      if (!fresh) { authDb.prepare("UPDATE session SET token = NULL WHERE id = ?").run(s.id); return }
      token = fresh
      u = await details(token)
    }
    savePerson(u)
    if (u.currentCompany && String(u.currentCompany.id) === w.companyId) saveMember(w, s.person, roleOf(u.currentCompany.role?.name))
  })().catch(err => console.error("[auth] recheck", (err as Error).message))
}

/** Every request runs as a signed-in person in their workspace. Local runs without sign-in run as "You" in the legacy one. */
export const gate: MiddlewareHandler = async (c, next) => {
  const p = c.req.path
  if (open(p)) return next()
  const sid = sidOf(c)
  const s = sid ? getSession(sid) : undefined
  if (s && !s.workspace) return p.startsWith("/api/") ? c.json({ error: "no workspace yet" }, 401) : c.redirect("/auth/workspace")
  const w = s?.workspace ? getWorkspace(s.workspace) : null
  const who = s && w ? personIn(w, s.person) : null
  // a one-time password is swapped for the person's own before anything else opens
  if (s && w && who && PASSWORDS && mustChange(s.person)) return p.startsWith("/api/") ? c.json({ error: "Pick your own password first." }, 403) : c.redirect("/auth/password/change")
  if (s && w && who) { recheck(s, w); return inWorkspace(w, who, () => next()) }
  if (s) { dropSession(s.id); deleteCookie(c, "s", { path: "/" }) }
  if (!SIGN_IN) return inWorkspace(legacy(), LOCAL, () => next())
  return p.startsWith("/api/") ? c.json({ error: "signed out" }, 401) : c.redirect(`/login`)
}

/**
 * After this person leaves or deletes the workspace they are in: their session moves to another of their workspaces
 * (36Blocks switched to its company), or signed out when they have none. Returns where the screen should go.
 */
export async function moveOn(sessionId: string, personId: string, token: string | null, leaving: string): Promise<string> {
  const next = (authDb.prepare(`SELECT w.id FROM member m JOIN workspace w ON w.id = m.workspace WHERE m.person = ? AND w.id <> ? AND w.deleted_at IS NULL ORDER BY w.name`).all(personId, leaving) as { id: string }[])
    .map(r => getWorkspace(r.id)).find(Boolean)
  if (next) {
    const t = token && next.companyId ? await enter(token, next.companyId).catch(() => token) : token
    authDb.prepare("UPDATE session SET workspace = ?, token = ? WHERE id = ?").run(next.id, t, sessionId)
    return "/"
  }
  // Their only workspace is gone ("deleting the only workspace should log me out"): signed out; the next
  // sign-in has no workspace, so it goes to "Your business".
  return "/auth/logout"
}

/** GET /api/admin/signups: everyone who signed up, newest first, with where they came from and the workspaces they are in.
 *  The Owner of the first workspace only (not the test login). */
export const signups = new Hono().get("/signups", c => {
  const p = currentPerson()
  if (!operator()) return c.json({ error: "Only whoever runs 50agents sees sign-ups." }, 403)
  const people = authDb.prepare("SELECT id, name, email, created_at, source FROM person WHERE id NOT IN ('smoke', 'local') ORDER BY created_at DESC").all() as { id: string; name: string; email: string; created_at: string; source: string | null }[]
  const spaces = authDb.prepare("SELECT m.person, w.id, w.name, m.role, m.joined_at, w.created_by, w.source FROM member m JOIN workspace w ON w.id = m.workspace").all() as { person: string; id: string; name: string; role: string; joined_at: string | null; created_by: string | null; source: string | null }[]
  const parse = (v: string | null) => { try { return v ? JSON.parse(v) as Source : null } catch { return null } }
  return c.json({ count: people.length, signups: people.map(x => ({
    name: x.name, email: x.email, at: x.created_at, source: parse(x.source),
    workspaces: spaces.filter(w => w.person === x.id).map(w => ({ id: w.id, name: w.name, role: w.role, joined: !!w.joined_at, madeIt: w.created_by === x.id, source: parse(w.source) })),
  })) })
})

/** GET /api/me: who is signed in, where, and with what role (behind the gate). */
export const me = new Hono().get("/", c => {
  const s = getSession(sidOf(c))
  const p = currentPerson()
  const mine = s ? (authDb.prepare("SELECT w.id, w.name, m.role FROM member m JOIN workspace w ON w.id = m.workspace WHERE m.person = ? AND w.deleted_at IS NULL ORDER BY w.name").all(s.person) as { id: string; name: string; role: Role }[]) : []
  return c.json({ person: p ? { id: p.id, name: p.name, email: p.email } : null, role: p?.role ?? null, workspace: { id: ws().id, name: ws().name, first: ws().id === LEGACY }, workspaces: mine, signIn: SIGN_IN })
})
