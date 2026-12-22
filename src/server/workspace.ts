// Workspaces (auth, D196): one per business, each a 36Blocks company with its own SQLite file and its own viaSocket user.
// Every request runs inside its workspace (AsyncLocalStorage), so `db`, `kv` and `workspace()` reach only that business.
// Code that runs outside a request (module load, the boot health check) gets the legacy workspace: today's data, which
// stays at DATA_DIR/app.db. Timers that should run for everyone use `eachWorkspace`.
// The people, workspaces, members and sessions live in DATA_DIR/auth.db, apart from every workspace.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { AsyncLocalStorage } from "node:async_hooks"
import { DatabaseSync } from "node:sqlite"

// Under the test runner (`node --test` sets NODE_TEST_CONTEXT) with no DATA_DIR of its own: a fresh throwaway folder,
// never the worktree's data/ (P60, 20 Nov: a test without one ran line 57 below on the real auth.db with no WORKSPACE_ID,
// and every local run on new space quietly went back to an empty viaSocket user: all connections "expired").
if (!process.env.DATA_DIR && process.env.NODE_TEST_CONTEXT) process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "50agents-test-"))
export const DATA_DIR = process.env.DATA_DIR || path.resolve("data")
fs.mkdirSync(DATA_DIR, { recursive: true })

export type Workspace = {
  id: string
  name: string
  /** The 36Blocks company it is; null for the legacy workspace until its owner claims it. */
  companyId: string | null
  /** The viaSocket user every connection, AI thread and memory of this workspace sits under. */
  vsUser: string
  /** Its folder under DATA_DIR ("" for the legacy workspace). */
  dir: string
  /** Whether it gets the starting credits: only a person's first workspace does. */
  freeStart: boolean
}
export type Role = "Owner" | "Admin" | "Member"
export type Person = { id: string; name: string; email: string; role: Role }

export const LEGACY = "legacy"
/** Today's viaSocket user, kept so the legacy workspace keeps its connections, threads and memory. */
// Only the hosted app (Embarko sets APP_NAME) uses the live user by default; any local run, test or script gets a
// local one unless WORKSPACE_ID says otherwise (13 Nov: local scripts had written into live's viaSocket history).
// A hosted app's first workspace is ws-<APP_NAME> unless WORKSPACE_ID names it (the hosted 50agents Cloud sets its own).
const LEGACY_VS = process.env.WORKSPACE_ID || (process.env.APP_NAME ? `ws-${process.env.APP_NAME.toLowerCase().replace(/[^a-z0-9-]/g, "-")}` : `ws-local-${(process.env.USER || "dev").toLowerCase().replace(/[^a-z0-9-]/g, "-")}`)

// timeout: a restarting server (tsx watch, a deploy) briefly overlaps the old one; wait for its lock instead of failing.
export const authDb = new DatabaseSync(path.join(DATA_DIR, "auth.db"), { timeout: 5000 })
authDb.exec(`PRAGMA journal_mode=WAL;
  CREATE TABLE IF NOT EXISTS workspace (id TEXT PRIMARY KEY, name TEXT NOT NULL, company_id TEXT UNIQUE, vs_user TEXT NOT NULL UNIQUE, dir TEXT NOT NULL, created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS person (id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL, created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS member (workspace TEXT NOT NULL, person TEXT NOT NULL, role TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (workspace, person));
  CREATE TABLE IF NOT EXISTS session (id TEXT PRIMARY KEY, person TEXT NOT NULL, workspace TEXT, token TEXT, checked_at TEXT NOT NULL, expires_at TEXT NOT NULL);`)
// 36Blocks' refresh token (rotates on every use), so the session's 36Blocks token can be renewed when it runs out.
try { authDb.exec("ALTER TABLE session ADD COLUMN refresh TEXT") } catch { /* already there */ }
// The 36Blocks token from sign-in itself, before it was moved into a company: making a company and switching need it
// (a company's own token is refused there, 13 Nov live).
try { authDb.exec("ALTER TABLE session ADD COLUMN base TEXT") } catch { /* already there */ }
// When the person first signed in to this workspace; null for someone added from Team who has not yet.
// Where a person, and the workspace they made, came from (the website's utm_* links, the referrer, the time): first touch, never overwritten.
for (const sql of ["ALTER TABLE person ADD COLUMN source TEXT", "ALTER TABLE workspace ADD COLUMN source TEXT", "ALTER TABLE workspace ADD COLUMN created_by TEXT"]) try { authDb.exec(sql) } catch { /* already there */ }
// Closed by its Owner (kept 30 days, then removed); and whether it gets the starting credits.
for (const sql of ["ALTER TABLE workspace ADD COLUMN deleted_at TEXT", "ALTER TABLE workspace ADD COLUMN free_start INTEGER NOT NULL DEFAULT 1", "ALTER TABLE workspace ADD COLUMN sealed INTEGER NOT NULL DEFAULT 0"]) try { authDb.exec(sql) } catch { /* already there */ }
// Workspaces made before created_by was kept: their Owner made them (so a second workspace of theirs starts with no free credits).
try { authDb.exec("UPDATE workspace SET created_by = (SELECT person FROM member WHERE member.workspace = workspace.id AND member.role = 'Owner' LIMIT 1) WHERE created_by IS NULL") } catch { /* member not there yet */ }
try { authDb.exec("ALTER TABLE member ADD COLUMN joined_at TEXT"); authDb.exec("UPDATE member SET joined_at = at") } catch { /* already there */ } // everyone before Team had signed in
authDb.prepare("INSERT OR IGNORE INTO workspace (id, name, company_id, vs_user, dir, created_at) VALUES (?, ?, NULL, ?, '', ?)").run(LEGACY, (process.env.LEGACY_WORKSPACE_NAME || "").trim() || "My workspace", LEGACY_VS, new Date().toISOString())
// Off the hosted app, the first workspace always follows LEGACY_VS: an auth.db made before 13 Nov kept the live user.
if (!process.env.APP_NAME) authDb.prepare("UPDATE workspace SET vs_user = ? WHERE id = ? AND vs_user <> ?").run(LEGACY_VS, LEGACY, LEGACY_VS)

type Row = { id: string; name: string; company_id: string | null; vs_user: string; dir: string; free_start: number }
const toWs = (r: Row): Workspace => ({ id: r.id, name: r.name, companyId: r.company_id, vsUser: r.vs_user, dir: r.dir, freeStart: r.free_start !== 0 })
// A closed workspace is gone for everyone: no sign-in lands there, no timer runs it.
export const getWorkspace = (id: string) => { const r = authDb.prepare("SELECT * FROM workspace WHERE id = ? AND deleted_at IS NULL").get(id) as Row | undefined; return r ? toWs(r) : null }
export const workspaceOfCompany = (companyId: string) => { const r = authDb.prepare("SELECT * FROM workspace WHERE company_id = ? AND deleted_at IS NULL").get(companyId) as Row | undefined; return r ? toWs(r) : null }
export const allWorkspaces = () => (authDb.prepare("SELECT * FROM workspace WHERE deleted_at IS NULL ORDER BY created_at").all() as Row[]).map(toWs)
/** Whether this workspace gets the starting credits (Settings asks before granting them). */
export const startCredits = () => ws().freeStart

/** Renames the current workspace where people see it (account menu, switcher, delete). 3 to 80 letters; else unchanged. */
export function renameWorkspace(name: string) {
  const n = name.trim().replace(/\s+/g, " ")
  if (n.length >= 3 && n.length <= 80) authDb.prepare("UPDATE workspace SET name = ? WHERE id = ?").run(n, ws().id)
}

/** Closes a workspace now (its Owner deleted it): everyone is signed out of it and nothing runs it. Data stays 30 days. */
export function closeWorkspace(id: string) {
  if (id === LEGACY) throw new Error("The first workspace can't be deleted.")
  authDb.prepare("UPDATE workspace SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL").run(new Date().toISOString(), id)
  authDb.prepare("DELETE FROM session WHERE workspace = ?").run(id)
}
export const HOLD_DAYS = 30
/** Workspaces closed more than 30 days ago: their folders go for good, then their rows. Returns their ids. */
export function purgeClosed(now = Date.now(), beforeRemove: (id: string, vsUser: string) => void = () => {}) {
  const old = authDb.prepare("SELECT id, dir, vs_user FROM workspace WHERE deleted_at IS NOT NULL AND deleted_at < ? AND id <> ?").all(new Date(now - HOLD_DAYS * 86_400_000).toISOString(), LEGACY) as { id: string; dir: string; vs_user: string }[]
  for (const w of old) {
    beforeRemove(w.id, w.vs_user)
    if (w.dir && w.dir.startsWith("ws/")) fs.rmSync(path.join(DATA_DIR, w.dir), { recursive: true, force: true })
    authDb.prepare("DELETE FROM member WHERE workspace = ?").run(w.id)
    authDb.prepare("DELETE FROM workspace WHERE id = ?").run(w.id)
  }
  return old.map(w => w.id)
}
export const legacy = () => getWorkspace(LEGACY)!

/** A new workspace for a 36Blocks company; the legacy one when `claimLegacy` and it is still unclaimed. */
export function createWorkspace(companyId: string, name: string, claimLegacy: boolean, creator?: string): Workspace {
  const have = workspaceOfCompany(companyId)
  if (have) return have
  if (claimLegacy && legacy().companyId === null && !(authDb.prepare("SELECT sealed FROM workspace WHERE id = ?").get(LEGACY) as { sealed: number }).sealed) {
    authDb.prepare("UPDATE workspace SET company_id = ?, name = ? WHERE id = ?").run(companyId, name, LEGACY)
    return legacy()
  }
  const id = `w-${companyId}`
  // Starting credits only for a person's first workspace: a second, third... starts at 0.
  const first = !creator || !authDb.prepare("SELECT 1 FROM workspace WHERE created_by = ?").get(creator)
  authDb.prepare("INSERT INTO workspace (id, name, company_id, vs_user, dir, created_at, created_by, free_start) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(id, name, companyId, `ws-c${companyId}`, `ws/${id}`, new Date().toISOString(), creator ?? null, first ? 1 : 0)
  return getWorkspace(id)!
}

type Ctx = { ws: Workspace; person?: Person }
const als = new AsyncLocalStorage<Ctx>()
/** Runs `fn` (and everything it starts, timers included) inside one workspace, as one person or as the system. */
export const inWorkspace = <T,>(ws: Workspace, person: Person | undefined, fn: () => T): T => als.run({ ws, person }, fn)
/** The workspace this code runs for; the legacy one outside any request. */
export const ws = (): Workspace => als.getStore()?.ws ?? legacy()
/** The signed-in person, or undefined for the timer, viaSocket's tool calls and boot. */
export const person = (): Person | undefined => als.getStore()?.person

/** Who runs 50agents itself (sign-ups, credits by hand, the backup): anyone whose email is in OPERATOR_EMAILS, and the
 *  Owner of the first workspace while it has one. Never the test login. */
export function operator() {
  const p = person()
  if (!p || p.id === "smoke" || p.id === "local") return false
  const emails = (process.env.OPERATOR_EMAILS ?? "").toLowerCase().split(",").map(e => e.trim()).filter(Boolean)
  return emails.includes(p.email.toLowerCase()) || (ws().id === LEGACY && p.role === "Owner")
}

/** The first workspace emptied for good (its Owner deleted it): nobody is in it, it is never claimed again, and it stays
 *  as the place where the live end-to-end check runs. Its data is wiped by the caller (account.ts). */
export function sealLegacy() {
  authDb.prepare("UPDATE workspace SET company_id = NULL, created_by = NULL, sealed = 1, name = 'viaSocket' WHERE id = ?").run(LEGACY)
  authDb.prepare("DELETE FROM member WHERE workspace = ? AND person <> 'smoke'").run(LEGACY)
  authDb.prepare("DELETE FROM session WHERE workspace = ? AND person <> 'smoke'").run(LEGACY)
}

const RANK: Record<Role, number> = { Member: 0, Admin: 1, Owner: 2 }
/** Whether the person this code runs for has at least this role. The timer and viaSocket's tool calls (no person) act for
 *  the workspace and pass; what they do that needs a yes goes through Needs you. */
export const atLeast = (need: Role) => { const p = person(); return !p || RANK[p.role] >= RANK[need] }
/** A route guard: `api.post("/x", allow("Admin"), handler)`. */
export const allow = (need: Role) => async (c: { json: (b: unknown, s: 403) => Response }, next: () => Promise<void>) => {
  if (!atLeast(need)) return c.json({ error: need === "Owner" ? "Only the workspace's Owner can do this." : "Only an Owner or Admin can do this." }, 403)
  await next()
}

/** Runs `fn` once for every workspace, one after the other; one workspace's error never stops the rest. */
export async function eachWorkspace(fn: (w: Workspace) => Promise<void> | void, label = "each") {
  for (const w of allWorkspaces()) {
    try { await inWorkspace(w, undefined, () => fn(w)) } catch (err) { console.error(`[${label} ${w.id}]`, err) }
  }
}
