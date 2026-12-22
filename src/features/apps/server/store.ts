// Apps' own records: every record of every app (JSON against its spec), a story row for every change to one (who, what,
// before, after: the record's history and its Undo), Chief's app plans (drafts) and each app's chat.
// The app itself is an agent of kind "app" (Agents' table); its spec is that agent's config, so versions come from Agents.
import { randomUUID } from "node:crypto"
import { db } from "@/server/db"
import { deleteFile } from "@/server/files"
import { filesOf, type AppSpec, type FileValue, type Rec } from "../spec"

export const MIGRATIONS = [
  `CREATE TABLE apps_record (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    app TEXT NOT NULL, list TEXT NOT NULL,
    data TEXT NOT NULL DEFAULT '{}',
    source TEXT,
    created_at TEXT NOT NULL, created_by TEXT NOT NULL,
    updated_at TEXT NOT NULL, updated_by TEXT NOT NULL,
    deleted_at TEXT
  );
  CREATE INDEX apps_record_list ON apps_record (app, list, deleted_at);
  CREATE TABLE apps_change (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    app TEXT NOT NULL, record INTEGER NOT NULL,
    by_kind TEXT NOT NULL, by_name TEXT NOT NULL,
    what TEXT NOT NULL, before TEXT, after TEXT,
    at TEXT NOT NULL
  );
  CREATE INDEX apps_change_record ON apps_change (record, id);
  CREATE INDEX apps_change_app ON apps_change (app, id);
  CREATE TABLE apps_draft (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL, job TEXT NOT NULL, ask TEXT NOT NULL,
    spec TEXT NOT NULL, chat TEXT,
    status TEXT NOT NULL DEFAULT 'open',
    app TEXT,
    created_at TEXT NOT NULL
  );
  CREATE TABLE apps_message (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    app TEXT NOT NULL, role TEXT NOT NULL, text TEXT NOT NULL,
    version INTEGER, at TEXT NOT NULL
  );
  CREATE INDEX apps_message_app ON apps_message (app, id);`,
  // 2: imports (a file brought into a list; its matches, then what it added and changed, so it can be undone)
  `CREATE TABLE apps_import (
    id TEXT PRIMARY KEY,
    app TEXT NOT NULL, list TEXT NOT NULL, name TEXT NOT NULL,
    columns TEXT NOT NULL, rows TEXT NOT NULL, matches TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open',
    added INTEGER NOT NULL DEFAULT 0, filled TEXT NOT NULL DEFAULT '[]',
    at TEXT NOT NULL
  );
  CREATE INDEX apps_import_app ON apps_import (app, at);`,
  // 3: a plan made from a file keeps the file, so the app it builds can bring it in at once
  `ALTER TABLE apps_draft ADD COLUMN file TEXT;
  ALTER TABLE apps_draft ADD COLUMN import TEXT;`,
  // 4: the crew: which agent is which member of which app, and what each has already been given (so it is not given twice)
  `CREATE TABLE apps_member (
    app TEXT NOT NULL, key TEXT NOT NULL, agent TEXT, draft TEXT, since TEXT NOT NULL,
    PRIMARY KEY (app, key)
  );
  CREATE TABLE apps_seen (
    agent TEXT NOT NULL, record INTEGER NOT NULL, mark TEXT NOT NULL,
    PRIMARY KEY (agent, record)
  );`,
  // 5: the review's suggestions, and what people asked for that no part does yet (the missing-part log)
  `CREATE TABLE apps_suggestion (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    app TEXT NOT NULL, title TEXT NOT NULL, why TEXT NOT NULL, what TEXT NOT NULL, ops TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open', at TEXT NOT NULL
  );
  CREATE INDEX apps_suggestion_app ON apps_suggestion (app, status);
  CREATE TABLE apps_gap (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    app TEXT, what TEXT NOT NULL, ask TEXT NOT NULL, at TEXT NOT NULL
  );`,
  // 6: build sessions (build mode): what Chief knows about an app being made, and the plan once nothing is open
  `CREATE TABLE apps_build (
    id TEXT PRIMARY KEY, chat TEXT, data TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE INDEX apps_build_chat ON apps_build (chat, updated_at);
  ALTER TABLE apps_draft ADD COLUMN changes TEXT;`,
  // 7 (slice 1d-1): the trace of a build: each model turn, each real read and each check, with seconds
  `CREATE TABLE apps_build_trace (
    id INTEGER PRIMARY KEY AUTOINCREMENT, build TEXT NOT NULL, kind TEXT NOT NULL, what TEXT NOT NULL,
    tokens_in INTEGER, tokens_out INTEGER, credits REAL, items INTEGER, ok INTEGER, words TEXT,
    seconds REAL NOT NULL, at TEXT NOT NULL
  );
  CREATE INDEX apps_build_trace_build ON apps_build_trace (build, id);`,
  // 8 (slice 1h, P54): a change to a record that belongs to a send waits here until that send's task is done (or is dropped)
  `CREATE TABLE apps_pending (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    app TEXT NOT NULL, record INTEGER NOT NULL, set_json TEXT NOT NULL, need TEXT NOT NULL,
    by_kind TEXT NOT NULL, by_name TEXT NOT NULL, at TEXT NOT NULL
  );
  CREATE INDEX apps_pending_need ON apps_pending (need);
  CREATE INDEX apps_pending_app ON apps_pending (app, record);`,
]

const now = () => new Date().toISOString()
type Row = Record<string, unknown>
const j = <T,>(v: unknown, fallback: T): T => { try { return v == null ? fallback : (JSON.parse(String(v)) as T) } catch { return fallback } }

/** Who did it: the person, Chief, a crew member (by its name), an import. */
export type By = { kind: "you" | "chief" | "agent" | "import"; name: string }

const rec = (r: Row): Rec & { deletedAt: string | null } => ({ id: Number(r.id), list: String(r.list), data: j(r.data, {}), source: (r.source as string) ?? null, createdAt: String(r.created_at), updatedAt: String(r.updated_at), deletedAt: (r.deleted_at as string) ?? null })

export const recordsOf = (app: string, list?: string): Rec[] =>
  (list ? db.prepare("SELECT * FROM apps_record WHERE app = ? AND list = ? AND deleted_at IS NULL ORDER BY id DESC").all(app, list)
        : db.prepare("SELECT * FROM apps_record WHERE app = ? AND deleted_at IS NULL ORDER BY id DESC").all(app)).map(r => rec(r as Row))
export const getRecord = (app: string, id: number) => { const r = db.prepare("SELECT * FROM apps_record WHERE app = ? AND id = ?").get(app, id); return r ? rec(r as Row) : undefined }
export const countsOf = (app: string): Record<string, number> =>
  Object.fromEntries((db.prepare("SELECT list, COUNT(*) AS n FROM apps_record WHERE app = ? AND deleted_at IS NULL GROUP BY list").all(app) as Row[]).map(r => [String(r.list), Number(r.n)]))

function story(app: string, record: number, by: By, what: string, before: unknown, after: unknown) {
  db.prepare("INSERT INTO apps_change (app, record, by_kind, by_name, what, before, after, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(app, record, by.kind, by.name, what, before === undefined ? null : JSON.stringify(before), after === undefined ? null : JSON.stringify(after), now())
}

export function addRecord(app: string, list: string, data: Record<string, unknown>, by: By, source: string | null = null): Rec {
  const at = now()
  const r = db.prepare("INSERT INTO apps_record (app, list, data, source, created_at, created_by, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(app, list, JSON.stringify(data), source, at, by.name, at, by.name)
  const id = Number(r.lastInsertRowid)
  story(app, id, by, "added", undefined, data)
  return getRecord(app, id)!
}

/** Sets the given fields (null clears one). Returns the record, or undefined when nothing changed. */
export function changeRecord(app: string, id: number, set: Record<string, unknown>, by: By): Rec | undefined {
  const r = getRecord(app, id)
  if (!r || r.deletedAt) throw new Error("That record is gone.")
  const before: Record<string, unknown> = {}, after: Record<string, unknown> = {}
  const data = { ...r.data }
  for (const [k, v] of Object.entries(set)) {
    const was = data[k] ?? null, to = v ?? null
    if (JSON.stringify(was) === JSON.stringify(to)) continue
    before[k] = was; after[k] = to
    if (to === null) delete data[k]; else data[k] = to
  }
  if (!Object.keys(after).length) return undefined
  db.prepare("UPDATE apps_record SET data = ?, updated_at = ?, updated_by = ? WHERE id = ?").run(JSON.stringify(data), now(), by.name, id)
  story(app, id, by, "changed", before, after)
  return getRecord(app, id)
}

/** B3: sets one image or file field's files (the upload and remove routes only) with one story row, "files", whose `after` says
 *  which file came or went by name. The file values hold no link (links are made fresh on each read). */
export function setFiles(app: string, id: number, field: string, files: FileValue[], by: By, did: { added?: string; removed?: string }) {
  const r = getRecord(app, id)
  if (!r || r.deletedAt) throw new Error("That record is gone.")
  const data = { ...r.data }
  if (files.length) data[field] = files.map(f => ({ id: f.id, name: f.name, type: f.type, size: f.size })); else delete data[field]
  db.prepare("UPDATE apps_record SET data = ?, updated_at = ?, updated_by = ? WHERE id = ?").run(JSON.stringify(data), now(), by.name, id)
  story(app, id, by, "files", undefined, { field, ...did })
  return getRecord(app, id)!
}

/** Every kept file id on an app's records, live and removed (a removed record keeps its files for Undo). */
export function fileIdsOf(app: string): string[] {
  const out = new Set<string>()
  for (const row of db.prepare("SELECT data FROM apps_record WHERE app = ?").all(app) as Row[])
    for (const v of Object.values(j<Record<string, unknown>>(row.data, {}))) for (const f of filesOf(v)) if (/^f-/.test(f.id)) out.add(f.id)
  return [...out]
}

export function removeRecord(app: string, id: number, by: By) {
  const r = getRecord(app, id)
  if (!r || r.deletedAt) return
  db.prepare("UPDATE apps_record SET deleted_at = ?, updated_at = ?, updated_by = ? WHERE id = ?").run(now(), now(), by.name, id)
  story(app, id, by, "removed", undefined, undefined)
}
export function restoreRecord(app: string, id: number, by: By) {
  const r = getRecord(app, id)
  if (!r?.deletedAt) return
  db.prepare("UPDATE apps_record SET deleted_at = NULL, updated_at = ?, updated_by = ? WHERE id = ?").run(now(), by.name, id)
  story(app, id, by, "restored", undefined, undefined)
}

export type Change = { id: number; record: number; by: By; what: string; before: Record<string, unknown> | null; after: Record<string, unknown> | null; at: string }
const change = (r: Row): Change => ({ id: Number(r.id), record: Number(r.record), by: { kind: r.by_kind as By["kind"], name: String(r.by_name) }, what: String(r.what), before: j(r.before, null), after: j(r.after, null), at: String(r.at) })
export const storyOf = (app: string, record: number, notesOnly = false): Change[] => (db.prepare(`SELECT * FROM apps_change WHERE app = ? AND record = ?${notesOnly ? " AND what = 'note'" : ""} ORDER BY id DESC LIMIT 100`).all(app, record) as Row[]).map(change)
/** How many comments the person wrote on a record since a time (B4's per-hour cap). */
export const commentsSince = (app: string, record: number, since: string): number => Number((db.prepare("SELECT COUNT(*) AS n FROM apps_change WHERE app = ? AND record = ? AND what = 'note' AND by_kind = 'you' AND at > ?").get(app, record, since) as { n: number }).n)
export const recentChanges = (app: string, limit = 20): Change[] => (db.prepare("SELECT * FROM apps_change WHERE app = ? ORDER BY id DESC LIMIT ?").all(app, limit) as Row[]).map(change)

/** The app's recent changes on records of these lists, newest first, limited after the filter. Removed records count too, so a change on one still shows. */
export function recentChangesIn(app: string, lists: string[], limit: number): Change[] {
  if (!lists.length) return []
  const marks = lists.map(() => "?").join(",")
  return (db.prepare(`SELECT c.* FROM apps_change c JOIN apps_record r ON r.id = c.record AND r.app = c.app WHERE c.app = ? AND r.list IN (${marks}) ORDER BY c.id DESC LIMIT ?`).all(app, ...lists, limit) as Row[]).map(change)
}

/** Everything an app holds, gone for good (the app was deleted), its records' kept files too (B3). */
export function forgetApp(app: string) {
  for (const id of fileIdsOf(app)) { try { deleteFile(id) } catch { /* one file's failure never keeps the rest */ } }
  for (const t of ["apps_record", "apps_change", "apps_message", "apps_import", "apps_member", "apps_suggestion", "apps_pending"]) db.prepare(`DELETE FROM ${t} WHERE app = ?`).run(app)
}

// ---------- drafts: Chief's app plans, built by the person's tap ----------
export type Draft = { id: string; name: string; job: string; ask: string; spec: AppSpec; chat: string | null; status: "open" | "built" | "dropped"; app: string | null; createdAt: string; file: { name: string; text: string } | null; import: string | null }
const draft = (r: Row): Draft => ({ id: String(r.id), name: String(r.name), job: String(r.job), ask: String(r.ask), spec: j(r.spec, { lists: [], screens: [], overview: [] }), chat: (r.chat as string) ?? null, status: r.status as Draft["status"], app: (r.app as string) ?? null, createdAt: String(r.created_at), file: j(r.file, null), import: (r.import as string) ?? null })
export const getDraft = (id: string) => { const r = db.prepare("SELECT * FROM apps_draft WHERE id = ?").get(id); return r ? draft(r as Row) : undefined }
export function saveDraft(d: { name: string; job: string; ask: string; spec: AppSpec; chat: string | null; file?: { name: string; text: string } | null }, replaces?: string) {
  const id = `appdraft-${randomUUID().replace(/-/g, "").slice(0, 12)}`
  if (replaces) db.prepare("UPDATE apps_draft SET status = 'dropped' WHERE id = ? AND status = 'open'").run(replaces)
  db.prepare("INSERT INTO apps_draft (id, name, job, ask, spec, chat, file, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(id, d.name, d.job, d.ask, JSON.stringify(d.spec), d.chat, d.file ? JSON.stringify(d.file) : null, now())
  return id
}
/** Claims an open draft for its build (once). */
export const claimDraft = (id: string) => db.prepare("UPDATE apps_draft SET status = 'built' WHERE id = ? AND status = 'open'").run(id).changes === 1
export const setDraftApp = (id: string, app: string) => db.prepare("UPDATE apps_draft SET app = ? WHERE id = ?").run(app, id)
export const setDraftImport = (id: string, imp: string) => db.prepare("UPDATE apps_draft SET import = ? WHERE id = ?").run(imp, id)
/** A build the person stopped: the plan is open again with no app, as before Build it. */
export const unbuildDraft = (id: string) => db.prepare("UPDATE apps_draft SET status = 'open', app = NULL, import = NULL WHERE id = ?").run(id)
export const reopenDraft = (id: string) => db.prepare("UPDATE apps_draft SET status = 'open' WHERE id = ?").run(id)

// ---------- its chat ----------
export type Message = { id: number; role: "you" | "app"; text: string; version: number | null; at: string }
export const messagesOf = (app: string): Message[] => (db.prepare("SELECT * FROM (SELECT * FROM apps_message WHERE app = ? ORDER BY id DESC LIMIT 100) ORDER BY id").all(app) as Row[]).map(r => ({ id: Number(r.id), role: r.role as Message["role"], text: String(r.text), version: (r.version as number) ?? null, at: String(r.at) }))
/** The last `n` messages of an app's chat, oldest first, optionally only those before message `before` (the one being answered). */
export const lastMessages = (app: string, n = 10, before = Number.MAX_SAFE_INTEGER): Message[] => (db.prepare("SELECT * FROM (SELECT * FROM apps_message WHERE app = ? AND id < ? ORDER BY id DESC LIMIT ?) ORDER BY id").all(app, before, n) as Row[]).map(r => ({ id: Number(r.id), role: r.role as Message["role"], text: String(r.text), version: (r.version as number) ?? null, at: String(r.at) }))
/** A message the person stopped leaves the chat (Stop, D231). */
export const removeMessage = (id: number) => db.prepare("DELETE FROM apps_message WHERE id = ?").run(id)
export const addMessage = (app: string, role: Message["role"], text: string, version: number | null = null) => db.prepare("INSERT INTO apps_message (app, role, text, version, at) VALUES (?, ?, ?, ?, ?)").run(app, role, text, version, now())

// ---------- imports ----------
import type { Matches } from "../importer"
export type Import = { id: string; app: string; list: string; name: string; columns: string[]; rows: string[][]; matches: Matches; status: "open" | "done" | "undone"; added: number; filled: { record: number; before: Record<string, unknown> }[]; at: string }
const imp = (r: Row): Import => ({ id: String(r.id), app: String(r.app), list: String(r.list), name: String(r.name), columns: j(r.columns, []), rows: j(r.rows, []), matches: j(r.matches, { columns: [], values: {} }), status: r.status as Import["status"], added: Number(r.added), filled: j(r.filled, []), at: String(r.at) })
export const getImport = (app: string, id: string) => { const r = db.prepare("SELECT * FROM apps_import WHERE app = ? AND id = ?").get(app, id); return r ? imp(r as Row) : undefined }
export const importsOf = (app: string) => (db.prepare("SELECT * FROM apps_import WHERE app = ? AND status != 'open' ORDER BY at DESC").all(app) as Row[]).map(imp)
export function saveImport(i: Omit<Import, "id" | "status" | "added" | "filled" | "at">) {
  const id = `import-${randomUUID().replace(/-/g, "").slice(0, 10)}`
  db.prepare("INSERT INTO apps_import (id, app, list, name, columns, rows, matches, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(id, i.app, i.list, i.name, JSON.stringify(i.columns), JSON.stringify(i.rows), JSON.stringify(i.matches), now())
  return id
}
export const setMatches = (id: string, m: Matches) => db.prepare("UPDATE apps_import SET matches = ? WHERE id = ? AND status = 'open'").run(JSON.stringify(m), id)
export const finishImport = (id: string, added: number, filled: Import["filled"]) => db.prepare("UPDATE apps_import SET status = 'done', added = ?, filled = ?, at = ? WHERE id = ?").run(added, JSON.stringify(filled), now(), id)
export const undoneImport = (id: string) => db.prepare("UPDATE apps_import SET status = 'undone' WHERE id = ?").run(id)
/** Records an import added and that are still there. */
export const recordsFrom = (app: string, source: string) => (db.prepare("SELECT id FROM apps_record WHERE app = ? AND source = ? AND deleted_at IS NULL").all(app, source) as Row[]).map(r => Number(r.id))

// ---------- the crew ----------
export type MemberRow = { app: string; key: string; agent: string | null; draft: string | null; since: string }
export const membersOf = (app: string): MemberRow[] => db.prepare("SELECT * FROM apps_member WHERE app = ?").all(app) as MemberRow[]
export const memberByAgent = (agent: string): MemberRow | undefined => db.prepare("SELECT * FROM apps_member WHERE agent = ?").get(agent) as MemberRow | undefined
export const allMembers = (): MemberRow[] => db.prepare("SELECT * FROM apps_member WHERE agent IS NOT NULL").all() as MemberRow[]
export const setMember = (app: string, key: string, m: { agent?: string | null; draft?: string | null }) =>
  db.prepare("INSERT INTO apps_member (app, key, agent, draft, since) VALUES (?, ?, ?, ?, ?) ON CONFLICT(app, key) DO UPDATE SET agent = COALESCE(excluded.agent, agent), draft = COALESCE(excluded.draft, draft)")
    .run(app, key, m.agent ?? null, m.draft ?? null, now())
export const dropMember = (app: string, key: string) => { const m = db.prepare("SELECT agent FROM apps_member WHERE app = ? AND key = ?").get(app, key) as { agent: string | null } | undefined; if (m?.agent) db.prepare("DELETE FROM apps_seen WHERE agent = ?").run(m.agent); db.prepare("DELETE FROM apps_member WHERE app = ? AND key = ?").run(app, key) }
export const seenOf = (agent: string): Map<number, string> => new Map((db.prepare("SELECT record, mark FROM apps_seen WHERE agent = ?").all(agent) as Row[]).map(r => [Number(r.record), String(r.mark)]))
export const markSeen = (agent: string, record: number, mark: string) => db.prepare("INSERT INTO apps_seen (agent, record, mark) VALUES (?, ?, ?) ON CONFLICT(agent, record) DO UPDATE SET mark = excluded.mark").run(agent, record, mark)
/** A note on a record by a crew member (what it did, or what waits on the person: `need` is a Needs you item's id). */
export function noteOn(app: string, record: number, by: By, note: string, need?: string | null, chat?: string | null) {
  db.prepare("INSERT INTO apps_change (app, record, by_kind, by_name, what, before, after, at) VALUES (?, ?, ?, ?, 'note', NULL, ?, ?)").run(app, record, by.kind, by.name, JSON.stringify({ note, ...(need ? { need } : {}), ...(chat ? { chat } : {}) }), now())
}

// ---------- the review ----------
export type Suggestion = { id: number; app: string; title: string; why: string; what: string; ops: unknown[]; status: "open" | "added" | "dismissed"; at: string }
const sug = (r: Row): Suggestion => ({ id: Number(r.id), app: String(r.app), title: String(r.title), why: String(r.why), what: String(r.what), ops: j(r.ops, []), status: r.status as Suggestion["status"], at: String(r.at) })
export const suggestionsOf = (app: string, status?: Suggestion["status"]) => (status ? db.prepare("SELECT * FROM apps_suggestion WHERE app = ? AND status = ? ORDER BY id DESC").all(app, status) : db.prepare("SELECT * FROM apps_suggestion WHERE app = ? ORDER BY id DESC").all(app)).map(r => sug(r as Row))
export const getSuggestion = (app: string, id: number) => { const r = db.prepare("SELECT * FROM apps_suggestion WHERE app = ? AND id = ?").get(app, id); return r ? sug(r as Row) : undefined }
export const addSuggestion = (app: string, x: { title: string; why: string; what: string; ops: unknown[] }) => db.prepare("INSERT INTO apps_suggestion (app, title, why, what, ops, at) VALUES (?, ?, ?, ?, ?, ?)").run(app, x.title, x.why, x.what, JSON.stringify(x.ops), now())
export const setSuggestion = (id: number, status: Suggestion["status"]) => db.prepare("UPDATE apps_suggestion SET status = ? WHERE id = ?").run(status, id)
export const dropOpenSuggestions = (app: string) => db.prepare("DELETE FROM apps_suggestion WHERE app = ? AND status = 'open'").run(app)
export const lastReviewAt = (app: string) => (db.prepare("SELECT MAX(at) AS at FROM apps_suggestion WHERE app = ?").get(app) as { at: string | null }).at
/** Something asked for that no part does yet: the list our builders build next from (most asked first). */
export const logGap = (app: string | null, what: string, ask: string) => db.prepare("INSERT INTO apps_gap (app, what, ask, at) VALUES (?, ?, ?, ?)").run(app, what.slice(0, 120), ask.slice(0, 500), now())
export const gaps = () => db.prepare("SELECT lower(what) AS what, COUNT(*) AS asks, MAX(at) AS last, MIN(ask) AS example FROM apps_gap GROUP BY lower(what) ORDER BY asks DESC, last DESC LIMIT 100").all() as { what: string; asks: number; last: string; example: string }[]
export const dropEmpty = (app: string) => db.prepare("DELETE FROM apps_suggestion WHERE app = ? AND title = '' AND id NOT IN (SELECT MAX(id) FROM apps_suggestion WHERE app = ? AND title = '')").run(app, app)

// ---------- build sessions ----------
import type { Session } from "../build"
export const getBuild = (id: string): Session | undefined => { const r = db.prepare("SELECT data FROM apps_build WHERE id = ?").get(id) as { data: string } | undefined; return r ? JSON.parse(r.data) : undefined }
export const openBuildIn = (chat: string): Session | undefined => { const r = db.prepare("SELECT data FROM apps_build WHERE chat = ? ORDER BY updated_at DESC LIMIT 1").get(chat) as { data: string } | undefined; const s = r ? (JSON.parse(r.data) as Session) : undefined; return s && (s.status === "understanding" || s.status === "planned") ? s : undefined }
export const saveBuild = (s: Session) => db.prepare("INSERT INTO apps_build (id, chat, data, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at").run(s.id, s.chat, JSON.stringify(s), now())
/** The build session a plan came from (its `draft` is the plan's id), for the brief written at Build it. */
export const buildOfDraft = (draft: string): Session | undefined => {
  const rows = db.prepare("SELECT data FROM apps_build WHERE data LIKE ? ORDER BY updated_at DESC LIMIT 5").all(`%"draft":${JSON.stringify(draft)}%`) as { data: string }[]
  for (const r of rows) { const s = JSON.parse(r.data) as Session; if (s.draft === draft) return s }
  return undefined
}
/** A build session, its plan and its trace, gone for good. Only for the bench's own plans (`server/bench.eval.ts`); a person's plans are never deleted, only left or replaced. */
export function forgetBuild(id: string) {
  const s = getBuild(id)
  if (s?.draft) db.prepare("DELETE FROM apps_draft WHERE id = ? AND status = 'open' AND app IS NULL").run(s.draft)
  db.prepare("DELETE FROM apps_build_trace WHERE build = ?").run(id)
  db.prepare("DELETE FROM apps_build WHERE id = ?").run(id)
}
export const newBuildId = () => `build-${randomUUID().replace(/-/g, "").slice(0, 12)}`
export const setDraftChanges = (id: string, changes: { what: string; because: string }[]) => db.prepare("UPDATE apps_draft SET changes = ? WHERE id = ?").run(JSON.stringify(changes), id)
export const draftChanges = (id: string): { what: string; because: string }[] => { const r = db.prepare("SELECT changes FROM apps_draft WHERE id = ?").get(id) as { changes: string | null } | undefined; return j(r?.changes, []) }

/** The app plans and builds of one chat (its newest 10, oldest first), for Captain's "This chat so far" (step 5: a whole
 *  solution moves on once its app is built). Questions still open (a build session), a plan waiting for Build it, or built
 *  with its app id. Callers pass a chat already claimed for this person (P78: `mayOpen` or `claim`); it checks no owner. */
type AppOfChat = { name: string; status: "asking" | "waiting" | "built" | "dropped"; app: string | null }
export function appsOfChat(chat: string): AppOfChat[] {
  const drafts = db.prepare("SELECT * FROM (SELECT name, status, app, created_at FROM apps_draft WHERE chat = ? ORDER BY created_at DESC LIMIT 10) ORDER BY created_at").all(chat) as { name: string; status: string; app: string | null }[]
  const out: AppOfChat[] = drafts.map(d => ({ name: d.name, status: (d.status === "built" ? "built" : d.status === "dropped" ? "dropped" : "waiting") as "built" | "dropped" | "waiting", app: d.app }))
  const open = openBuildIn(chat)
  if (open && !open.draft) out.push({ name: open.name || "an app", status: "asking", app: null })
  return out
}

// ---------- the trace of a build (1d-1) ----------
export type TraceRow = {
  kind: "turn" | "read" | "check" | "step"; what: string; seconds: number
  tokensIn?: number | null; tokensOut?: number | null; credits?: number | null; items?: number | null; ok?: boolean | null; words?: string | null
}
export const addTrace = (build: string, r: TraceRow) => db.prepare("INSERT INTO apps_build_trace (build, kind, what, tokens_in, tokens_out, credits, items, ok, words, seconds, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
  .run(build, r.kind, r.what, r.tokensIn ?? null, r.tokensOut ?? null, r.credits ?? null, r.items ?? null, r.ok == null ? null : r.ok ? 1 : 0, r.words ?? null, r.seconds, now())
export const traceOf = (build: string): (TraceRow & { at: string })[] =>
  (db.prepare("SELECT * FROM apps_build_trace WHERE build = ? ORDER BY id").all(build) as Row[]).map(r => ({
    kind: r.kind as TraceRow["kind"], what: String(r.what), seconds: Number(r.seconds), at: String(r.at),
    tokensIn: r.tokens_in as number | null, tokensOut: r.tokens_out as number | null, credits: r.credits as number | null,
    items: r.items as number | null, ok: r.ok == null ? null : r.ok === 1, words: r.words as string | null,
  }))

// ---------- pending changes (slice 1h, P54) ----------
export type Pending = { id: number; app: string; record: number; set: Record<string, unknown>; need: string; by: By; at: string }
const pend = (r: Row): Pending => ({ id: Number(r.id), app: String(r.app), record: Number(r.record), set: j(r.set_json, {}), need: String(r.need), by: { kind: r.by_kind as By["kind"], name: String(r.by_name) }, at: String(r.at) })
export const addPending = (app: string, record: number, set: Record<string, unknown>, need: string, by: By) =>
  Number(db.prepare("INSERT INTO apps_pending (app, record, set_json, need, by_kind, by_name, at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(app, record, JSON.stringify(set), need, by.kind, by.name, now()).lastInsertRowid)
export const pendingOf = (app?: string): Pending[] => (app ? db.prepare("SELECT * FROM apps_pending WHERE app = ? ORDER BY id").all(app) : db.prepare("SELECT * FROM apps_pending ORDER BY id").all()).map(r => pend(r as Row))
export const dropPending = (id: number) => db.prepare("DELETE FROM apps_pending WHERE id = ?").run(id)
