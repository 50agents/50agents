// One memory per app: the first run after ship copies each existing crew member's facts and lessons into its app's
// space, once per app. Nothing is deleted (the member's own rows stay, so it can be undone). The copy is marked per app in kv,
// so it is idempotent. It runs for every workspace from the timer; Memory being down means it is tried again later.
import { kv } from "@/server/db"
import { ws } from "@/server/workspace"
import { deps } from "./deps"
import * as S from "./store"

const doneKey = (app: string) => `agents:crewmem:${app}`
const RETRY_MS = 10 * 60_000
const reported = new Set<string>()

export type CopyPlan = { app: string; name: string; members: { id: string; name: string }[]; done: boolean }[]
/** What the copy would do, from the database alone (no Memory call): each app, its members, and whether it is already done. */
export function crewCopyPlan(): CopyPlan {
  return S.allAgents().filter(a => a.kind === "app").map(a => ({ app: a.id, name: a.name, members: S.agentsOfApp(a.id).map(m => ({ id: m.id, name: m.name })), done: !!kv.get(doneKey(a.id), null) }))
}

export type CopyResult = { apps: number; members: number; facts: number; lessons: number; skipped: number; failed: boolean }
/** Copies for every app of this workspace that is not marked done. The first error stops this workspace (that app stays unmarked,
 *  tried again after RETRY_MS); other workspaces are another call. Logs one line of counts, never content. */
export async function copyCrewMemories(now = Date.now()): Promise<CopyResult> {
  const out: CopyResult = { apps: 0, members: 0, facts: 0, lessons: 0, skipped: 0, failed: false }
  const plan = crewCopyPlan(), todo = plan.filter(p => !p.done)
  out.skipped = plan.length - todo.length
  const log = (extra = "") => console.log(`[agents] crew memory copy, workspace ${ws().id}: apps ${out.apps}, members ${out.members}, facts copied ${out.facts}, lessons copied ${out.lessons}, apps skipped (already done) ${out.skipped}${extra}`)
  if (!todo.length) { if (!reported.has(ws().id)) { reported.add(ws().id); log() } return out }
  if (now < kv.get("agents:crewmem:retry", 0)) return out
  const copy = (await deps()).memory?.copyIntoHome
  if (!copy) return out // no Memory in this copy: nothing to do, nothing marked
  for (const p of todo) {
    try {
      const r = await copy(p.app, p.members.map(m => m.id))
      kv.set(doneKey(p.app), { at: new Date(now).toISOString(), facts: r.facts, lessons: r.lessons })
      out.apps++; out.members += r.members; out.facts += r.facts; out.lessons += r.lessons
    } catch (err) {
      out.failed = true
      kv.set("agents:crewmem:retry", now + RETRY_MS)
      log(`, stopped on an error (${(err as Error)?.name ?? "Error"}), tried again later`)
      return out
    }
  }
  kv.set("agents:crewmem:retry", 0)
  reported.add(ws().id)
  log()
  return out
}
