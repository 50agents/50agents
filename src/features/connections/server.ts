// Connections: the workspace's connections, several per app allowed. Connect, name, update access, reconnect in place, remove. auth_id and script_id stay here.
import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { Hono } from "hono"
import { db } from "@/server/db"
import { tool } from "@/server/tools"
import { viasocket, workspace } from "@/server/viasocket"
import { READY } from "@/server/env"
import { allow, authDb, person, ws } from "@/server/workspace"
import type { Feature } from "@/server/feature"
import { track } from "@/features/analytics/server/track"
import { ViaSocket, type CatalogService, type Flow } from "viasocket-apps"

/** The catalog answers `slug` on the service (seen 11 Nov 2026), though the package type leaves it out. */
const service = async (serviceId: string) => (await viasocket().catalog.versions(serviceId))?.service as (CatalogService & { slug: string }) | undefined

type Row = { id: number; auth_id: string; slug: string; service_id: string; app: string; icon_url: string; script_id: string; status: "ok" | "expired"; label: string | null; account: string; auth_type: string; updated_at: string; connected_at: string; access: string | null; connected_by: string | null }
export type Connected = { slug: string; name: string; label: string; status: "works" | "needs reconnecting"; access: "whole workspace" | "only some agents" }

const rows = () => db.prepare("SELECT * FROM connections_link ORDER BY app, id").all() as Row[]
const byId = (id: number) => db.prepare("SELECT * FROM connections_link WHERE id = ?").get(id) as Row | undefined
const byAuth = (authId: string) => db.prepare("SELECT * FROM connections_link WHERE auth_id = ?").get(authId) as Row | undefined
/** The app's default connection: the oldest that works, else the oldest. */
const forSlug = (slug: string) => db.prepare("SELECT * FROM connections_link WHERE slug = ? ORDER BY status = 'ok' DESC, id LIMIT 1").get(slug) as Row | undefined
/** Apps without sign-in all have the auth_id "NoAuth" in viaSocket; our rows key them per app, so each gets its own. */
const noAuthKey = (serviceId: string) => `NoAuth:${serviceId}`
const isNoAuth = (authId: string) => authId.startsWith("NoAuth")
const title = (r: Row) => r.label || (r.account ? `${r.app} · ${r.account}` : r.app)

/** Shape read from a real Gmail connection (11 Nov 2026): `id` is the auth_id; `connection_label` is JSON like {"Email": "..."}. */
type Remote = { id: string; service_id: string; type?: string; isExpired?: boolean; updated_at?: string; connection_label?: string }
const remoteList = async () => (await workspace().listConnections()) as Remote[]
const account = (c: Remote) => { try { return Object.values(JSON.parse(c.connection_label || "{}")).join(" · ") } catch { return c.connection_label || "" } }

/** The enabled-app flow bound to this connection, resumed if paused. */
async function flowFor(authId: string, serviceId: string, flows: Flow[]) {
  // shortcut: an enabled app's flow is titled with its service_id (seen 11 Nov 2026); subscriptions, once a slice makes them, must not match. Upgrade when viaSocket marks the flow's kind.
  const f = flows.find(f => f.authId === authId && f.serviceId === serviceId && f.title === serviceId && f.status !== "deleted")
  if (f?.status === "paused") await workspace().setFlowStatus(f.id, 1)
  return f?.id
}

/** Told when the account behind an automation's pin changes (moved to a reconnected row, no longer allowed, allowed
 *  again), so its flows, which keep the account they were built with, are made again or stopped (audit, 23 Nov: a
 *  reconnect said "Connected again" while every run went on failing on the revoked account). Automations registers. */
type AccountChange = (owners: string[], slug: string) => unknown
const listeners: AccountChange[] = []
export const onAccountChange = (fn: AccountChange) => { listeners.push(fn) }
const changed = (owners: string[], slug: string) => {
  const agents = [...new Set(owners)].filter(o => AGENT_ID.test(o))
  if (agents.length) for (const f of listeners) void Promise.resolve().then(() => f(agents, slug)).catch(err => console.error("[connections] telling about an account change", (err as Error).message))
}

function insert(s: CatalogService & { slug: string }, serviceId: string, c: Remote, scriptId: string, by: string | null = null) {
  // ON CONFLICT: a second writer for the same auth_id keeps the first row (P28); `serial` should already prevent it.
  db.prepare(`INSERT OR IGNORE INTO connections_link (auth_id, slug, service_id, app, icon_url, script_id, status, account, auth_type, updated_at, connected_at, connected_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(c.id, s.slug, serviceId, s.name, s.icon_url ?? "", scriptId, c.isExpired ? "expired" : "ok", account(c), c.type || s.auth_type || "", c.updated_at || "", new Date().toISOString(), by)
  // the same account connected again after a Remove: the automations that ran on it are back on it (review, 23 Nov)
  const row = byAuth(c.id), acct = account(c)
  if (row && acct && row.status === "ok") {
    // pins on that account whose row is gone (removed: the pin kept its address) or expired (a sign-in again that made a
    // new row instead of renewing it; audit, 23 Nov)
    const was = db.prepare(`SELECT p.owner, p.link FROM connections_pin p LEFT JOIN connections_link l ON l.id = p.link
      WHERE p.slug = ? AND p.link <> ? AND ((l.id IS NULL AND p.account = ?) OR (l.status = 'expired' AND l.account = ?))`).all(s.slug, row.id, acct, acct) as { owner: string; link: number }[]
    if (was.length) {
      for (const w of was) db.prepare("UPDATE connections_pin SET link = ?, account = NULL WHERE owner = ? AND slug = ?").run(row.id, w.owner, s.slug)
      void closePinned(p => was.some(w => w.owner === p.owner && w.link === p.link), "Connected again")
      changed(was.map(w => w.owner), s.slug) // their flows are made again on it
    }
  }
}

/**
 * viaSocket is the source of truth; the table is a cache. Adopts every connection with no row (a fresh database shows
 * the workspace's connections without reconnecting), enabling it when no flow is bound to it, then refreshes each row.
 */
async function sync() {
  const list = await remoteList()
  let flows: Flow[] | undefined
  for (const c of list) {
    if (byAuth(c.id)) continue
    try {
      const s = await service(c.service_id)
      if (!s) continue
      flows ??= await workspace().listFlows()
      insert(s, c.service_id, c, (await flowFor(c.id, c.service_id, flows)) ?? (await workspace().enable(s.slug, c.id)).scriptId)
    } catch (err) { console.error(`[connections] could not adopt a ${c.service_id} connection`, (err as Error).message) }
  }
  for (const r of rows()) {
    const c = list.find(x => x.id === r.auth_id)
    const status = isNoAuth(r.auth_id) || (c && !c.isExpired) ? "ok" : "expired"
    if (r.status === "ok" && status === "expired") void warnPinned(r.id, r.app, r.account, "stopped working")
    if (r.status === "expired" && status === "ok") void closePinned(p => p.link === r.id, "It works again")
    db.prepare("UPDATE connections_link SET status = ?, account = ?, auth_type = ?, updated_at = ? WHERE id = ?").run(status, c ? account(c) : r.account, c?.type || r.auth_type, c?.updated_at || r.updated_at, r.id)
  }
}
/**
 * Everything that adds connection rows (the sync, `/connected`) runs one at a time per workspace (P28). Without it the
 * sync (the timer, or the screen refetching `/api/connections` when the sign-in window closes) adopted a new connection
 * while `/connected` was awaiting viaSocket for the same one: both enabled it, the second insert hit the unique auth_id
 * and `/connected` answered 500, so the chat never heard the app was connected.
 */
const queues = new Map<string, Promise<unknown>>()
export function serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const run = (queues.get(key) ?? Promise.resolve()).then(fn, fn)
  const tail = run.catch(() => {})
  queues.set(key, tail)
  tail.then(() => { if (queues.get(key) === tail) queues.delete(key) })
  return run
}
/** One sync at a time per workspace, so two screens opening at once never enable a connection twice. */
const syncing = new Map<string, Promise<void>>()
const refreshStatus = () => { const id = ws().id; let p = syncing.get(id); if (!p) syncing.set(id, (p = serial(id, sync).finally(() => syncing.delete(id)))); return p }

/** Who connected it: keeps the first person only. A row the sync adopted a moment before `/connected` has
 *  none, so the person who just signed in is it (P28); one already set is never changed. */
export function claimConnection(id: number, by: string | null | undefined) {
  if (by) db.prepare("UPDATE connections_link SET connected_by = coalesce(connected_by, ?) WHERE id = ?").run(by, id)
}

const AGENT_ID = /^agent-[a-z0-9]{6,32}$/
/** Who may use a connection: only SQL NULL is the whole workspace (Chief and every agent); anything else is
 *  the ids of the agents picked. An empty list is limited to no agent (apps-1k: the last agent taken off), and a value that
 *  cannot be read is limited to no agent too: a mistake here never opens a connection to everyone. */
const accessOf = (r: Row): string[] | null => {
  if (r.access == null) return null
  try { const a = JSON.parse(r.access); return Array.isArray(a) ? a.filter((x): x is string => typeof x === "string") : [] } catch { return [] }
}
/** Chief (no agent) uses only whole-workspace connections; an agent also uses those picked for it. */
const mayUse = (r: Row, agent?: string) => { const a = accessOf(r); return a === null || (!!agent && a.includes(agent)) }
/** The account an automation (or a draft being built) was set to use for an app (connections test, 23 Nov: with two
 *  Gmail accounts the oldest was always used, though the chat showed the new one). */
const pinned = (owner: string, slug: string) => (db.prepare("SELECT link FROM connections_pin WHERE owner = ? AND slug = ?").get(owner, slug) as { link: number } | undefined)?.link
/** A draft is not an agent yet: while it is planned it may read through any working connection (as planning always could). */
const isDraft = (owner?: string) => !!owner?.startsWith("draft-")
/** A plan being drafted reads only accounts for the whole workspace, as Captain does, never one kept for some agents
 *  (audit and review, 23 Nov: a draft read an inbox limited to another agent). With none, its card says so. */
const draftRows = (all: Row[]) => all.filter(r => accessOf(r) === null) // none: the card asks (review, 23 Nov: never read one kept for another agent)
/** The connection a caller uses for an app: working and allowed. The one pinned to this agent or draft first, then one
 *  picked for this agent, then the oldest. */
function pick(slug: string, agent?: string): Row | undefined {
  const all = db.prepare("SELECT * FROM connections_link WHERE slug = ? AND status = 'ok' ORDER BY id").all(slug) as Row[]
  const pin = agent ? pinned(agent, slug) : undefined
  const mine = pin !== undefined ? (isDraft(agent) ? draftRows(all) : all.filter(r => mayUse(r, agent))).find(r => r.id === pin) : undefined
  if (mine) return mine
  // an automation whose account is gone, expired or no longer allowed never runs on another one (review, 23 Nov: a send
  // would go from an account nobody chose): nothing, and the person is told (`warnPinned`). A draft may still read.
  if (pin !== undefined && !isDraft(agent)) return undefined
  // a plan being drafted reads with the newest account, so one connected just now in this chat is the one used
  if (isDraft(agent)) return draftRows(all).at(-1)
  const ok = all.filter(r => mayUse(r, agent))
  return (agent ? ok.find(r => accessOf(r) !== null) : undefined) ?? ok[0]
}

/** An app's working accounts this caller may use, newest first, with which one it uses now: for "Which Gmail account?"
 *  on a set-up card and an automation's Connections section. Never an auth_id or script_id. Two with the same name are
 *  told apart by when they were connected (audit, 23 Nov: two unnamed Gmails both read "Gmail"). */
export function accountsFor(slug: string, agent?: string): { id: number; name: string; account: string; connectedAt: string; used: boolean }[] {
  const used = pick(slug, agent)?.id
  const all = db.prepare("SELECT * FROM connections_link WHERE slug = ? AND status = 'ok' ORDER BY id DESC").all(slug) as Row[]
  const rows = isDraft(agent) ? draftRows(all) : all.filter(r => mayUse(r, agent))
  const base = (r: Row) => r.label || r.account || title(r) // the account, never the app's name again
  const twice = new Set(rows.map(base).filter((n, i, a) => a.indexOf(n) !== i))
  const day = (iso: string, time: boolean) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("en-GB", { day: "numeric", month: "short", ...(time ? { hour: "2-digit", minute: "2-digit" } : {}) }) }
  // the day, then the time, then the row's number: whatever first tells them apart
  const tell = (r: Row) => {
    const same = rows.filter(x => base(x) === base(r))
    for (const t of [false, true]) { const mine = day(r.connected_at, t); if (mine && same.filter(x => day(x.connected_at, t) === mine).length === 1) return `connected ${mine}` }
    return `#${r.id}`
  }
  return rows.map(r => ({ id: r.id, name: twice.has(base(r)) ? `${base(r)} (${tell(r)})` : base(r), account: r.account, connectedAt: r.connected_at, used: r.id === used }))
}
/** The addresses of the one account a send goes from (the row `scriptFor` would use), lowercased: what counts as "you"
 *  for that send (review, 23 Nov, P87: another account in the workspace may be a colleague's). */
export function accountAddresses(slug: string, agent?: string, link?: number | null): string[] {
  const r = link != null ? (db.prepare("SELECT * FROM connections_link WHERE id = ? AND slug = ? AND status = 'ok'").get(link, slug) as Row | undefined) : pick(slug, agent)
  return r ? [...new Set(r.account.split(" · ").map(a => a.trim().toLowerCase()).filter(Boolean))] : []
}
/** The account pinned to an owner (an automation or a draft) for an app, if any. */
export const pinnedOf = (owner: string, slug: string) => pinned(owner, slug)
/** Whether an automation keeps its own account for an app (then nothing else may stand in for it). */
export const isPinned = (owner: string, slug: string) => !isDraft(owner) && pinned(owner, slug) !== undefined
/** The connection a caller would use now, by our id (never an auth_id): frozen on a task or an ask when it is made, so
 *  the yes is for that account (review, 23 Nov: a switch between the card and the tap sent from another account). */
export const linkFor = (slug: string, agent?: string) => pick(slug, agent)?.id ?? null
/** An account's name by our id, for a card's "From". */
export const accountName = (link: number) => { const r = byId(link); return r ? (r.label || r.account || title(r)) : null }
/** Takes one app's pin away (a Switch account that could not be made, when there was none before). */
export function unpin(owner: string, slug: string) { db.prepare("DELETE FROM connections_pin WHERE owner = ? AND slug = ?").run(owner, slug) }
/** An automation deleted: its picks go too. */
export function dropPins(owner: string) { db.prepare("DELETE FROM connections_pin WHERE owner = ?").run(owner) }
/** Each automation pinned to a connection that is gone or stopped working gets one Needs you card: reconnect, or open it
 *  and pick another account (review, 23 Nov). Nothing runs on another account meanwhile. Loaded lazily (Needs you reads
 *  Captain, which reads this). */
async function warnPinned(link: number, app: string, account: string, why: string, only?: string[]) {
  const owners = (db.prepare("SELECT owner, slug FROM connections_pin WHERE link = ?").all(link) as { owner: string; slug: string }[]).filter(o => AGENT_ID.test(o.owner) && (!only || only.includes(o.owner)))
  if (!owners.length) return
  try {
    const N = await import("@/features/needs/server")
    const open = N.openNeedsOf("connections").filter(n => n.kind === "pinned")
    for (const o of owners) {
      if (open.some(n => (n.payload as { owner?: string; link?: number } | null)?.owner === o.owner && (n.payload as { link?: number }).link === link)) continue
      N.openNeed({ feature: "connections", kind: "pinned", label: "Account not working", title: `${app}${account ? ` (${account})` : ""} ${why}`.slice(0, 200),
        purpose: "An automation runs on this account", detail: `It does nothing in ${app} until you reconnect this account on Connections, or open it and switch to another account.`,
        choices: [{ id: "ok", label: "Got it" }], link: { label: "Open it", path: `/agents/${o.owner}` }, payload: { owner: o.owner, link } })
    }
  } catch (err) { console.error("[connections] telling about a pinned account", (err as Error).message) }
}
/** Fixed (the account works again, or the automation was switched to another): its card goes. */
async function closePinned(match: (p: { owner?: string; link?: number }) => boolean, note: string) {
  try {
    const N = await import("@/features/needs/server")
    for (const n of N.openNeedsOf("connections").filter(n => n.kind === "pinned" && match((n.payload ?? {}) as { owner?: string; link?: number }))) N.closeNeed(n.id, note)
  } catch { /* the card stays; it says what to do */ }
}
/** Sets which account an automation or a draft uses for an app. False when that connection is not one it may use. */
export function pinAccount(owner: string, slug: string, link: number): boolean {
  if (!AGENT_ID.test(owner) && !/^draft-[\w-]{4,64}$/.test(owner)) return false
  if (!accountsFor(slug, owner).some(a => a.id === link)) return false
  db.prepare("INSERT INTO connections_pin (owner, slug, link) VALUES (?, ?, ?) ON CONFLICT(owner, slug) DO UPDATE SET link = excluded.link").run(owner, slug, link)
  if (AGENT_ID.test(owner)) void closePinned(p => p.owner === owner && p.link !== link, "Switched to another account")
  return true
}
/** Build it: the automation keeps, for each app, the account its draft read with (picked on its card, else the newest),
 *  so what was tested is what runs. An account limited to other agents is not given to it (Agents' build asks for access). */
export function keepDraftAccounts(draft: string, agent: string, slugs: string[]): { app: string; account: string }[] {
  if (!isDraft(draft) || !AGENT_ID.test(agent)) return []
  const refused: { app: string; account: string }[] = []
  for (const slug of new Set(slugs)) {
    const r = pick(slug, draft)
    if (!r) continue
    // kept even when not allowed, so Give access grants exactly the account it was tested on (audit, 23 Nov)
    db.prepare("INSERT INTO connections_pin (owner, slug, link) VALUES (?, ?, ?) ON CONFLICT(owner, slug) DO UPDATE SET link = excluded.link").run(agent, slug, r.id)
    if (!mayUse(r, agent)) refused.push({ app: r.app, account: r.label || r.account || r.app }) // said to the person: never a quiet other account (review, 23 Nov)
  }
  return refused
}

/** Every connection with its status and who may use it. Chief, Care and the agents read this. */
export async function connected(): Promise<Connected[]> {
  try { await refreshStatus() } catch (err) { console.error("[connections] status check failed; showing the last known", (err as Error).message) }
  return rows().map(r => ({ slug: r.slug, name: r.app, label: title(r), status: r.status === "ok" ? "works" : "needs reconnecting", access: accessOf(r) !== null ? "only some agents" : "whole workspace" }))
}

/** The script_id that runs this app's actions for the caller: Chief with no agent, or the agent by id. Null when no working connection it may use. Server only. */
export function scriptFor(slug: string, agent?: string, link?: number | null): string | null {
  // a task given a named account (Tasks' `account`) runs on exactly that one, while it works and may be used
  if (link != null) { const r = db.prepare("SELECT * FROM connections_link WHERE id = ? AND slug = ? AND status = 'ok'").get(link, slug) as Row | undefined; return r && mayUse(r, agent) ? r.script_id : null }
  return pick(slug, agent)?.script_id ?? null
}
/** The account named in words ("work", "sam@acme.com") among an app's accounts this caller may use: the only one
 *  whose name or account contains the words, else null. Pure on the table. */
export function accountNamed(slug: string, words: string, agent?: string): { id: number; name: string } | null {
  const w = words.trim().toLowerCase()
  if (!w) return null
  const list = accountsFor(slug, agent)
  const exact = list.filter(a => a.name.toLowerCase() === w) // two of one name are told apart by their names (accountsFor)
  if (exact.length === 1) return { id: exact[0].id, name: exact[0].name }
  const hits = list.filter(a => a.name.toLowerCase().includes(w) || a.account.toLowerCase().includes(w))
  return hits.length === 1 ? { id: hits[0].id, name: hits[0].name } : null
}

/** The auth_id of the same connection scriptFor picks, or null; "NoAuth" for an app without sign-in. Server only, never shown. */
export function authFor(slug: string, agent?: string): string | null {
  const r = pick(slug, agent)
  return r ? (isNoAuth(r.auth_id) ? "NoAuth" : r.auth_id) : null
}

/** The account addresses of the workspace's working connections (emails and handles from each connection's label, lowercased), so Tasks can tell a send to the person's own accounts. Server only. */
export function ownAccounts(): string[] {
  const all = (db.prepare("SELECT account FROM connections_link WHERE status = 'ok'").all() as { account: string }[])
    .flatMap(r => r.account.split(" · ")).map(a => a.trim().toLowerCase()).filter(Boolean)
  return [...new Set(all)]
}

/** Whether an agent (or Chief) can use an app: "works", "limited" (working connections exist, all for other agents), or "missing". */
export function accessFor(slug: string, agent?: string): "works" | "limited" | "missing" {
  if (pick(slug, agent)) return "works"
  const pin = agent && !isDraft(agent) ? pinned(agent, slug) : undefined
  if (pin !== undefined) {
    // its own account: kept for other agents now ("limited": Give access grants exactly it), or gone ("missing")
    const r = db.prepare("SELECT * FROM connections_link WHERE id = ? AND status = 'ok'").get(pin) as Row | undefined
    return r ? "limited" : "missing"
  }
  return db.prepare("SELECT 1 FROM connections_link WHERE slug = ? AND status = 'ok'").get(slug) ? "limited" : "missing"
}

/** The connection Give access would grant for this app (apps-1j review): its pinned account for that agent, else the newest
 *  working one. Its id, account, who connected it (their person id, or null when the sync adopted it) and their name. */
export function grantTarget(slug: string, agent?: string): { link: number; account: string; by: string | null; byName: string | null } | null {
  const pin = agent ? pinned(agent, slug) : undefined
  const r = ((pin !== undefined ? db.prepare("SELECT * FROM connections_link WHERE id = ? AND slug = ? AND status = 'ok'").get(pin, slug) : undefined)
    ?? db.prepare("SELECT * FROM connections_link WHERE slug = ? AND status = 'ok' ORDER BY id DESC LIMIT 1").get(slug)) as Row | undefined
  return r ? { link: r.id, account: r.label || r.account || "", by: r.connected_by, byName: nameOfPerson(r.connected_by)?.name ?? null } : null
}
/** Who may give an agent a connection kept for other agents (apps-1j review, the manager's rule): only a signed-in person who
 *  is that connection's own person (who connected it) or an Owner or Admin. The timer, Captain and viaSocket's calls (no
 *  person) never grant. Checked inside `grantAccess`, so Build it, POST /grant, Agents' and Care's Give access all keep it. */
export function mayGrant(link: number): boolean {
  const p = person(), r = byId(link)
  if (!p || !r) return false
  return (!!r.connected_by && r.connected_by === p.id) || p.role === "Owner" || p.role === "Admin"
}
/** Why the person tapping Give access may not give it, in their words, and who may (apps-1k): null when they may, or when
 *  there is nothing limited to give. `askFor` is the connection's own person (null when the sync adopted it: then Owners
 *  and Admins). Names the same connection `grantAccess(slug, agent)` would grant (`grantTarget`). */
export function grantRefusal(slug: string, agent: string, names: { agent: string; app: string }): { say: string; askFor: string | null; byName: string | null; link: number } | null {
  if (!AGENT_ID.test(agent) || accessFor(slug, agent) !== "limited") return null
  const t = grantTarget(slug, agent)
  if (!t || mayGrant(t.link)) return null
  // apps-1k review: the card goes to the connection's person only while they are still here (a name is found); someone who has left
  // gets nothing, so the ask goes to Owners and Admins
  const here = !!t.byName && !!t.by && t.by !== "local" && t.by !== "smoke"
  const who = here ? `${t.byName}, an Owner or an Admin` : "an Owner or an Admin"
  return { say: `Only ${who} can give ${names.agent} access to ${names.app}.`, askFor: here ? t.by : null, byName: here ? t.byName : null, link: t.link }
}
/** Takes an agent off the connections it was given (apps-1j review: a crew member deleted, or its app stopped during Build it).
 *  `link` limits it to that one. Never touches a whole-workspace connection. Taking off the last agent leaves the connection
 *  limited to no agent (`[]`, apps-1k), never open to all. */
export function dropAgentAccess(agent: string, link?: number) {
  const all = (link != null ? [byId(link)].filter(Boolean) : db.prepare("SELECT * FROM connections_link WHERE access IS NOT NULL").all()) as Row[]
  for (const r of all) {
    const a = accessOf(r)
    if (!a?.includes(agent)) continue
    db.prepare("UPDATE connections_link SET access = ? WHERE id = ?").run(JSON.stringify(a.filter(x => x !== agent)), r.id)
  }
}

/** Lets one agent use an app whose working connections are all limited to others: adds it to its pinned account, else the
 *  newest; with `link`, exactly that connection (apps-1j review: the one the plan card showed). False when there is nothing
 *  to grant or the person may not grant it (`mayGrant`). */
export function grantAccess(slug: string, agent: string, link?: number): boolean {
  if (!AGENT_ID.test(agent) || accessFor(slug, agent) !== "limited") return false
  if (link != null) {
    const r = db.prepare("SELECT * FROM connections_link WHERE id = ? AND slug = ? AND status = 'ok'").get(link, slug) as Row | undefined
    if (!r || mayUse(r, agent) || !mayGrant(r.id)) return false
    db.prepare("UPDATE connections_link SET access = ? WHERE id = ?").run(JSON.stringify([...(accessOf(r) ?? []), agent]), r.id)
    void closePinned(p => p.owner === agent && p.link === r.id, "Allowed")
    changed([agent], slug)
    return true
  }
  // the account it was set to use (its pin, kept even when not allowed: keepDraftAccounts), else the newest, which a plan
  // reads with by default (audit, 23 Nov: the oldest was granted while the plan had read with the newest)
  const pin = pinned(agent, slug)
  const r = ((pin !== undefined ? db.prepare("SELECT * FROM connections_link WHERE id = ? AND slug = ? AND status = 'ok'").get(pin, slug) : undefined)
    ?? db.prepare("SELECT * FROM connections_link WHERE slug = ? AND status = 'ok' ORDER BY id DESC LIMIT 1").get(slug)) as Row
  if (!mayGrant(r.id)) return false
  db.prepare("UPDATE connections_link SET access = ? WHERE id = ?").run(JSON.stringify([...(accessOf(r) ?? []), agent]), r.id)
  void closePinned(p => p.owner === agent && p.link === r.id, "Allowed")
  changed([agent], slug)
  return true
}

/** The name of the person who connected it, never their id or email; the test and local users have no name. */
export const nameOfPerson = (id: string | null): { name: string } | null => {
  if (!id || id === "smoke" || id === "local") return null
  try { const n = (authDb.prepare("SELECT name FROM person WHERE id = ?").get(id) as { name: string } | undefined)?.name?.trim(); return n ? { name: n } : null } catch { return null }
}

export type UsedBy = { id: string; name: string; kind: string; path: string }
type AgentLite = { id: string; name: string; kind: string; status: string; apps: string[]; app?: string | null }
type AgentsSide = { allAgents?: () => readonly AgentLite[]; getAgent?: (id: string) => AgentLite | undefined }
/** The kind in the words people see (D210: "AI agent", "browser agent"). */
const KIND_WORD: Record<string, string> = { normal: "AI agent", agent: "AI agent", browser: "browser agent", automation: "automation", app: "app" }
/** Agents' helpers, loaded by path (never its tables), so Connections runs when it is missing or fails to load. */
export async function loadAgents(file = path.join(import.meta.dirname, "../agents/server.ts")): Promise<AgentsSide | null> {
  if (!fs.existsSync(file)) return null
  try { return (await import(pathToFileURL(file).href)) as AgentsSide } catch (err) { console.error("[connections] agents did not load", (err as Error).message); return null }
}
/**
 * What uses each connection: every agent (not deleted) that lists the app uses the one `pickId` gives it, so pins, picked
 * agents and the oldest are already settled. An app's crew member counts as its app, listed once. Captain is not listed.
 * Computed once for all rows. Pure on its inputs, so it is tested without Agents.
 */
export function usedByOf(agents: readonly AgentLite[], pickId: (slug: string, agent: string) => number | undefined, side: Pick<AgentsSide, "getAgent">): Map<number, UsedBy[]> {
  const out = new Map<number, UsedBy[]>()
  for (const a of agents) {
    if (a.status === "deleted") continue
    const owner = a.app ? side.getAgent?.(a.app) : a
    if (!owner || owner.status === "deleted") continue
    for (const slug of new Set(a.apps)) {
      const id = pickId(slug, a.id)
      if (id === undefined) continue
      const list = out.get(id) ?? []
      if (!list.some(u => u.id === owner.id)) list.push({ id: owner.id, name: owner.name, kind: KIND_WORD[owner.kind] ?? owner.kind, path: `/agents/${owner.id}` })
      out.set(id, list)
    }
  }
  for (const list of out.values()) list.sort((x, y) => x.name.localeCompare(y.name))
  return out
}
const usedMap = async () => {
  try {
    const A = await loadAgents()
    if (!A?.allAgents) return new Map<number, UsedBy[]>()
    return usedByOf(A.allAgents(), (slug, agent) => pick(slug, agent)?.id, A)
  } catch (err) { console.error("[connections] who uses a connection", (err as Error).message); return new Map<number, UsedBy[]>() }
}

const view = (r: Row, used?: Map<number, UsedBy[]>) => ({ id: r.id, slug: r.slug, serviceId: r.service_id, app: r.app, name: title(r), label: r.label, account: r.account, iconUrl: r.icon_url, status: r.status, authType: r.auth_type, updatedAt: r.updated_at, connectedAt: r.connected_at, access: accessOf(r),
  connectedBy: nameOfPerson(r.connected_by), usedBy: used?.get(r.id) ?? [] })

/** viaSocket's public catalog (which apps exist, their icons): no token, the same for everyone, so it works before any keys are set.
 *  The SDK's client still asks for keys it never sends on these calls, so a copy without keys gets stand-ins. */
let catalogOnly: ViaSocket | undefined
export const catalog = () => READY ? viasocket().catalog : (catalogOnly ??= new ViaSocket({ orgId: "catalog-only", projectId: "catalog-only", secret: "catalog-only" })).catalog
/** What a screen sees instead of a bare 500 when a call needs this copy's viaSocket keys. */
export const NO_KEYS = "This copy has no viaSocket keys yet, so apps can't be connected. Add VIASOCKET_ORG_ID, VIASOCKET_PROJECT_ID and VIASOCKET_EMBED_SECRET to .env and restart."

const api = new Hono()
// Without keys only the reads that need none go through: the list (the last known rows), /search and /popular. The rest says why.
const KEYLESS = new Set(["", "/", "/search", "/popular"])
/** Whether a call to this feature's api can run on a copy without viaSocket keys. Pure, tested. */
export const keyless = (method: string, path: string) => method === "GET" && KEYLESS.has(path.replace(/^.*\/api\/connections/, ""))
api.use("*", async (c, next) => READY || keyless(c.req.method, c.req.path) ? next() : c.json({ error: NO_KEYS }, 503))

api.get("/", async c => {
  try { await refreshStatus() } catch { /* last known status */ }
  const used = await usedMap()
  return c.json(rows().map(r => view(r, used)))
})

/** While a sign-in window is open ("the modal detecting the connection was still slow"): one quick look at
 *  viaSocket's own list for this app, about 0.1 to 0.5 s. Only when it shows a connection we have no row for, or the one
 *  being signed in again changed, does the full sync (which sets the new one up) run; then this app's rows come back. */
api.post("/catch", async c => {
  const { serviceId, conn } = await c.req.json<{ serviceId?: string; conn?: number }>().catch(() => ({} as { serviceId?: string; conn?: number }))
  if (!serviceId) return c.json({ error: "Which app?" }, 400)
  const list = await remoteList().catch(() => null)
  if (!list) return c.json({ pending: true })
  const again = typeof conn === "number" ? byId(conn) : undefined
  const news = list.some(x => x.service_id === serviceId && !byAuth(x.id))
  const signedIn = again && list.some(x => x.id === again.auth_id && ((x.updated_at || "") !== again.updated_at || (!x.isExpired && again.status !== "ok")))
  if (!news && !signedIn) return c.json({ pending: true })
  try { await refreshStatus() } catch { /* the rows say what is known */ }
  const used = await usedMap()
  return c.json({ rows: rows().filter(r => r.service_id === serviceId).map(r => view(r, used)) })
})

/** The catalog type-ahead: 2,700+ apps. Public data. */
api.get("/search", async c => {
  const q = (c.req.query("q") || "").trim()
  if (!q) return c.json([])
  try {
    const apps = await catalog().search(q)
    return c.json(apps.map(a => ({ serviceId: a.serviceId, name: a.name, iconUrl: a.iconUrl })))
  } catch {
    return c.json({ error: "The app catalog did not answer. Try again in a moment." }, 502)
  }
})

/** The apps the first-run Connections screen offers, in order. The screen holds the words; this finds each in the catalog. */
export const POPULAR = ["Gmail", "Google Sheets", "Slack", "Google Calendar", "HubSpot", "Notion", "Google Drive", "Stripe", "Shopify", "Airtable", "Mailchimp", "Microsoft Outlook"]
/** The catalog entry for a name: the exact name if the search has it, else its best match. Pure, tested. */
export const bestMatch = <T extends { name: string }>(name: string, found: T[]) => found.find(a => a.name.toLowerCase() === name.toLowerCase()) ?? found[0]
let popular: { at: number; apps: { name: string; serviceId: string; iconUrl: string }[] } | undefined
/** The popular apps with their catalog ids and icons, read once a day (public data, the same for every workspace). */
api.get("/popular", async c => {
  if (!popular || Date.now() - popular.at > 86_400_000) {
    const cat = catalog()
    const apps = await Promise.all(POPULAR.map(async name => {
      const a = bestMatch(name, await cat.search(name).catch(() => []))
      return a ? { name, serviceId: a.serviceId, iconUrl: a.iconUrl } : null
    }))
    const found = apps.filter(a => a !== null)
    if (!found.length) return c.json({ error: "The app catalog did not answer." }, 503)
    popular = { at: Date.now(), apps: found }
  }
  return c.json(popular.apps)
})

/** What the Connect popup needs, fetched before the click: the embed token, the app's service id, and the auth_id when signing in again to an existing connection. */
api.get("/start", async c => {
  const conn = c.req.query("conn") ? byId(Number(c.req.query("conn"))) : undefined
  const slug = c.req.query("slug")
  // connectApp(slug) from Chief reconnects the app's default connection only when it needs it; otherwise it adds one
  const again = conn ?? (slug ? forSlug(slug) : undefined)
  const serviceId = conn?.service_id || c.req.query("service") || (slug ? again?.service_id || (await workspace().serviceIdFor(slug)) : "")
  if (!serviceId) return c.json({ error: "Which app?" }, 400)
  const s = await service(serviceId)
  if (!s) return c.json({ error: "That app is not in the catalog." }, 404)
  let reuse = conn ?? (again?.status === "expired" ? again : undefined)
  // a connection viaSocket no longer lists cannot be signed in to again in place: start a new one, which replaces it (see /connected)
  if (reuse && !(await remoteList()).some(x => x.id === reuse!.auth_id)) reuse = undefined
  return c.json({
    token: await workspace().token(),
    serviceId,
    needsSignIn: s.requires_auth !== false,
    // the popup needs the auth_id to sign in again in place; connect() hands it back to the browser anyway
    authId: reuse && !isNoAuth(reuse.auth_id) ? reuse.auth_id : undefined,
  })
})

/** After the popup: check the connection is the workspace's, enable it once, keep its ids here. */
api.post("/connected", async c => {
  const { serviceId, authId, replaces } = await c.req.json<{ serviceId?: string; authId?: string; replaces?: number }>()
  if (!serviceId || !authId) return c.json({ error: "Missing the app or the connection." }, 400)
  const s = await service(serviceId)
  if (!s) return c.json({ error: "That app is not in the catalog." }, 404)
  if (authId === "NoAuth") {
    if (s.requires_auth !== false) return c.json({ error: "That app needs a sign-in." }, 403)
    const key = noAuthKey(serviceId)
    return serial(ws().id, async () => {
      if (!byAuth(key)) insert(s, serviceId, { id: key, service_id: serviceId }, (await workspace().enable(s.slug, "NoAuth")).scriptId, person()?.id ?? null)
      else claimConnection(byAuth(key)!.id, person()?.id)
      return c.json({ id: byAuth(key)!.id, slug: s.slug, name: s.name })
    })
  }
  return serial(ws().id, async () => {
  const list = await remoteList()
  const remote = list.find(x => x.id === authId)
  if (!remote) return c.json({ error: "That connection is not this workspace's." }, 403)
  const existing = byAuth(authId) // read inside the lock: a sync that ran just before may have adopted it already
  if (existing) {
    db.prepare("UPDATE connections_link SET status = ?, account = ?, updated_at = ? WHERE id = ?").run(remote.isExpired ? "expired" : "ok", account(remote), remote.updated_at || "", existing.id)
    claimConnection(existing.id, person()?.id)
  } else {
    insert(s, serviceId, remote, (await flowFor(authId, serviceId, await workspace().listFlows())) ?? (await workspace().enable(s.slug, authId)).scriptId, person()?.id ?? null)
    track("connection_added", { app: s.slug }) // analytics: a new connection, not a reconnect
  }
  // reconnecting a connection viaSocket lost made a new one: drop the lost one (only if viaSocket really no longer lists it)
  const old = replaces ? byId(replaces) : undefined
  if (old && old.auth_id !== authId && old.service_id === serviceId && !list.some(x => x.id === old.auth_id)) {
    await workspace().setFlowStatus(old.script_id, 0).catch(() => {})
    db.prepare("DELETE FROM connections_link WHERE id = ?").run(old.id)
    const moved = (db.prepare("SELECT owner FROM connections_pin WHERE link = ?").all(old.id) as { owner: string }[]).map(o => o.owner)
    db.prepare("UPDATE connections_pin SET link = ? WHERE link = ?").run(byAuth(authId)!.id, old.id) // a reconnect keeps who used it
    changed(moved, s.slug) // its flows still hold the old one: made again on the new one
    void closePinned(p => p.link === old.id, "Reconnected")
  }
  const now = byAuth(authId)!.id
  void closePinned(p => p.link === now, "Reconnected")
  return c.json({ id: now, slug: s.slug, name: s.name })
  })
})

/** One connection in full: what viaSocket tells us, and what agents can do with the app. */
api.get("/:id{[0-9]+}", async c => {
  const r = byId(Number(c.req.param("id")))
  if (!r) return c.json({ error: "Not found." }, 404)
  let can: { name: string; description: string; kind: "action" | "event" }[] = []
  try {
    can = (await workspace().listActions(r.slug)).actions.map(a => ({ name: a.name.replace(/_/g, " "), description: a.description, kind: a.type === "trigger" ? "event" : "action" }))
  } catch { /* the details still show */ }
  // VIASOCKET-PENDING: the permissions a connection was granted are not listed by viaSocket (listConnections has none); shown as what the app can do.
  return c.json({ ...view(r, await usedMap()), can })
})

api.post("/:id{[0-9]+}/name", async c => {
  const { label } = await c.req.json<{ label?: string }>()
  const r = byId(Number(c.req.param("id")))
  if (!r) return c.json({ error: "Not found." }, 404)
  db.prepare("UPDATE connections_link SET label = ? WHERE id = ?").run((label || "").trim().slice(0, 80) || null, r.id)
  return c.json({ ok: true })
})

/** Who may use it: `agents: null` for the whole workspace, or the ids of the agents picked (at least one). */
api.post("/:id{[0-9]+}/access", allow("Admin"), async c => { // who may use an account: Owners and Admins, as Remove (review, 23 Nov)
  const { agents } = await c.req.json<{ agents?: unknown }>()
  const r = byId(Number(c.req.param("id")))
  if (!r) return c.json({ error: "Not found." }, 404)
  if (agents !== null && (!Array.isArray(agents) || !agents.length || agents.length > 100 || !agents.every(a => typeof a === "string" && AGENT_ID.test(a))))
    return c.json({ error: "Pick at least one agent, or choose Whole workspace." }, 400)
  const owners = (db.prepare("SELECT owner FROM connections_pin WHERE link = ?").all(r.id) as { owner: string }[]).map(o => o.owner).filter(o => AGENT_ID.test(o))
  const before = new Set(owners.filter(o => mayUse(r, o)))
  db.prepare("UPDATE connections_link SET access = ? WHERE id = ?").run(agents === null ? null : JSON.stringify([...new Set(agents as string[])]), r.id)
  // the automations that ran on it and may no longer: told, and stopped (never moved to another account); the ones
  // allowed again: made again on it (audit, 23 Nov: a re-scoped account kept sending from viaSocket with no card)
  const now = byId(r.id)!, lost = owners.filter(o => before.has(o) && !mayUse(now, o)), back = owners.filter(o => !before.has(o) && mayUse(now, o))
  if (lost.length) void warnPinned(r.id, r.app, r.account, "is no longer allowed for it", lost)
  if (back.length) void closePinned(p => !!p.owner && back.includes(p.owner) && p.link === r.id, "Allowed again")
  changed([...lost, ...back], r.slug)
  return c.json({ ok: true })
})

/** "Give <agent> access": for an agent whose app's connections are all limited to other agents (Agents' screens call it). */
api.post("/grant", async c => {
  const { slug, agent } = await c.req.json<{ slug?: string; agent?: string }>()
  if (!slug || !agent) return c.json({ error: "Which app and which agent?" }, 400)
  const t = grantTarget(slug, agent)
  if (t && accessFor(slug, agent) === "limited" && !mayGrant(t.link)) return c.json({ error: "Only the person who connected it, or an Owner or Admin, can give this access." }, 403)
  return grantAccess(slug, agent) ? c.json({ ok: true }) : c.json({ error: "Nothing to give: that app is not connected, or the agent can already use it." }, 409)
})

/** Remove: delete its flow first (a flow on a revoked connection fails), then revoke the connection. */
api.post("/:id{[0-9]+}/remove", allow("Admin"), async c => {
  const r = byId(Number(c.req.param("id")))
  if (!r) return c.json({ error: "Not found." }, 404)
  const u = workspace()
  await u.setFlowStatus(r.script_id, 0)
  if (!isNoAuth(r.auth_id)) await u.revokeConnection(r.auth_id)
  db.prepare("DELETE FROM connections_link WHERE id = ?").run(r.id)
  db.prepare("UPDATE connections_pin SET account = ? WHERE link = ?").run(r.account || null, r.id) // to find it again on a reconnect
  void warnPinned(r.id, r.app, r.account, "was removed") // its automations stop in that app, never moved to another account
  return c.json({ ok: true })
})

/** What find_apps tells Chief about one app or built-in tool. */
export type FoundApp = {
  name: string; slug: string; kind: "app" | "built-in tool"; needsSignIn: boolean; connected: boolean
  connections: { name: string; works: boolean }[]; canDo: string[]; canNotice: string[]; more: number
}
type CatalogEntry = { name: string; slug: string; builtIn: boolean; needsSignIn: boolean; actions: string[]; events: string[] }

const STOP = new Set(["a", "an", "and", "the", "to", "of", "in", "on", "for", "my", "me", "it", "is", "with", "from", "app", "apps"])
const words = (q: string) => q.toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 1 && !STOP.has(w))

/** Built-in tools whose name, slug or actions share a word with the query. Pure, so it is tested without viaSocket. */
export function matchBuiltIns(list: CatalogEntry[], query: string) {
  const ws = words(query)
  return list.filter(b => { const hay = ` ${b.name} ${b.slug} ${b.actions.join(" ")} `.toLowerCase(); return ws.some(w => hay.includes(w)) })
}

/** One catalog entry as Chief reads it, with this workspace's connections to it. Pure, tested. */
export function describeApp(e: CatalogEntry, rows: { slug: string; status: string; name: string }[]): FoundApp {
  const mine = rows.filter(r => r.slug === e.slug)
  const nice = (n: string) => n.replace(/_/g, " ").trim()
  return {
    name: e.name.trim(), slug: e.slug, kind: e.builtIn ? "built-in tool" : "app", needsSignIn: e.needsSignIn,
    connected: mine.some(r => r.status === "ok"), connections: mine.map(r => ({ name: r.name, works: r.status === "ok" })),
    canDo: e.actions.slice(0, 6).map(nice), canNotice: e.events.slice(0, 4).map(nice),
    more: Math.max(0, e.actions.length - 6) + Math.max(0, e.events.length - 4),
  }
}

let builtInCache: { at: number; list: CatalogEntry[] } | undefined
/** viaSocket's built-in tools (Run AI Model, Extract Website Data and the rest), read once an hour. */
async function builtIns(): Promise<CatalogEntry[]> {
  if (builtInCache && Date.now() - builtInCache.at < 3_600_000) return builtInCache.list
  const list = (await viasocket().catalog.listBuiltIn()).map(b => ({ name: b.name, slug: b.slug, builtIn: true, needsSignIn: b.requiresAuth, actions: b.actions.map(a => a.name), events: [] }))
  builtInCache = { at: Date.now(), list }
  return list
}

/** The best matches from the catalog of 2,700+ apps plus matching built-in tools, each with whether it is connected here. */
export async function findApps(query: string): Promise<FoundApp[]> {
  const cat = viasocket().catalog
  const [found, built] = await Promise.all([cat.search(query).catch(() => []), builtIns().catch(() => [])])
  const apps = (await Promise.all(found.slice(0, 5).map(async a => {
    const v = await cat.versions(a.serviceId).catch(() => null)
    const s = v?.service as (CatalogService & { slug?: string }) | undefined
    if (!v || !s?.slug) return null
    return { name: a.name, slug: s.slug, builtIn: false, needsSignIn: s.requires_auth !== false, actions: v.actions.map(x => x.name), events: v.triggers.map(x => x.name) }
  }))).filter((a): a is CatalogEntry => !!a)
  const slugs = new Set(apps.map(a => a.slug))
  // a connection limited to some agents is not Chief's to use: shown, but not as connected
  const rs = rows().map(r => accessOf(r) !== null ? { slug: r.slug, status: "limited", name: `${title(r)} (only for some agents)` } : { slug: r.slug, status: r.status, name: title(r) })
  return [...apps, ...matchBuiltIns(built, query).filter(b => !slugs.has(b.slug))].map(e => describeApp(e, rs))
}

const hooks = new Hono()
hooks.post("/list_connections", async c => c.json({ connections: await connected() }))
hooks.post("/find_apps", async c => {
  const { query } = await c.req.json<{ query?: string }>().catch(() => ({ query: "" }))
  const q = (query || "").trim().slice(0, 100)
  if (!q) return c.json({ ok: false, apps: [], next: "Say the app's name or what it should do, like \"Shopify\" or \"send an SMS\"." })
  try { await refreshStatus() } catch { /* last known status */ }
  const apps = await findApps(q)
  return c.json({
    ok: true, query: q, apps,
    next: apps.length
      ? "An app marked connected works now. For one that is not connected and needs a sign-in, show the connect widget with its name, and say why it is needed. A tool that needs no sign-in can be used without connecting."
      : "Nothing matched among the 2,700+ apps and the built-in tools. Try another name or say what it should do in other words.",
  })
})

export default {
  migrations: [
    `CREATE TABLE connections_app (slug TEXT PRIMARY KEY, service_id TEXT NOT NULL, name TEXT NOT NULL, icon_url TEXT NOT NULL DEFAULT '',
      auth_id TEXT NOT NULL, script_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'ok', connected_at TEXT NOT NULL)`,
    // several connections per app: keyed by the connection, with a name the user gives it
    `CREATE TABLE connections_link (id INTEGER PRIMARY KEY AUTOINCREMENT, auth_id TEXT NOT NULL UNIQUE, slug TEXT NOT NULL, service_id TEXT NOT NULL,
      app TEXT NOT NULL, icon_url TEXT NOT NULL DEFAULT '', script_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'ok', label TEXT,
      account TEXT NOT NULL DEFAULT '', auth_type TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT '', connected_at TEXT NOT NULL);
    INSERT INTO connections_link (auth_id, slug, service_id, app, icon_url, script_id, status, connected_at)
      SELECT auth_id, slug, service_id, name, icon_url, script_id, status, connected_at FROM connections_app;
    DROP TABLE connections_app;`,
    // apps without sign-in share viaSocket's auth_id "NoAuth": key them per app so a second one gets its own row
    `UPDATE connections_link SET auth_id = 'NoAuth:' || service_id WHERE auth_id = 'NoAuth'`,
    // who may use each connection: NULL is the whole workspace, else a JSON list of agent ids
    `ALTER TABLE connections_link ADD COLUMN access TEXT`,
    // which account an automation (or its draft) uses for an app (connections test, 23 Nov)
    `CREATE TABLE connections_pin (owner TEXT NOT NULL, slug TEXT NOT NULL, link INTEGER NOT NULL, account TEXT, PRIMARY KEY (owner, slug))`, // account: kept when its connection is removed, so reconnecting the same account brings its automations back
    // who connected it: a person id; null for a row the sync adopted on its own
    `ALTER TABLE connections_link ADD COLUMN connected_by TEXT`,
  ],
  api,
  hooks,
  tick: refreshStatus,
  tools: () => [
    tool("connections", "list_connections", "Lists the workspace's connections (an app can have several, each with its name) and whether each works or needs reconnecting. Use it before doing work in an app."),
    tool("connections", "find_apps", "Finds apps among viaSocket's 2,700+ and its built-in tools (Run AI Model, Extract Website Data, Summarize Text and more) by name or by what they should do. Says for each whether it is connected here, whether it needs a sign-in, and what it can do. Use it before saying an app is missing, and to name apps a plan needs.", { query: { type: "string", description: "An app's name (\"Shopify\") or what it should do (\"send an SMS\")" } }, ["query"]),
  ],
  prompt: async () => {
    const all = rows()
    const screen = "The screen /connections is where the workspace's apps are connected, renamed and removed. To find any of the 2,700+ apps or viaSocket's built-in tools, and whether one is connected, use find_apps."
    if (!all.length) return `Connected apps: none yet. When a task needs an app, ask the user to connect it. ${screen}`
    const ok = all.filter(r => r.status === "ok" && accessOf(r) === null).map(title)
    const limited = all.filter(r => r.status === "ok" && accessOf(r) !== null).map(title)
    const bad = all.filter(r => r.status !== "ok").map(title)
    return [ok.length && `Connections that work: ${ok.join(", ")}.`,
      limited.length && `Limited to some agents, so not yours to use (the person changes who uses it at /connections): ${limited.join(", ")}.`,
      bad.length && `Need reconnecting (ask the user to reconnect before using them): ${bad.join(", ")}.`, screen].filter(Boolean).join(" ")
  },
} satisfies Feature
