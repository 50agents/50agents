// One SQLite file per workspace under DATA_DIR (Embarko keeps it across deploys; it is not backed up).
// `db` and `kv` always reach the workspace the code runs for (src/server/workspace.ts): the legacy one at DATA_DIR/app.db,
// every other at DATA_DIR/ws/<id>/app.db. Features use them exactly as before.
import { DatabaseSync } from "node:sqlite"
import fs from "node:fs"
import path from "node:path"
import { DATA_DIR, ws, type Workspace } from "./workspace"

const handles = new Map<string, DatabaseSync>()
/** Every feature's migrations, in load order, so a workspace opened later gets them all. */
const registered: { feature: string; steps: string[] }[] = []

function apply(h: DatabaseSync, feature: string, steps: string[]) {
  steps.forEach((sql, i) => {
    const id = `${feature}:${i + 1}`
    if (h.prepare("SELECT 1 FROM _migrations WHERE id = ?").get(id)) return
    h.exec("BEGIN")
    try {
      h.exec(sql)
      h.prepare("INSERT INTO _migrations VALUES (?, ?)").run(id, new Date().toISOString())
      h.exec("COMMIT")
    } catch (err) { h.exec("ROLLBACK"); throw err }
  })
}

/** The database of one workspace, opened (and brought up to date) on first use. */
export function dbOf(w: Workspace): DatabaseSync {
  let h = handles.get(w.id)
  if (h) return h
  const dir = path.join(DATA_DIR, w.dir)
  fs.mkdirSync(dir, { recursive: true })
  h = new DatabaseSync(path.join(dir, "app.db"), { timeout: 5000 })
  h.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS _migrations (id TEXT PRIMARY KEY, at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);`)
  handles.set(w.id, h)
  for (const m of registered) try { apply(h, m.feature, m.steps) } catch (err) { console.error(`[db ${w.id}] ${m.feature} migration failed`, err) }
  return h
}

/** Closes a workspace's database before its folder is removed. */
export function closeDb(id: string) { const h = handles.get(id); if (h) { try { h.close() } catch { /* already closed */ } handles.delete(id) } }

/** The current workspace's database. Same API as a DatabaseSync. */
export const db: DatabaseSync = new Proxy({} as DatabaseSync, {
  get(_, prop) {
    const h = dbOf(ws()) as unknown as Record<PropertyKey, unknown>
    const v = h[prop]
    return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(h) : v
  },
})

/** Applies a feature's migrations once each, in order, to every open workspace now and to each one opened later.
 *  Throws if the current workspace's fail (the server then lists the feature as failed). Never edit one that shipped: add the next. */
export function migrate(feature: string, steps: string[]) {
  registered.push({ feature, steps })
  apply(dbOf(ws()), feature, steps)
  for (const [id, h] of handles) if (id !== ws().id) try { apply(h, feature, steps) } catch (err) { console.error(`[db ${id}] ${feature} migration failed`, err) }
}

export const kv = {
  get: <T,>(k: string, fallback: T): T => { const r = db.prepare("SELECT v FROM kv WHERE k = ?").get(k) as { v: string } | undefined; return r ? JSON.parse(r.v) : fallback },
  set: (k: string, v: unknown) => { db.prepare("INSERT INTO kv VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").run(k, JSON.stringify(v)) },
}
