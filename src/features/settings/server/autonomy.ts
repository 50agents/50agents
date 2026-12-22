// Autonomy per agent, Chief included: which kinds of change it may make in the person's apps without asking.
// Nothing is stored for an owner until the person changes it, so every agent starts at "asks first".
import { db } from "@/server/db"
import { ACT_KINDS, type ActKind } from "../rules"

export const MIGRATION = `CREATE TABLE settings_autonomy (
  owner TEXT NOT NULL, kind TEXT NOT NULL, alone INTEGER NOT NULL, at TEXT NOT NULL, by TEXT NOT NULL,
  PRIMARY KEY (owner, kind));`

const isKind = (k: unknown): k is ActKind => ACT_KINDS.includes(k as ActKind)
/** An owner as stored: "chief", or an agent's id. */
export const OWNER = /^(chief|agent-[A-Za-z0-9_-]{1,40})$/

/** The kinds an owner may do alone, in ACT_KINDS order. */
export function aloneOf(owner: string): ActKind[] {
  const on = new Set((db.prepare("SELECT kind FROM settings_autonomy WHERE owner = ? AND alone = 1").all(owner) as { kind: string }[]).map(r => r.kind))
  return ACT_KINDS.filter(k => on.has(k))
}
/** Every owner with something allowed: { chief: ["change"], "agent-…": [...] }. */
export function allAlone(): Record<string, ActKind[]> {
  const out: Record<string, ActKind[]> = {}
  for (const r of db.prepare("SELECT owner, kind FROM settings_autonomy WHERE alone = 1").all() as { owner: string; kind: string }[]) if (isKind(r.kind)) (out[r.owner] ??= []).push(r.kind)
  for (const k of Object.keys(out)) out[k] = ACT_KINDS.filter(x => out[k].includes(x))
  return out
}
/** Sets one kind for one owner. `by`: "you" (the person's tap). Returns false for an unknown owner or kind. */
export function setAlone(owner: string, kind: string, alone: boolean, by = "you"): boolean {
  if (!OWNER.test(owner) || !isKind(kind)) return false
  db.prepare(`INSERT INTO settings_autonomy (owner, kind, alone, at, by) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(owner, kind) DO UPDATE SET alone = excluded.alone, at = excluded.at, by = excluded.by`).run(owner, kind, alone ? 1 : 0, new Date().toISOString(), by)
  return true
}
/** Whether this owner may do this kind of change alone. Reading is always alone; anything unknown asks. */
/** "unsure" (an action whose kind is not clear, P17) is never alone: it always asks. */
export const actsAlone = (owner: string, kind: ActKind | "read" | "unsure") => kind === "read" || (kind !== "unsure" && aloneOf(owner).includes(kind))
/** An agent deleted: its rules go with it. */
export const forgetAutonomy = (owner: string) => void db.prepare("DELETE FROM settings_autonomy WHERE owner = ?").run(owner)
