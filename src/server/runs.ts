// Stop, everywhere (17 Nov, D229, D231). viaSocket has no call that cancels a run, so a stop works on our side:
// - every tool of a stoppable run carries `x-50agents-run: <run id>`; once that run is stopped, the /hooks gate in index.ts
//   answers its tool calls with "stopped, do nothing" instead of running them (a tool call already running finishes);
// - work started inside `withRun(id, fn)` belongs to that run: `askAI` (src/server/ai.ts) puts the header on its tools,
//   stops waiting the moment the run is stopped (it throws `Stopped`), charges only the share used up to the stop as
//   "<what>, stopped", and tells the next call on the same thread that the stopped message was withdrawn.
// Stops are kept per workspace, in memory and in the table `runs_stopped`, so a restart does not let a stopped run's later
// tool calls through.
// VIASOCKET-PENDING: a call that cancels a run (the model would stop at once and its tokens stop being billed).
import { AsyncLocalStorage } from "node:async_hooks"
import { db } from "./db"
import { ws } from "./workspace"
import type { AiUsage } from "./ai"

/** The header every tool of a stoppable run carries. */
export const RUN_HEADER = "x-50agents-run"
const KEEP = 60 * 60_000
const stopped = new Map<string, number>()
const waiting = new Map<string, Set<() => void>>()

/** The shared table (registered by index.ts before the features). Migrations only grow. */
export const RUNS_MIGRATIONS = [
  // a stopped run: when, and the message it was answering on which AI thread, so the next call there hears it was withdrawn
  "CREATE TABLE runs_stopped (run_id TEXT PRIMARY KEY, at INTEGER NOT NULL, thread_id TEXT, message TEXT, told INTEGER NOT NULL DEFAULT 0)",
]

/** A run id the browser may make, or one we make: short, plain characters only. */
export const okRunId = (id: unknown): id is string => typeof id === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(id)
/** The run id a screen sent with a chat message (`run-…`, made by the screen), or undefined. */
export const chatRun = (id: unknown): string | undefined => (okRunId(id) && id.startsWith("run-") ? id : undefined)
/** A run id for work our server starts (Run now, a build): `<what>-<id>`. */
export const runKey = (what: string, id: string | number) => `${what}-${id}`.slice(0, 64)

// a run id is only ever looked up in its own workspace: one person cannot stop another workspace's run
const scoped = (id: string) => { let w = "legacy"; try { w = ws().id } catch { /* outside a workspace */ } return `${w}:${id}` }
const saved = (id: string): number | null => {
  try { return (db.prepare("SELECT at FROM runs_stopped WHERE run_id = ?").get(id) as { at: number } | undefined)?.at ?? null } catch { return null }
}

/** Marks a run stopped: its tool calls from now on do nothing and its askAI wait ends. Returns when it was stopped (the first stop wins). */
export function stopRun(id: string, at = Date.now()): number {
  for (const [k, t] of stopped) if (at - t > KEEP) stopped.delete(k)
  const key = scoped(id)
  if (!stopped.has(key)) stopped.set(key, saved(id) ?? at)
  try { db.prepare("INSERT OR IGNORE INTO runs_stopped (run_id, at) VALUES (?, ?)").run(id, stopped.get(key)!) } catch { /* no table (tests): memory only */ }
  for (const fn of waiting.get(key) ?? []) try { fn() } catch { /* a waiter's failure is its own */ }
  waiting.delete(key)
  return stopped.get(key)!
}

/** Drops the stops kept in memory, as a restart does (tests). */
export const forgetStopsInMemory = () => stopped.clear()

/** When the run was stopped, or null while it may go on. */
export function stoppedAt(id: string | undefined | null): number | null {
  if (!id) return null
  const key = scoped(id), t = stopped.get(key)
  if (t !== undefined) return t
  const s = saved(id) // after a restart
  if (s !== null) stopped.set(key, s)
  return s
}

/** Calls `fn` once when the run is stopped (at once if it already is). Returns a function that stops listening. */
export function onStop(id: string, fn: () => void): () => void {
  if (stoppedAt(id) !== null) { fn(); return () => {} }
  const key = scoped(id)
  let set = waiting.get(key)
  if (!set) waiting.set(key, (set = new Set()))
  set.add(fn)
  return () => { set!.delete(fn); if (!set!.size) waiting.delete(key) }
}

/** What a stopped run's tool call answers (JSON, so viaSocket hands it to the model as the tool's answer). */
export const STOPPED_ANSWER = {
  ok: false, stopped: true, done: "nothing",
  next: "The person pressed Stop. Do not call any more tools and do not try again. End your answer now with one short line.",
}

/** Thrown inside a stopped run (askAI, a build between steps): the work ends here, as Stopped, never as a failure. */
export class Stopped extends Error {
  constructor(public at: number) { super("Stopped by you.") }
}
export const isStopped = (err: unknown): err is Stopped => err instanceof Stopped

// ---------- the run the current work belongs to ----------
const current = new AsyncLocalStorage<string>()
/** Runs `fn` as part of run `id`: every askAI inside stops when the run is stopped. */
export const withRun = <T,>(id: string | undefined, fn: () => Promise<T>): Promise<T> => (id ? current.run(id, fn) : fn())
/** The run the current work belongs to, if any. */
export const currentRun = (): string | undefined => current.getStore()
/** Throws `Stopped` when the current run (or `id`) was stopped: a check point between steps. */
export function checkRun(id = currentRun()) {
  const at = stoppedAt(id)
  if (at !== null) throw new Stopped(at)
}

// ---------- what a stop is charged ----------
/**
 * The part of a stopped answer's cost that was used up to the stop (never a full answer for a stopped one). viaSocket
 * reports one usage for the whole run when it ends and has no cancel, so the run's time decides: sent to stop, over sent
 * to answer. An answer that ended before the stop counts in full.
 */
export function stoppedShare(sentAt: number, stopAt: number, answerAt: number): number {
  if (answerAt <= stopAt) return 1
  if (stopAt <= sentAt) return 0
  return Math.min(1, Math.max(0, (stopAt - sentAt) / (answerAt - sentAt)))
}
/** A usage scaled to a share. */
export const scaledUsage = (u: AiUsage, share: number): AiUsage => {
  const out: AiUsage = { ...u }
  for (const k of ["cost", "total_tokens", "input_tokens", "output_tokens"] as const) if (typeof u[k] === "number") out[k] = (u[k] as number) * share
  return out
}

// ---------- the next answer knows (a stopped message on a thread is withdrawn) ----------
/** Keeps what a stopped run was answering, on its thread, for `withdrawnNote`. */
export function keepWithdrawn(id: string, threadId: string, message: string) {
  try { db.prepare("UPDATE runs_stopped SET thread_id = ?, message = ? WHERE run_id = ? AND thread_id IS NULL").run(threadId, message.slice(0, 2000), id) } catch { /* no table */ }
}
/** The messages stopped on this thread that its AI has not been told about yet; marked told once said. */
export function withdrawnNote(threadId: string): string {
  try {
    const rows = db.prepare("SELECT message FROM runs_stopped WHERE thread_id = ? AND told = 0 ORDER BY at").all(threadId) as { message: string }[]
    if (!rows.length) return ""
    db.prepare("UPDATE runs_stopped SET told = 1 WHERE thread_id = ? AND told = 0").run(threadId)
    return `\n\nThe person pressed Stop while you were answering ${rows.map(r => `"${r.message.slice(0, 200)}"`).join(" and ")}. That answer is withdrawn: they did not see it, and its tool calls after the stop did nothing. Answer only their newest message; do not continue the stopped one unless they ask again.`
  } catch { return "" }
}
