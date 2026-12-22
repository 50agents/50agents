// The account basics (auth, the team 13 Nov "Go, as recommended"): switch workspace, export a workspace's data, delete a
// workspace (closed now, removed after 30 days), leave a workspace. Mounted at /api/account, behind the gate.
import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { Hono } from "hono"
import { moveOn, sessionOf } from "./auth"
import { zip } from "./backup"
import { closeDb, db, dbOf } from "./db"
import type { UserScope } from "viasocket-apps"
import { viasocket, workspace } from "./viasocket"
import { authDb, closeWorkspace, DATA_DIR, getWorkspace, inWorkspace, legacy, LEGACY, person, purgeClosed, sealLegacy, ws, type Workspace } from "./workspace"

const API = "https://routes.msg91.com/api"

/** Columns that hold keys to the business's apps: never leave the server, so never in an export. */
const SECRET = /(^|_)(auth_?id|script_?id|token|secret|password|key)$/i
/** Each person's own chats with Captain (their words, Captain's replies, which can quote their own inbox or DMs) stay out of
 *  the Owner's workspace export (D324, D339; security review of P117, 26 Nov). */
const PERSONAL = new Set(["chief_said", "chief_message", "chief_thread_meta"])
/** One workspace's data as readable JSON, a file per table, keys and people's chats left out; plus its uploaded files. */
export function exportOf(w: Workspace) {
  const h = dbOf(w), out: { name: string; data: Buffer }[] = []
  const tables = (h.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> '_migrations' ORDER BY name").all() as { name: string }[]).map(r => r.name).filter(t => !PERSONAL.has(t))
  for (const t of tables) {
    const rows = (h.prepare(`SELECT * FROM "${t}"`).all() as Record<string, unknown>[]).map(r => Object.fromEntries(Object.entries(r).filter(([k]) => !SECRET.test(k))))
    out.push({ name: `data/${t}.json`, data: Buffer.from(JSON.stringify(rows, null, 1)) })
  }
  const files = path.join(DATA_DIR, w.dir, "files")
  if (fs.existsSync(files)) for (const f of fs.readdirSync(files)) if (!f.endsWith(".json")) {
    let name = f
    try { name = `${f}-${(JSON.parse(fs.readFileSync(path.join(files, `${f}.json`), "utf8")) as { name?: string }).name ?? ""}` } catch { /* no meta */ }
    out.push({ name: `files/${name.replace(/[^\w.\- ]/g, "_").slice(0, 120)}`, data: fs.readFileSync(path.join(files, f)) })
  }
  out.push({ name: "README.txt", data: Buffer.from(`${w.name}, exported ${new Date().toISOString()}.\ndata/: one JSON file per kind of record (agents, tasks, Needs you, activity, credits...).\nfiles/: what people uploaded (chat uploads are kept 30 days; files on an app's records stay with their record).\nKeys to connected apps are left out.\n`) })
  return out
}

/** Stops everything a workspace runs in viaSocket: its automations' flows paused, its app connections revoked. */
export async function stopApps(): Promise<{ flows: number; connections: number; failed: number }> {
  const u = workspace()
  let flows = 0, connections = 0, failed = 0
  for (const f of await u.listFlows().catch(() => [])) {
    if (f.status === "deleted" || f.status === "paused") continue
    try { await u.setFlowStatus(f.id, 2); flows++ } catch { failed++ }
  }
  for (const c of (await u.listConnections().catch(() => [])) as { id?: string }[]) {
    if (!c.id) continue
    try { await u.revokeConnection(c.id); connections++ } catch { failed++ }
  }
  return { flows, connections, failed }
}

const byPath = <T,>(rel: string) => import(pathToFileURL(path.join(import.meta.dirname, "../features", rel)).href) as Promise<T>

type Agents = { allAgents: () => readonly { id: string }[]; deleteAgent: (id: string) => Promise<boolean> }
type Memory = {
  mem: <T = unknown>(method: "GET" | "DELETE", p: string, b?: unknown) => Promise<T>
  workspaceSpace: () => Promise<string>
  owners: () => Promise<{ owner: string }[]>
  ownerSpace: (owner: string) => string
  removeOwner: (owner: string) => Promise<void>
  /** Each person's own space: backed up and emptied with the rest. Optional: an older Memory has none. */
  personSpaces?: () => Promise<string[]>
  /** The shared fact listing (Memory's harness): read again after the workspace's memory is emptied. */
  freshFacts?: (ws?: string) => void
}
type Vs = Pick<UserScope, "listFlows" | "setFlowStatus" | "listConnections" | "revokeConnection">
/** What emptying a workspace reaches beyond its own database: Agents, Memory and viaSocket. Tests pass stand-ins. */
export type Reach = { agents: () => Promise<Agents>; memory: () => Promise<Memory>; vs: () => Vs }
const realReach: Reach = {
  agents: () => byPath<Agents>("agents/server.ts"),
  memory: async () => ({ ...(await byPath<Omit<Memory, "removeOwner">>("memory/server/store.ts")), removeOwner: (await byPath<Pick<Memory, "removeOwner" | "freshFacts">>("memory/server/harness.ts")).removeOwner, freshFacts: (await byPath<Pick<Memory, "freshFacts">>("memory/server/harness.ts")).freshFacts }),
  vs: () => workspace(),
}
type MemNote = { path: string; status?: string }
/** Every note in a space, forgotten ones too (the raw index: no title fixing, unlike Memory's list). */
const notesIn = async (m: Memory, space: string) =>
  (await m.mem<{ notes: MemNote[] }>("GET", `/index?${new URLSearchParams({ space, limit: "500", all: "true" })}`)).notes

/**
 * The part of emptying a workspace that reaches outside its database, shared by the first workspace's wipe and the
 * operator's clear. Every agent and app goes through Agents' deleteAgent (a run stops, an automation deletes its flows,
 * its memory space and rows go). Then the workspace's own memory: archived (the wipe) or deleted for good with every
 * owner space left over (the clear, after its backup). Then viaSocket's flows: all of them (the wipe), or every one not
 * bound to a connection that stays (the clear). Connections are revoked only by the wipe. Runs inside the workspace.
 */
async function emptyOutside(reach: Reach, o: { memory: "archive" | "delete"; keepConnections: boolean }) {
  const done = { agents: 0, notes: 0, spaces: 0, flows: 0, connections: 0, failed: 0 }
  try {
    const agents = await reach.agents()
    for (const a of [...agents.allAgents()]) { try { if (await agents.deleteAgent(a.id)) done.agents++ } catch { done.failed++ } }
  } catch (err) { console.error("[empty] agents", (err as Error).message); done.failed++ }
  try {
    const m = await reach.memory(), space = await m.workspaceSpace()
    if (o.memory === "archive") {
      for (const n of (await notesIn(m, space)).filter(n => n.status !== "archived")) { try { await m.mem("DELETE", "/notes", { space, path: n.path, archive: true }); done.notes++ } catch { done.failed++ } }
    } else {
      // deleted notes leave the index, so read it again until it is empty (500 a page); a note that will not go stops it
      for (let round = 0; round < 20; round++) {
        const notes = await notesIn(m, space)
        let gone = 0
        for (const n of notes) { try { await m.mem("DELETE", "/notes", { space, path: n.path }); gone++ } catch { done.failed++ } }
        done.notes += gone
        if (!notes.length || !gone) break
      }
      for (const { owner } of await m.owners()) { try { await m.removeOwner(owner); done.spaces++ } catch { done.failed++ } }
      for (const sp of (await m.personSpaces?.()) ?? []) { try { await m.mem("DELETE", "/spaces", { space: sp }); done.spaces++ } catch { done.failed++ } } // D324: personal memory goes too
    }
  } catch (err) { console.error("[empty] memory", (err as Error).message); done.failed++ }
  try { (await reach.memory()).freshFacts?.() } catch { /* nothing cached */ } // no agent reads the old facts from the shared listing
  const u = reach.vs()
  let keep: Set<string> | null = new Set()
  if (o.keepConnections) {
    // A connection's own flow (Connections' script_id, or the enabled-app flow titled with its service_id) stays with it.
    // If viaSocket's list of connections cannot be read, no flow is deleted: a kept connection must never lose its flow.
    for (const r of db.prepare("SELECT script_id FROM connections_link").all() as { script_id: string }[]) keep.add(r.script_id)
    try { const ids = new Set(((await u.listConnections()) as { id?: string }[]).map(c => c.id).filter(Boolean)); for (const f of await u.listFlows()) if (f.title === f.serviceId && ids.has(f.authId)) keep.add(f.id) }
    catch (err) { console.error("[empty] connections", (err as Error).message); keep = null; done.failed++ }
  }
  if (keep) for (const f of await u.listFlows().catch(() => [])) {
    if (f.status === "deleted" || keep.has(f.id)) continue
    try { await u.setFlowStatus(f.id, 0); done.flows++ } catch { done.failed++ }
  }
  if (!o.keepConnections) for (const c of (await u.listConnections().catch(() => [])) as { id?: string }[]) { if (!c.id) continue; try { await u.revokeConnection(c.id); done.connections++ } catch { done.failed++ } }
  return done
}

/**
 * Deleting the first workspace ("delete permanently"): it can't be held 30 days because it stays as the place
 * the live check runs, so it is emptied now, for good. Every agent and app goes through Agents' deleteAgent (their memory
 * with them); the workspace's own memory is archived; every viaSocket flow is deleted and every connection revoked; the
 * database file and files are dropped (migrations make empty tables again); then nobody is in it and it is never claimed.
 */
export async function wipeFirst(reach: Reach = realReach) {
  if (ws().id !== LEGACY) throw new Error("only the first workspace")
  const { agents, notes, flows, connections, failed } = await emptyOutside(reach, { memory: "archive", keepConnections: false })
  // The data: this workspace's database and files only (auth.db and other workspaces sit beside them, untouched).
  closeDb(LEGACY)
  const dir = path.join(DATA_DIR, legacy().dir)
  for (const f of ["app.db", "app.db-wal", "app.db-shm"]) fs.rmSync(path.join(dir, f), { force: true })
  fs.rmSync(path.join(dir, "files"), { recursive: true, force: true })
  dbOf(legacy()) // empty tables again, so the live check and the timer keep working
  sealLegacy()
  return { agents, notes, flows, connections, failed }
}

/**
 * The operator's clear: what goes and what stays, by table. Every table of a workspace's database is in one of the
 * two lists (a test fails on a table in neither); one added later and not listed is kept and named in the answer.
 * Kept: connections, the credit ledger, the plan and its Stripe events, credit requests; chief_hidden gains every chat.
 */
export const CLEARED = [
  "activity_event", "analytics_outbox", // analytics_claim is kept: a workspace that was activated stays so
  "agents_agent", "agents_change_chat", "agents_draft", "agents_file", "agents_followup", "agents_handled", "agents_handoff", "agents_inbox", "agents_task", "agents_message", "agents_run", "agents_recipe", "agents_seen_fact", "agents_state", "agents_outcome", "agents_step", "agents_tool", "agents_tool_state", "agents_tool_use", "agents_trial", "agents_version", "agents_wake_day", "agents_watch", "agents_webhook", "agents_webhook_key",
  "apps_build", "apps_build_trace", "apps_change", "apps_draft", "apps_gap", "apps_import", "apps_member", "apps_message", "apps_pending", "apps_record", "apps_seen", "apps_suggestion",
  "connections_pin", // which account each automation used: the automations go, so do their picks
  "automations_build", "automations_change", "automations_draft_flow", "automations_example", "automations_fact", "automations_flow", "automations_held", "automations_lesson", "automations_pending", "automations_rollup", "automations_runlog", "automations_sample", "automations_seen", "automations_system", "automations_system_part", "automations_waiting",
  "browser_ask", "browser_page", "browser_site",
  "care_change", "care_issue", "care_message", "care_step", "care_suggestion",
  "chief_said", "chief_stopped", "chief_thread", "chief_thread_meta", "chief_message", "chief_ledger", "chief_given", "chief_note",
  "memory_access", "needs_item", "onboarding_state", "onboarding_welcome", "runs_stopped",
  "settings_autonomy", // back to the defaults
  "tasks_task",
] as const
export const KEPT = ["_migrations", "sqlite_sequence", "kv", "analytics_claim", "chief_hidden", "connections_link", "settings_billing", "settings_ledger", "settings_request", "settings_stripe_event", "settings_lago_event", "app_code", "push_device"] as const // push_device: the person's phones, like members
/** kv keys that go: Apps' crew state, Care's place, Memory's timers, Care's rules (back to the defaults). The rest stays:
 *  spending caps (`settings:limits…`), the workspace's name and time zone, the credit warnings. */
const KV_CLEARED = ["apps:%", "care:%", "memory:%", "settings:care"]

/** Where a clear's backup goes: one zip per clear, kept 7 days. */
export const CLEARED_DIR = () => path.join(DATA_DIR, "cleared")
export const KEEP_BACKUP_DAYS = 7
export function pruneBackups(now = Date.now()) {
  const dir = CLEARED_DIR()
  if (!fs.existsSync(dir)) return 0
  let n = 0
  for (const f of fs.readdirSync(dir)) {
    const full = path.join(dir, f)
    if (now - fs.statSync(full).mtimeMs > KEEP_BACKUP_DAYS * 86_400_000) { fs.rmSync(full, { force: true }); n++ }
  }
  return n
}

/** A refusal from clearWorkspace, before anything was deleted. */
export class ClearRefused extends Error { constructor(readonly status: 409 | 502, message: string) { super(message) } }
const clearing = new Set<string>()

/**
 * Empties one workspace in place (D235: "Clear everything on newspace and we start from scratch here"): its id,
 * name, members, sign-in, connections, credits, plan, ledger and caps stay; everything else goes for good. First a backup
 * to DATA_DIR/cleared (the readable export, a consistent copy of its database with every key, and its memory), so a
 * mistake can be undone by hand for 7 days; if the backup cannot be made, nothing is deleted.
 */
export async function clearWorkspace(w: Workspace, reach: Reach = realReach) {
  if (clearing.has(w.id)) throw new ClearRefused(409, "This workspace is being cleared already.")
  clearing.add(w.id)
  try { return await inWorkspace(w, undefined, () => clearHere(w, reach)) } finally { clearing.delete(w.id) }
}

async function clearHere(w: Workspace, reach: Reach) {
  const h = dbOf(w), stamp = new Date().toISOString().replace(/[:.]/g, "-")
  // 1. The backup. Memory lives in viaSocket, not in the database, so it is read in full first.
  let memory: unknown
  try {
    const m = await reach.memory(), space = await m.workspaceSpace()
    const dump = async (sp: string) => Promise.all((await notesIn(m, sp)).map(n =>
      m.mem("GET", `/open?${new URLSearchParams({ space: sp, path: n.path })}`).catch(() => ({ note: n, unread: true }))))
    const owners: Record<string, unknown> = {}
    for (const { owner } of await m.owners()) owners[owner] = await dump(m.ownerSpace(owner))
    const persons: Record<string, unknown> = {} // D324: each person's own space is in the backup too
    for (const sp of (await m.personSpaces?.()) ?? []) persons[sp] = await dump(sp)
    memory = { workspace: await dump(space), owners, persons }
  } catch (err) { throw new ClearRefused(502, `Memory could not be read for the backup, so nothing was deleted: ${(err as Error).message}`) }
  const tmp = path.join(CLEARED_DIR(), `.${w.id}-${stamp}.db`)
  fs.mkdirSync(CLEARED_DIR(), { recursive: true })
  let file: string
  try {
    h.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`)
    const entries = [...exportOf(w), { name: "app.db", data: fs.readFileSync(tmp) }, { name: "memory.json", data: Buffer.from(JSON.stringify(memory, null, 1)) }]
    file = path.join(CLEARED_DIR(), `${w.id}-${stamp}.zip`)
    fs.writeFileSync(file, zip(entries), { mode: 0o600 })
  } catch (err) { throw new ClearRefused(502, `The backup could not be written, so nothing was deleted: ${(err as Error).message}`) }
  finally { fs.rmSync(tmp, { force: true }) }
  pruneBackups()

  // 2. Outside the database: agents (through Agents), memory, leftover flows. Connections stay.
  const outside = await emptyOutside(reach, { memory: "delete", keepConnections: true })

  // 3. The database, in one transaction.
  const tables = (h.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map(r => r.name)
  const rows: Record<string, number> = {}
  const unknown = tables.filter(t => !(CLEARED as readonly string[]).includes(t) && !(KEPT as readonly string[]).includes(t))
  let kv = 0, opened = 0
  h.exec("BEGIN")
  try {
    // a chat's thread stays in viaSocket (it cannot delete one), so every chat is hidden for good as well as forgotten
    if (tables.includes("chief_thread") && tables.includes("chief_hidden")) h.exec("INSERT OR IGNORE INTO chief_hidden (thread_id, at) SELECT thread_id, datetime('now') FROM chief_thread")
    for (const t of CLEARED) if (tables.includes(t)) { const n = Number(h.prepare(`DELETE FROM "${t}"`).run().changes); if (n) rows[t] = n }
    for (const k of KV_CLEARED) kv += Number(h.prepare("DELETE FROM kv WHERE k LIKE ?").run(k).changes)
    // a connection kept only for agents that are gone now would serve nobody: it is for the whole workspace again
    if (tables.includes("connections_link")) opened = Number(h.prepare("UPDATE connections_link SET access = NULL WHERE access IS NOT NULL").run().changes)
    h.exec("COMMIT")
  } catch (err) { h.exec("ROLLBACK"); throw err }
  // 4. Uploaded files.
  const files = path.join(DATA_DIR, w.dir, "files")
  const nFiles = fs.existsSync(files) ? fs.readdirSync(files).filter(f => !f.endsWith(".json")).length : 0
  fs.rmSync(files, { recursive: true, force: true })

  const kept = { connections: Number((h.prepare("SELECT COUNT(*) AS n FROM connections_link").get() as { n: number } | undefined)?.n ?? 0) }
  return { backup: path.relative(DATA_DIR, file), ...outside, rows, kv, files: nFiles, connectionsOpened: opened, kept, unknown }
}

/** Who may clear a workspace: only a person whose email is in OPERATOR_EMAILS (never the first workspace's Owner by
 *  role alone, never the test login). */
export function clearOperator() {
  const p = person()
  if (!p || p.id === "smoke" || p.id === "local") return false
  return (process.env.OPERATOR_EMAILS ?? "").toLowerCase().split(",").map(e => e.trim()).filter(Boolean).includes(p.email.toLowerCase())
}

/** Needs you items waiting on someone who left go to the workspace's Owners and Admins (Needs you's helper, by path). */
async function handOver(personId: string) {
  try {
    const m = await import(pathToFileURL(path.join(import.meta.dirname, "../features/needs/server.ts")).href) as { handOver?: (id: string) => number }
    m.handOver?.(personId)
  } catch (err) { console.error("[account] handOver", (err as Error).message) }
}

export const account = new Hono()
  /** Moves the session to another of the person's workspaces (36Blocks moves to its company). */
  .post("/switch", async c => {
    const s = sessionOf(c), p = person()
    const { workspace: id } = await c.req.json<{ workspace?: string }>().catch(() => ({} as { workspace?: string }))
    const w = id ? getWorkspace(id) : null
    if (!s || !p || !w || !authDb.prepare("SELECT 1 FROM member WHERE workspace = ? AND person = ?").get(w.id, p.id)) return c.json({ error: "Not one of your workspaces." }, 404)
    let token = s.base ?? s.token // the sign-in token switches; a company's own may be refused
    if (token && w.companyId) {
      try { const r = await viasocket().login.switchCompany(token, w.companyId); token = r.jwt ?? token }
      catch { return c.json({ error: "Sign in again to switch.", signIn: true }, 409) }
    }
    authDb.prepare("UPDATE session SET workspace = ?, token = ? WHERE id = ?").run(w.id, token, s.id)
    return c.json({ ok: true })
  })

  /** The Owner downloads the workspace's data: JSON per table (keys left out) and its files. */
  .get("/export", c => {
    if (person()?.role !== "Owner" || person()?.id === "smoke") return c.json({ error: "Only the workspace's Owner can export it." }, 403)
    const w = ws()
    const body = zip(exportOf(w))
    c.header("content-type", "application/zip")
    c.header("content-disposition", `attachment; filename="${w.name.replace(/[^\w\- ]/g, "").trim().replace(/\s+/g, "-") || "workspace"}-${new Date().toISOString().slice(0, 10)}.zip"`)
    c.header("cache-control", "no-store")
    return c.body(new Uint8Array(body))
  })

  /** The Owner deletes the workspace: typing its name. Everything stops now; the data is removed after 30 days. */
  .post("/delete", async c => {
    const p = person(), w = ws(), s = sessionOf(c)
    if (p?.role !== "Owner" || p.id === "smoke") return c.json({ error: "Only the workspace's Owner can delete it." }, 403)
    const { name } = await c.req.json<{ name?: string }>().catch(() => ({} as { name?: string }))
    if ((name ?? "").trim().toLowerCase() !== w.name.trim().toLowerCase()) return c.json({ error: `Type ${w.name} to delete it.` }, 400)
    if (w.id === LEGACY) {
      // The first workspace: emptied now and for good (no hold), then left ownerless for the live check.
      const next = s ? await moveOn(s.id, p.id, s.base ?? s.token, w.id) : "/login" // their session leaves first, so it survives the seal
      const done = await wipeFirst()
      console.log(`[account] ${p.id} deleted the first workspace: ${JSON.stringify(done)}`)
      return c.json({ ok: true, next, done })
    }
    // its paid plan stops first: a deleted workspace must never be charged again (a billing feature, by path; none without it)
    try { if (fs.existsSync(path.join(import.meta.dirname, "../features/billing/server.ts"))) await (await byPath<{ endBilling?: () => Promise<{ ended: number }> }>("billing/server.ts")).endBilling?.() }
    catch (err) {
      console.error(`[account] ${w.id}: the plan could not be stopped`, (err as Error).message)
      return c.json({ error: "We couldn't stop this workspace's plan payments just now, so it was not deleted. Try again in a minute." }, 502)
    }
    const stopped = await stopApps()
    const next = s ? await moveOn(s.id, p.id, s.base ?? s.token, w.id) : "/login" // this session first, then everyone else's here goes
    closeWorkspace(w.id)
    console.log(`[account] ${p.id} deleted ${w.id}: ${stopped.flows} flows paused, ${stopped.connections} connections revoked, ${stopped.failed} failed`)
    return c.json({ ok: true, next, stopped })
  })

  /** An Admin or Member leaves: out of the 36Blocks company and this workspace now; what waited on them goes to the Owners. */
  .post("/leave", async c => {
    const p = person(), w = ws(), s = sessionOf(c)
    if (!p || !s || p.id === "smoke") return c.json({ error: "Not signed in." }, 401)
    if (p.role === "Owner") return c.json({ error: "The Owner can't leave. Delete the workspace instead." }, 400)
    let token = s.base ?? s.token
    if (w.companyId) {
      if (!token) return c.json({ error: "Sign in again to leave.", signIn: true }, 409)
      // 36Blocks lets you leave only a company you are not in right now: move to another of yours first.
      try {
        const u = await viasocket().login.details(token)
        const other = u.companies.find(x => String(x.id) !== w.companyId)
        if (!other) return c.json({ error: "This is your only business, so you can't leave it yourself. Ask an Owner or Admin to remove you." }, 400)
        token = (await viasocket().login.switchCompany(token, other.id)).jwt ?? token
        const r = await fetch(`${API}/c/inviteAction/leave`, { method: "POST", headers: { proxy_auth_token: token, "content-type": "application/json" }, body: JSON.stringify({ company_id: Number(w.companyId) }) })
        const j = await r.json().catch(() => ({})) as { hasError?: boolean; errors?: unknown; data?: { message?: string } }
        if (!r.ok || j.hasError) return c.json({ error: "You could not leave this business just now. Ask an Owner or Admin to remove you." }, 400)
      } catch (err) { console.error("[account] leave", (err as Error).message); return c.json({ error: "That did not work. Try again in a moment." }, 500) }
    }
    await handOver(p.id)
    void forgetPersonMemory(p.id) // D324: what Captain kept about them alone leaves with them
    authDb.prepare("DELETE FROM member WHERE workspace = ? AND person = ?").run(w.id, p.id)
    authDb.prepare("DELETE FROM session WHERE workspace = ? AND person = ? AND id <> ?").run(w.id, p.id, s.id)
    const next = await moveOn(s.id, p.id, token, w.id)
    return c.json({ ok: true, next })
  })

/** A person's own memory deleted when they leave or are removed: Memory by path, in this workspace; failures logged. */
export async function forgetPersonMemory(personId: string) {
  try { await (await byPath<{ removePerson?: (id: string) => Promise<unknown> }>("memory/server/store.ts")).removePerson?.(personId) }
  catch (err) { console.error("[account] personal memory", (err as Error).message) }
}

/** On the timer: workspaces closed over 30 days ago lose their flows in viaSocket, then their files and database. */
export async function purgeOld(now = Date.now()) {
  pruneBackups(now) // a clear's backup, after its 7 days
  const doomed: { id: string; vsUser: string }[] = []
  purgeClosed(now, (id, vsUser) => { doomed.push({ id, vsUser }); closeDb(id) })
  for (const d of doomed) {
    const u = viasocket().user(d.vsUser)
    for (const f of await u.listFlows().catch(() => [])) await u.setFlowStatus(f.id, 0).catch(() => {})
    console.log(`[account] removed closed workspace ${d.id}`)
  }
}
