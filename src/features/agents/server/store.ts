// The agents' own records: every agent of every kind, the plans Chief drafts, their runs and their versions.
// Instructions are not here: they live in Memory (each agent's harness); a version keeps a copy so Undo can restore them.
import { INBOX_MIGRATION } from "./harness/inbox"
import { randomUUID } from "node:crypto"
import { db } from "@/server/db"
import { chiefNote, deps } from "./deps"
import { cleanAskBefore } from "./harness/askbefore"
import { CHECK_GONE, checkStale, resetSkips } from "./harness/check"
import { cleanWake, nextRun, type Wake } from "./wake"
import { DEFAULT_MODEL, DRAFT_MODELS } from "./models"
import { kindOf } from "./kinds"
import { CUSTOM_MIGRATION, CUSTOM_STATE_MIGRATION } from "./harness/custom"
import { CALL_DAY_MIGRATION, WEBHOOK_KEY_MIGRATION, WEBHOOK_MIGRATION } from "./harness/webhook"
import { TRIAL_MIGRATION } from "./trials"
import { WAKE_DAY_MIGRATION } from "./harness/watch"
import { FILES_MIGRATION } from "./harness/files"

import { HANDOFF_MIGRATIONS } from "./harness/handoff"
export const MIGRATIONS = [
  `CREATE TABLE agents_agent (
    id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, face TEXT NOT NULL, job TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL, apps TEXT NOT NULL DEFAULT '[]', wake TEXT NOT NULL, next_run_at TEXT, config TEXT NOT NULL DEFAULT '{}',
    draft TEXT, build TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL, updated_at TEXT NOT NULL, last_run_at TEXT)`,
  `CREATE TABLE agents_draft (id TEXT PRIMARY KEY, kind TEXT NOT NULL, spec TEXT NOT NULL, chat TEXT, status TEXT NOT NULL, agent TEXT, created_at TEXT NOT NULL)`,
  `CREATE TABLE agents_run (id INTEGER PRIMARY KEY AUTOINCREMENT, agent TEXT NOT NULL, status TEXT NOT NULL, why TEXT NOT NULL, recap TEXT,
    waits TEXT NOT NULL DEFAULT '[]', started_at TEXT NOT NULL, ended_at TEXT);
   CREATE INDEX agents_run_agent ON agents_run (agent, id)`,
  `CREATE TABLE agents_version (id INTEGER PRIMARY KEY AUTOINCREMENT, agent TEXT NOT NULL, n INTEGER NOT NULL, what TEXT NOT NULL, by TEXT NOT NULL,
    snapshot TEXT NOT NULL, undone INTEGER NOT NULL DEFAULT 0, at TEXT NOT NULL);
   CREATE INDEX agents_version_agent ON agents_version (agent, n)`,
  `CREATE TABLE agents_message (id INTEGER PRIMARY KEY AUTOINCREMENT, agent TEXT NOT NULL, role TEXT NOT NULL, text TEXT NOT NULL, version INTEGER, at TEXT NOT NULL);
   CREATE INDEX agents_message_agent ON agents_message (agent, id)`,
  // what a run wrote (its summary, its answer), to read on its screen
  `ALTER TABLE agents_run ADD COLUMN output TEXT`,
  // the work item a run delivers, and how the person judged it
  `ALTER TABLE agents_run ADD COLUMN item TEXT; ALTER TABLE agents_run ADD COLUMN rating TEXT; ALTER TABLE agents_run ADD COLUMN rating_note TEXT`,
  // the app a crew member belongs to (Apps, D199); null for everyone else
  `ALTER TABLE agents_agent ADD COLUMN app TEXT`,
  // the model its AI calls use (server/models.ts); null: made before 13 Nov, runs on the earlier default
  `ALTER TABLE agents_agent ADD COLUMN model TEXT`,
  // a Needs you card shown under a message in its chat (the "fix it?" card an AI agent opens, D226)
  `ALTER TABLE agents_message ADD COLUMN need TEXT`,
  // what an AI agent already handled (ids from its apps), so its next run skips them without marking mail read;
  // and what a run covered ("Looked at 60 of 75 unread; 1 needs you; 59 need nothing: alerts, newsletters")
  `CREATE TABLE agents_handled (agent TEXT NOT NULL, item TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (agent, item)); ALTER TABLE agents_run ADD COLUMN covered TEXT`,
  // the harness (H1): every tool call of an AI agent's run (the trace), and what the run's AI calls used (tokens, cached, cost)
  `CREATE TABLE agents_step (run INTEGER NOT NULL, n INTEGER NOT NULL, tool TEXT NOT NULL, input TEXT NOT NULL, size INTEGER NOT NULL,
    ms INTEGER NOT NULL, ok INTEGER NOT NULL, at TEXT NOT NULL, PRIMARY KEY (run, n)); ALTER TABLE agents_run ADD COLUMN usage TEXT`,
  // the harness (H2): viaSocket's trigger subscription for an AI agent that wakes on something new in an app, and what its gate let pass
  `CREATE TABLE agents_watch (agent TEXT PRIMARY KEY, app TEXT NOT NULL, script TEXT, error TEXT, events INTEGER NOT NULL DEFAULT 0,
    skipped INTEGER NOT NULL DEFAULT 0, last_event_at TEXT, at TEXT NOT NULL)`,
  // the harness (H4): why a step failed, and an AI agent's recipe (the app actions its last good run took)
  `ALTER TABLE agents_step ADD COLUMN note TEXT; CREATE TABLE agents_recipe (agent TEXT PRIMARY KEY, steps TEXT NOT NULL, run INTEGER NOT NULL, at TEXT NOT NULL)`,
  // the harness (H5): custom tools Captain makes (the key sealed), and which agents may use each
  CUSTOM_MIGRATION,
  // this slot ran an ALTER on one builder's local database only (23d4112, never shipped); a no-op here keeps every database in step
  `SELECT 1`,
  CUSTOM_STATE_MIGRATION,
  // D284: an AI agent's own webhook address (a viaSocket flow)
  WEBHOOK_MIGRATION,
  WAKE_DAY_MIGRATION,
  WEBHOOK_KEY_MIGRATION,
  // D295: a task an agent's chat hands to Captain, shown as a button under its message
  `CREATE TABLE IF NOT EXISTS agents_handoff (message INTEGER PRIMARY KEY, task TEXT NOT NULL)`,
  // a run that did real work (RunResult.real): 1, 0, or NULL when its kind does not say (counted as before)
  `ALTER TABLE agents_run ADD COLUMN did_work INTEGER`,
  // stage 1: the durable inbox, the task ledger and follow-ups (harness/inbox.ts)
  INBOX_MIGRATION,
  // which Captain chat asked for a version (change_agent), so that chat can follow it up
  `CREATE TABLE IF NOT EXISTS agents_change_chat (agent TEXT NOT NULL, n INTEGER NOT NULL, chat TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (agent, n))`,
  // stage 2: the business facts an AI agent saw on its last run, so the next run hears what changed
  `CREATE TABLE IF NOT EXISTS agents_seen_fact (agent TEXT NOT NULL, path TEXT NOT NULL, text TEXT NOT NULL, PRIMARY KEY (agent, path))`,
  // stage 9: files in an AI agent's chat (harness/files.ts), and the chat message a task came from, so its run sees them
  FILES_MIGRATION,
  `ALTER TABLE agents_task ADD COLUMN message INTEGER`,
  // agents UI batch 3: a hand-off's state, and Captain's proposals in an agent's own chat
  ...HANDOFF_MIGRATIONS,
  // D387: an ongoing AI agent's state (the last good one and the one before it) and the outcomes it recorded, read through my_history
  `CREATE TABLE IF NOT EXISTS agents_state (agent TEXT PRIMARY KEY, body TEXT NOT NULL, prev TEXT NOT NULL DEFAULT '', run INTEGER, at TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS agents_outcome (id INTEGER PRIMARY KEY AUTOINCREMENT, agent TEXT NOT NULL, run INTEGER, text TEXT NOT NULL, at TEXT NOT NULL);
   CREATE INDEX IF NOT EXISTS agents_outcome_agent ON agents_outcome (agent, id)`,
  // agents v2 Slice C (9 Dec): a send's cross-run key on its step (`harness/sent.ts`), so a run the agent started never repeats it
  `ALTER TABLE agents_step ADD COLUMN sent TEXT; CREATE INDEX IF NOT EXISTS agents_step_sent ON agents_step (sent)`,
  // NEW MIGRATIONS GO HERE, AT THE END: each is tracked by its position (agents:<n>), so one inserted earlier is never run
  // on a workspace that already has the ones after it (manager's check of stage 2, 22 Nov). Tested in server/migrations.test.ts.
  // D417 (A3): calls a day to an AI agent's web address
  CALL_DAY_MIGRATION,
  // A2: the Tasks id behind a send held for the person, so a declined or failed one stops blocking its repeat
  `ALTER TABLE agents_step ADD COLUMN task INTEGER`,
  // A9: a Try it first's record (its card, steps and usage), kept by its plan so a restart and the trace route keep it
  TRIAL_MIGRATION,
]

/** building · live · paused · broken (a build or the last run failed in a way only a person fixes) */
export type Status = "building" | "live" | "paused" | "broken"
export type StepState = "todo" | "doing" | "done" | "needs" | "failed"
/** One line of the build, as the canvas shows it. `app`: an app to connect before it can go on. */
export type Step = { key: string; label: string; state: StepState; note?: string; app?: string; /** the app is connected, only for other agents: the person gives this one access */ grant?: { agent: string; name: string }; /** times the build was picked up again after it stopped (a restart) */ tries?: number }
export type Agent = {
  id: string; kind: string; name: string; face: string; job: string; status: Status; apps: string[]; wake: Wake; nextRunAt: string | null
  config: Record<string, unknown>; draft: string | null; build: Step[]; createdAt: string; updatedAt: string; lastRunAt: string | null
  /** The app it is a crew member of: it lives only inside that app, off every list. Null for everyone else. */
  app: string | null
  /** Its model's id (server/models.ts); null for agents made before models could be chosen. */
  model: string | null
}
/** What Chief proposes; the person's Build tap turns it into an agent. */
/** How it works, in Captain's short words for the plan card (agents UI, D309): where it looks, what it decides, and the
 *  things Captain chose for the person (shown "my choice"). Optional: the card falls back to the apps and the job. */
export type How = { looks?: string; decides?: string; mine?: string[] }
export type Spec = { how?: How; name: string; job: string; steps: string[]; apps: string[]; wake: Wake; instructions: string; asksFirst: string[]; config?: Record<string, unknown>; /** the model Captain picked (DRAFT_MODELS) */ model?: string; /** D387: its work continues from one run to the next (config.ongoing once built) */ ongoing?: boolean; /** custom tools to give it when it is built (H5) */ tools?: string[]; /** its own webhook address when it goes live */ webhook?: boolean; /** workspace documents (Memory paths) it may use from its first run (stage 3) */ documents?: string[]; /** set by Apps' draftFor: the built agent is that app's crew member */ app?: string }
export type Draft = { id: string; kind: string; spec: Spec; chat: string | null; status: "open" | "built" | "dropped"; agent: string | null; createdAt: string }
/** "stopped": a spending limit ended it (D214, Settings' capOf). Not a failure: Care leaves it, no item opens. */
export type RunStatus = "running" | "done" | "waits" | "failed" | "stopped"
/** What a run delivers to the person, in one template every kind fills: a title and summary it writes, and a body it
 *  chooses (short markdown and fenced widget blocks from the kit, drawn by Rich), or no body. */
export type WorkItem = { title: string; summary: string; body: string }
export type Rating = "useful" | "not_useful"
export type Wait = { taskId: number; title: string; needId: string | null; status: string }
export type Run = { id: number; agent: string; status: RunStatus; why: string; recap: string | null; output: string | null; covered?: string | null; item: WorkItem | null; rating: Rating | null; ratingNote: string | null; waits: Wait[]; startedAt: string; endedAt: string | null ; /** RunResult.real as recorded: false when it did no real work (a sample, nothing to do); null before it was kept */ real?: boolean | null }
export type Version = { id: number; agent: string; n: number; what: string; by: string; undone: boolean; at: string; snapshot: Snapshot }
/** Everything a version can bring back. */
export type Snapshot = { name: string; job: string; apps: string[]; wake: Wake; instructions: string; config: Record<string, unknown>; /** missing in versions kept before 13 Nov */ model?: string | null }

const now = () => new Date().toISOString()
const json = <T,>(s: string | null, d: T): T => { try { return s ? JSON.parse(s) as T : d } catch { return d } }

type AgentRow = { id: string; kind: string; name: string; face: string; job: string; status: Status; apps: string; wake: string; next_run_at: string | null; config: string; draft: string | null; build: string; created_at: string; updated_at: string; last_run_at: string | null; app: string | null; model: string | null }
const agentOf = (r: AgentRow): Agent => ({
  id: r.id, kind: r.kind, name: r.name, face: r.face, job: r.job, status: r.status, apps: json(r.apps, []), wake: json(r.wake, { type: "manual" }),
  nextRunAt: r.next_run_at, config: json(r.config, {}), draft: r.draft, build: json(r.build, []), createdAt: r.created_at, updatedAt: r.updated_at, lastRunAt: r.last_run_at, app: r.app ?? null, model: r.model ?? null,
})
export const getAgent = (id: string) => { const r = db.prepare("SELECT * FROM agents_agent WHERE id = ?").get(id) as AgentRow | undefined; return r && agentOf(r) }
export const allAgents = () => (db.prepare("SELECT * FROM agents_agent ORDER BY created_at").all() as AgentRow[]).map(agentOf)
/** The agents people see in lists, the sidebar, Home and Chief's list: not an app's crew members. */
export const listedAgents = () => allAgents().filter(a => !a.app)
export const agentsOfApp = (app: string) => allAgents().filter(a => a.app === app)

export function createAgent(a: { kind: string; name: string; face: string; job: string; apps: string[]; wake: Wake; config?: Record<string, unknown>; draft?: string; build: Step[]; app?: string | null; model?: string }) {
  const id = `agent-${randomUUID().replace(/-/g, "").slice(0, 12)}`, at = now()
  db.prepare("INSERT INTO agents_agent (id, kind, name, face, job, status, apps, wake, config, draft, build, created_at, updated_at, app, model) VALUES (?, ?, ?, ?, ?, 'building', ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(id, a.kind, a.name, a.face, a.job, JSON.stringify(a.apps), JSON.stringify(a.wake), JSON.stringify(a.config ?? {}), a.draft ?? null, JSON.stringify(a.build), at, at, a.app ?? null, a.model ?? DEFAULT_MODEL)
  return getAgent(id)!
}
export function setStatus(id: string, status: Status) {
  const a = getAgent(id)
  if (!a) return
  // live: the timer picks it up at its next time; any other status: it does not wake
  db.prepare("UPDATE agents_agent SET status = ?, next_run_at = ?, updated_at = ? WHERE id = ?").run(status, status === "live" ? nextRun(a.wake) : null, now(), id)
}
export const setBuild = (id: string, build: Step[]) => db.prepare("UPDATE agents_agent SET build = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(build), now(), id)
export const setNext = (id: string, at: string | null, ran?: string) =>
  db.prepare(`UPDATE agents_agent SET next_run_at = ?${ran ? ", last_run_at = ?" : ""} WHERE id = ?`).run(...(ran ? [at, ran, id] : [at, id]))
/** Recomputes the next time of every live agent with a schedule (after the workspace's zone changed), except those in
 *  `skip` (running: their run sets it when it ends). Returns how many moved. */
export function rescheduleAll(skip: Set<string>): number {
  let n = 0
  for (const a of allAgents()) {
    if (a.status !== "live" || a.wake.type !== "schedule" || skip.has(a.id)) continue // a watch does not depend on the zone
    const next = nextRun(a.wake)
    if (next !== a.nextRunAt) { setNext(a.id, next); n++ }
  }
  return n
}
/** Agents whose time has come, claimed one at a time so two ticks never run one twice. */
export function claimDue(at = now()): Agent[] {
  const due = (db.prepare("SELECT id, kind, wake FROM agents_agent WHERE status = 'live' AND next_run_at IS NOT NULL AND next_run_at <= ?").all(at) as { id: string; kind: string; wake: string }[])
    .filter(d => !kindOf(d.kind)?.ownTimer) // its own timer (viaSocket) wakes it
  return due.filter(d => db.prepare("UPDATE agents_agent SET next_run_at = ? WHERE id = ? AND next_run_at <= ?").run(nextRun(json(d.wake, { type: "manual" })), d.id, at).changes === 1).map(d => getAgent(d.id)!)
}
export function deleteAgent(id: string) {
  db.prepare("DELETE FROM agents_step WHERE run IN (SELECT id FROM agents_run WHERE agent = ?)").run(id)
  db.prepare("DELETE FROM agents_handoff WHERE message IN (SELECT id FROM agents_message WHERE agent = ?)").run(id)
  for (const t of ["agents_run", "agents_version", "agents_message", "agents_handled", "agents_watch", "agents_recipe", "agents_tool_use", "agents_webhook", "agents_wake_day", "agents_webhook_key", "agents_change_chat", "agents_seen_fact", "agents_state", "agents_outcome"]) db.prepare(`DELETE FROM ${t} WHERE agent = ?`).run(id)
  db.prepare("DELETE FROM agents_wake_day WHERE agent = ?").run(`call:${id}`) // its web address's daily count
  db.prepare("DELETE FROM agents_recipe WHERE substr(agent, 1, ?) = ?").run(id.length + 1, `${id}:`) // a duty's recipes (`<agent>:<recipe>`)
  db.prepare("DELETE FROM agents_agent WHERE id = ?").run(id)
}

// ---------- plans ----------
type DraftRow = { id: string; kind: string; spec: string; chat: string | null; status: Draft["status"]; agent: string | null; created_at: string }
const draftOf = (r: DraftRow): Draft => ({ id: r.id, kind: r.kind, spec: json(r.spec, {} as Spec), chat: r.chat, status: r.status, agent: r.agent, createdAt: r.created_at })
export const getDraft = (id: string) => { const r = db.prepare("SELECT * FROM agents_draft WHERE id = ?").get(id) as DraftRow | undefined; return r && draftOf(r) }
export const newDraftId = () => `draft-${randomUUID().replace(/-/g, "").slice(0, 12)}`
export function saveDraft(kind: string, spec: Spec, chat: string | null, replaces?: string, id = newDraftId()) {
  // a revised plan replaces the open one it changes; the old card then reads "Replaced by a newer plan"
  if (replaces) dropDraft(replaces)
  db.prepare("INSERT INTO agents_draft VALUES (?, ?, ?, ?, 'open', NULL, ?)").run(id, kind, JSON.stringify(spec), chat, now())
  return id
}
/** A plan's spec, worked out after it was saved (a kind's `live` plan, once ready). Only while it is open. */
export const updateDraftSpec = (id: string, spec: Spec) => db.prepare("UPDATE agents_draft SET spec = ? WHERE id = ? AND status = 'open'").run(JSON.stringify(spec), id).changes === 1
/** Open → built, once: two taps never build twice. */
/** The plans of one chat, oldest first (at most 10). */
/** The latest plan an agent was built from, or null. */
export const draftOfAgent = (agent: string) => (db.prepare("SELECT id FROM agents_draft WHERE agent = ? ORDER BY created_at DESC LIMIT 1").get(agent) as { id: string } | undefined)?.id ?? null
/** The Captain chat an agent was drafted in (its latest plan), for "Open the chat" on its page. */
export const chatOfAgent = (agent: string) => (db.prepare("SELECT chat FROM agents_draft WHERE agent = ? AND chat IS NOT NULL ORDER BY created_at DESC LIMIT 1").get(agent) as { chat: string } | undefined)?.chat ?? null
export const draftsOfChat = (chat: string) => (db.prepare("SELECT * FROM (SELECT * FROM agents_draft WHERE chat = ? ORDER BY created_at DESC LIMIT 10) ORDER BY created_at").all(chat) as DraftRow[]).map(draftOf)
/** A build the person stopped: its plan is open again, as it was before Build it (Stop, D231). */
export const reopenDraft = (id: string) => db.prepare("UPDATE agents_draft SET status = 'open', agent = NULL WHERE id = ? AND status = 'built'").run(id).changes === 1
export const claimDraft = (id: string, agent: string) => db.prepare("UPDATE agents_draft SET status = 'built', agent = ? WHERE id = ? AND status = 'open'").run(agent, id).changes === 1

/** Cleans what Chief sends to draft_agent into a plan; a string says what is wrong, for Chief to fix. */
export function cleanSpec(b: Record<string, unknown>): Spec | string {
  const str = (k: string, max: number) => (typeof b[k] === "string" ? (b[k] as string).trim().slice(0, max) : "")
  // arrays, or text: lines or "|" between items (days and apps also take commas)
  const list = (k: string, sep = /\n|\|/) => (Array.isArray(b[k]) ? (b[k] as unknown[]) : typeof b[k] === "string" ? String(b[k]).split(sep) : []).map(x => String(x).trim()).filter(Boolean).slice(0, 12)
  const words = (k: string) => list(k, /\n|\||,/)
  const name = str("name", 40), job = str("job", 160), instructions = str("instructions", 6000)
  if (!name) return "name is needed: two or three words, like Morning mail"
  if (!job) return "job is needed: one line on what it does"
  if (!instructions) return "instructions are needed: its job, how it does it, its tone, written to the agent"
  // an AI agent that starts on what is new in an app (draft_agent sets watch to that app's slug) checks every few minutes
  const wake = (typeof b.watch === "string" && b.watch ? cleanWake({ type: "watch", app: b.watch })
    : b.watch && typeof b.watch === "object" ? cleanWake({ type: "watch", ...(b.watch as object) }) : null) // stage 6: { app, event, fields, word }
    ?? cleanWake({ type: "schedule", days: words("days"), time: str("time", 5) }) ?? (b.time || words("days").length ? null : { type: "manual" as const })
  if (!wake) return 'days and time must be a real schedule: days like ["mon","tue","wed","thu","fri"], time like "09:00" (24 hours)'
  const model = DRAFT_MODELS.includes(str("model", 40)) ? str("model", 40) : undefined
  // D300: what the person asked an OK before, though D268 would let an AI agent do it alone ("sends", "changes", "both")
  const askBefore = cleanAskBefore(b.ask_before)
  // agents UI: How it works in a few words each; never long, never required
  const short = (k: string) => str(k, 100).replace(/[\r\n]+/g, " ").trim()
  const mine = list("mine").map(x => x.replace(/[\r\n]+/g, " ").trim().slice(0, 80)).filter(Boolean).slice(0, 3)
  const how = short("looks") || short("decides") || mine.length ? { ...(short("looks") ? { looks: short("looks") } : {}), ...(short("decides") ? { decides: short("decides") } : {}), ...(mine.length ? { mine } : {}) } : undefined
  const tools = words("tools").map(t => t.toLowerCase().replace(/[^a-z0-9_-]+/g, "_")).filter(Boolean).slice(0, 8)
  const webhook = b.webhook === true || b.webhook === "true"
  const ongoing = b.ongoing === true || b.ongoing === "true"
  const documents = list("documents").filter(d => /^docs\/[a-z0-9._/-]{1,200}$/.test(d)).slice(0, 8) // paths, checked by draft_agent first (P70)
  return { name, job, instructions, wake, steps: list("steps"), apps: [...new Set(words("apps").map(a => a.toLowerCase()))], asksFirst: list("asks_first"), ...(askBefore.length ? { config: { askBefore } } : {}), ...(how ? { how } : {}), ...(model ? { model } : {}), ...(tools.length ? { tools } : {}), ...(webhook ? { webhook } : {}), ...(ongoing ? { ongoing } : {}), ...(documents.length ? { documents } : {}) }
}

// ---------- runs ----------
type RunRow = { id: number; agent: string; status: RunStatus; why: string; recap: string | null; output: string | null; covered?: string | null; item: string | null; rating: Rating | null; rating_note: string | null; waits: string; started_at: string; ended_at: string | null; did_work?: number | null }
const runOf = (r: RunRow): Run => ({ id: r.id, agent: r.agent, status: r.status, why: r.why, recap: r.recap, output: r.output, covered: r.covered ?? null, item: json(r.item, null), rating: r.rating, ratingNote: r.rating_note, waits: json(r.waits, []), startedAt: r.started_at, endedAt: r.ended_at, real: r.did_work == null ? null : !!r.did_work })
/** Every run started or ended after a time, any agent, oldest first (Care reads what happened). */
export const runsSince = (iso: string, limit = 500) => (db.prepare("SELECT * FROM agents_run WHERE started_at > ? OR ended_at > ? ORDER BY id LIMIT ?").all(iso, iso, limit) as RunRow[]).map(runOf)
export const runsOf = (agent: string, limit = 50) => (db.prepare("SELECT * FROM agents_run WHERE agent = ? ORDER BY id DESC LIMIT ?").all(agent, limit) as RunRow[]).map(runOf)
export const getRun = (id: number) => { const r = db.prepare("SELECT * FROM agents_run WHERE id = ?").get(id) as RunRow | undefined; return r && runOf(r) }
/** Whether a finished run counts as real work for first-run numbers: done, and not marked `real: false` by its kind
 *  (a run that touched nothing, or ran on a sample). A kind that does not say counts as before. */
export const isReal = (r: { status: RunStatus; real?: boolean }) => r.status === "done" && r.real !== false
/** How many runs of any agent did real work (analytics: the first one is the workspace's activation). */
export const realRuns = () => (db.prepare("SELECT COUNT(*) AS n FROM agents_run WHERE status = 'done' AND (did_work IS NULL OR did_work = 1)").get() as { n: number }).n
export const startRun = (agent: string, why: string, at = now()) => Number(db.prepare("INSERT INTO agents_run (agent, status, why, started_at) VALUES (?, 'running', ?, ?)").run(agent, why, at).lastInsertRowid)
export const endRun = (id: number, r: { status: RunStatus; recap: string; output?: string; waits?: Run["waits"]; real?: boolean }) =>
  db.prepare("UPDATE agents_run SET status = ?, recap = ?, output = ?, waits = ?, ended_at = ?, did_work = ? WHERE id = ?").run(r.status, r.recap, r.output?.slice(0, 20_000) ?? null, JSON.stringify(r.waits ?? []), now(), r.real === undefined ? null : r.real ? 1 : 0, id)
/** Puts a run's work item on it (any kind posts it the same way, through postWorkItem in server.ts). */
export const setItem = (id: number, item: WorkItem) =>
  db.prepare("UPDATE agents_run SET item = ? WHERE id = ?").run(JSON.stringify({ title: item.title.slice(0, 120), summary: item.summary.slice(0, 600), body: item.body.slice(0, 20_000) }), id)
export const rate = (id: number, rating: Rating, note: string | null) =>
  db.prepare("UPDATE agents_run SET rating = ?, rating_note = ? WHERE id = ?").run(rating, note, id).changes === 1
/** Its record, for its instructions before a run: the last items and how the person judged them. */
export function record(agent: string) {
  const rows = runsOf(agent, 10).filter(r => r.item)
  if (!rows.length) return ""
  const rated = rows.filter(r => r.rating), good = rated.filter(r => r.rating === "useful").length
  return [`Of your last ${rows.length} work items the person judged ${rated.length}: ${good} useful, ${rated.length - good} not useful.`,
    ...rows.map(r => `- ${r.startedAt.slice(0, 10)} "${r.item!.title}": ${r.rating === "useful" ? "useful" : r.rating === "not_useful" ? `not useful${r.ratingNote ? ` (${r.ratingNote})` : ""}` : "not judged yet"}`)].join("\n")
}
/** A kind's later word on a run it recorded (Automations, P43: its step found nothing, then its AI agent found something):
 *  new status and recap, and a new end time so Care's watch reads it again.
 *  `real` (RunResult.real) is written when given; left out, what the run had stays. */
export const amendRun = (id: number, r: { status: RunStatus; recap: string; real?: boolean }) =>
  db.prepare("UPDATE agents_run SET status = ?, recap = ?, ended_at = ?, did_work = CASE WHEN ? IS NULL THEN did_work ELSE ? END WHERE id = ? AND status <> 'running'")
    .run(r.status, r.recap.slice(0, 600), now(), r.real === undefined ? null : 1, r.real === undefined ? null : r.real ? 1 : 0, id).changes === 1
export const setWaits = (id: number, status: RunStatus, waits: Run["waits"]) => db.prepare("UPDATE agents_run SET status = ?, waits = ? WHERE id = ?").run(status, JSON.stringify(waits), id)
/** Runs left "running" by a restart (runs live in this process) are marked failed. `live`: the agents running now. */
export function failOrphans(live: Set<string>) {
  const stuck = db.prepare("SELECT id, agent FROM agents_run WHERE status = 'running'").all() as { id: number; agent: string }[]
  for (const r of stuck) if (!live.has(r.agent)) db.prepare("UPDATE agents_run SET status = 'failed', recap = 'Stopped before it finished: the app restarted. It runs again at its next time.', ended_at = ? WHERE id = ? AND status = 'running'").run(now(), r.id)
}

// ---------- versions: every change leaves one, the latest can be undone ----------
type VersionRow = { id: number; agent: string; n: number; what: string; by: string; snapshot: string; undone: number; at: string }
const versionOf = (r: VersionRow): Version => ({ id: r.id, agent: r.agent, n: r.n, what: r.what, by: r.by, undone: !!r.undone, at: r.at, snapshot: json(r.snapshot, {} as Snapshot) })
/** Every agent's versions since a time, without snapshots, oldest first (Captain's Elsewhere, step 6: one small read per call). */
export const versionsSince = (iso: string, limit = 200) =>
  db.prepare("SELECT id, agent, n, what, by, undone, at FROM agents_version WHERE at >= ? ORDER BY id DESC LIMIT ?").all(iso, limit) as { id: number; agent: string; n: number; what: string; by: string; undone: number; at: string }[]
export const versionsOf = (agent: string) => (db.prepare("SELECT * FROM agents_version WHERE agent = ? ORDER BY n DESC").all(agent) as VersionRow[]).map(versionOf)

async function snapshot(a: Agent): Promise<Snapshot> {
  const m = (await deps()).memory
  return { name: a.name, job: a.job, apps: a.apps, wake: a.wake, config: a.config, model: a.model, instructions: m ? await m.instructions(a.id).catch(() => "") : "" }
}
function addVersion(agent: string, what: string, by: string, snap: Snapshot) {
  const n = ((db.prepare("SELECT MAX(n) AS n FROM agents_version WHERE agent = ?").get(agent) as { n: number | null }).n ?? 0) + 1
  db.prepare("INSERT INTO agents_version (agent, n, what, by, snapshot, at) VALUES (?, ?, ?, ?, ?, ?)").run(agent, n, what.slice(0, 200), by, JSON.stringify(snap), now())
  return n
}
/** A kind folds what it worked out after a change (an automation's re-planned steps) into that change's version instead of a
 *  second one (automations round, 22 Nov: one chat change wrote two versions, both "Steps changed"). Only the latest version
 *  that is not undone; its snapshot becomes the agent as it is now, so Undo goes back to before the whole change. `what` is
 *  added to its words; `patch.config` (the kind's new config) is saved on the agent first. Answers the version, or why not
 *  (then make a version of your own). */
export async function amendVersion(agent: string, n: number, what?: string, patch?: { config?: Record<string, unknown>; apps?: string[]; job?: string }): Promise<number | string> {
  if (!getAgent(agent)) return "no such agent"
  const latest = versionsOf(agent).find(v => !v.undone)
  if (!latest || latest.n !== n) return `version ${n} is not the latest; make a new version`
  // the kind's worked-out config (an automation's re-planned steps) goes on the agent first, with no onChange and no new version
  if (patch?.config && typeof patch.config === "object") db.prepare("UPDATE agents_agent SET config = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(patch.config), now(), agent)
  // and the apps and job it now works with (P189, 9 Dec: after "Remove Slack" an automation's apps and job stayed the old
  // ones, so Connections and its page still showed Slack)
  if (Array.isArray(patch?.apps) && patch.apps.length) { db.prepare("UPDATE agents_agent SET apps = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(patch.apps), now(), agent); relabelApps(agent, patch.apps) }
  if (typeof patch?.job === "string" && patch.job.trim()) db.prepare("UPDATE agents_agent SET job = ?, updated_at = ? WHERE id = ?").run(patch.job.trim().slice(0, 160), now(), agent)
  const a = getAgent(agent)!
  const words = what?.trim() && !latest.what.includes(what.trim()) ? `${latest.what}. ${what.trim()}`.slice(0, 200) : latest.what
  db.prepare("UPDATE agents_version SET snapshot = ?, what = ? WHERE agent = ? AND n = ?").run(JSON.stringify(await snapshot(a)), words, agent, n)
  // the chat this change came from hears that it landed (stage 10, noteInChat): the chat id is the one kept from the change's
  // x-50agents-chat header (keepChangeChat), never the model's; a missing Captain or a failed note never fails the amend
  const chat = (db.prepare("SELECT chat FROM agents_change_chat WHERE agent = ? AND n = ?").get(agent, n) as { chat: string } | undefined)?.chat
  if (chat && what?.trim()) {
    try { (await chiefNote())?.noteInChat?.(chat, `${a.name}: ${what.trim()}. Version ${n} is live.`, { link: `/agents/${agent}` }) } catch { /* the note is a courtesy */ }
  }
  return n
}
/** The first version, when the build has written its instructions. */
export const firstVersion = async (a: Agent, by: string, what = "Built from the plan") => addVersion(a.id, what, by, await snapshot(a))

export type Patch = Partial<Pick<Snapshot, "name" | "job" | "apps" | "wake" | "instructions" | "config">> & { model?: string }
/** A build that is writing right now (not parked on a Connect or a failed step): a change then would be written over by it,
 *  or land before "Built from the plan" (P189, 9 Dec). A build parked on Connect takes changes ("Remove Slack" while it
 *  waits on Slack is how the person gets unstuck). */
export const buildBusy = (a: Pick<Agent, "status" | "build">) => a.status === "building" && a.build.some(s => s.state === "doing" || s.state === "todo") && !a.build.some(s => s.state === "needs" || s.state === "failed")
/** App slugs in plain words ("google-sheets" is Google Sheets), for build labels and checks. */
export const appWords = (slugs: string[]) => slugs.map(x => x.replace(/[-_]/g, " ").replace(/\b\w/g, c => c.toUpperCase())).join(", ")
/** A change of apps keeps the build's "Checking …" line true (P189, 9 Dec: "Remove Slack" left "Checking Google Sheets,
 *  Gmail, Slack" on its page, so the build looked like it went back to Slack). */
export function relabelApps(id: string, apps: string[]) {
  const a = getAgent(id)
  if (!a?.build?.some(s => s.key === "apps")) return
  setBuild(id, a.build.map(s => s.key === "apps" ? { ...s, label: apps.length ? `Checking ${appWords(apps)}` : "No apps needed" } : s))
}
/** The removed apps its job line still names (P189): a change that takes an app away must bring a job line without it. */
export function staleJob(job: string, before: string[], after: string[]): string[] {
  const gone = before.filter(x => !after.includes(x))
  return gone.filter(slug => [appWords([slug]), slug].some(n => new RegExp(`(^|[^a-z0-9])${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`, "i").test(job))).map(x => appWords([x]))
}
/** The job line without the removed apps' own words (P189, A7 10 Dec). An app named inside a list with other things ("Posts Slack
 *  and Gmail digests", "Slack, Gmail and Sheets") loses only its own name and the joiner next to it ("Posts Gmail digests"),
 *  never the whole clause. A clause the app is the point of ("Reads customers in Google Sheets, emails each one and posts a
 *  summary in Slack" without Slack: "Reads customers in Google Sheets, emails each one") is dropped as before. A joiner is a list
 *  joiner (and not the start of a new clause) when the word across it starts with a capital letter, as an app's name does. Null
 *  when nothing is left or nothing changed, so the old line stays. */
export function jobWithout(job: string, names: string[]): string | null {
  const esc = (n: string) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  let line = job.trim()
  const JOIN = String.raw`(?:\s*,\s*(?:and\s+)?|\s+and\s+|\s*&\s*)`
  const right = new RegExp(`^${JOIN}(?=[A-Z0-9])`), left = new RegExp(`(?<=[A-Z][A-Za-z0-9.]*)${JOIN}$`)
  for (const n of names.filter(x => x.trim())) {
    for (let again = true, guard = 0; again && guard < 8; guard++) {
      again = false
      for (const m of line.matchAll(new RegExp(`(?<![A-Za-z0-9])${esc(n.trim())}(?![A-Za-z0-9])`, "gi"))) {
        const head = line.slice(0, m.index), tail = line.slice(m.index + m[0].length)
        const r = tail.match(right), l = head.match(left)
        // in the middle of a list the joiner before it goes, so "Gmail, Slack and Sheets" keeps its "and"
        if (l) line = head.slice(0, head.length - l[0].length) + tail
        else if (r) line = head + tail.slice(r[0].length)
        else continue
        line = line.replace(/\s{2,}/g, " ").trim(); again = true; break
      }
    }
  }
  // what still names one: its clause goes, as before
  const parts = line.split(/(,\s*|;\s*|\s+and\s+)/i)
  const has = (t: string) => names.some(n => n.trim() && t.toLowerCase().includes(n.toLowerCase()))
  const kept: string[] = []
  for (let i = 0; i < parts.length; i += 2) if (parts[i]?.trim() && !has(parts[i])) kept.push(...(kept.length ? [parts[i - 1] ?? ", ", parts[i]] : [parts[i]]))
  const out = kept.join("").replace(/[\s,;]+$/, "").trim()
  return out && out !== job.trim() ? out.charAt(0).toUpperCase() + out.slice(1) : null
}
/** The one way an agent changes: applies the patch, then keeps a version of the result. Returns the version number. */
export type ChangedBy = "you" | "chief" | "agent" | "care"
export async function change(id: string, patch: Patch, by: ChangedBy, what: string, o: { chat?: string | null } = {}): Promise<number> {
  const a = getAgent(id)
  if (!a) throw new Error("no such agent")
  const m = (await deps()).memory
  // A12: whether the instructions really change (a patch that repeats them, as Undo's does, changes nothing); a failed read counts as changed
  const instructionsChanged = patch.instructions !== undefined && (!m || await m.instructions(id).then(x => x !== patch.instructions, () => true))
  // the kind may refuse (a throw cancels the whole change) or rebuild what it runs on, returning its new config
  // `instructions` only when they change (an automation's steps are its instructions in plain words)
  const draft = { ...a, ...Object.fromEntries(Object.entries(patch).filter(([k, v]) => k !== "instructions" && v !== undefined)), instructions: patch.instructions } as Agent & { instructions?: string }
  // the version this change will be, for the kind to amend later (amendVersion refuses if another change came first)
  const version = ((db.prepare("SELECT MAX(n) AS n FROM agents_version WHERE agent = ?").get(id) as { n: number | null }).n ?? 0) + 1
  const back = await kindOf(a.kind)?.onChange?.(a, draft, { by, chat: o.chat ?? null, version })
  // the kind may say what changed in its steps (an automation, P43): it goes in the version's words, not in the config
  const { changed, ...config } = (back ?? {}) as Record<string, unknown> & { changed?: unknown }
  if (typeof changed === "string" && changed.trim()) what = `${what}. ${changed.trim()}`.slice(0, 600)
  if (back) patch = { ...patch, config }
  if (patch.instructions !== undefined) {
    if (!m) throw new Error("Memory is not in this copy, so instructions cannot change")
    await m.setInstructions(id, patch.instructions, by === "you" ? "person" : by === "agent" ? "agent" : "chief") // Memory knows chief, person, agent: Care writes as chief
  }
  // A10 (6B13): the row is read again after the awaits above, so a change that landed meanwhile keeps its fields; only this
  // patch's own fields are written over it (no await between this read and the write)
  const cur = getAgent(id)
  if (!cur) throw new Error("no such agent")
  const next = { ...cur, ...Object.fromEntries(Object.entries(patch).filter(([k, v]) => k !== "instructions" && v !== undefined)) } as Agent
  // A12: a quick check was written for the apps, job and instructions it was planned with; a change to any of them removes it
  // (a patch whose config brings back a different check, Undo's, is left as given)
  const restored = !!patch.config?.check && JSON.stringify(patch.config.check) !== JSON.stringify(cur.config.check)
  if (cur.config.check && !restored && checkStale(cur, next, instructionsChanged)) {
    const { check: _gone, ...rest } = next.config
    next.config = rest
    resetSkips(id)
    what = `${what.replace(/[.\s]+$/, "")}. ${CHECK_GONE}`.slice(0, 600)
  }
  db.prepare("UPDATE agents_agent SET name = ?, job = ?, apps = ?, wake = ?, config = ?, model = ?, next_run_at = ?, updated_at = ? WHERE id = ?")
    .run(next.name, next.job, JSON.stringify(next.apps), JSON.stringify(next.wake), JSON.stringify(next.config), next.model ?? null, next.status === "live" ? nextRun(next.wake) : null, now(), id)
  if (patch.apps) relabelApps(id, next.apps)
  return addVersion(id, what, by, await snapshot(getAgent(id)!))
}
/** Undo the latest version: brings back the one before it, as a new version. Only the latest can be undone. */
/** The version Undo of version n would bring back (A4 review: the route checks what it changes before it runs), or why not. */
export function undoTarget(id: string, n: number): { latest: Version; target: Version; redo: boolean } | string {
  const [latest, ...older] = versionsOf(id).filter(v => !v.undone)
  if (!latest || latest.n !== n) return "Only the latest change can be undone."
  // undoing an undo brings back the change it took away; otherwise the version before the latest comes back
  const redo = /^Undid version (\d+)/.exec(latest.what), target = redo ? versionsOf(id).find(v => v.n === Number(redo[1])) : older[0]
  if (!target) return "This is how it was built; there is nothing before it."
  return { latest, target, redo: !!redo }
}
export async function undo(id: string, n: number): Promise<number | string> {
  const t = undoTarget(id, n)
  if (typeof t === "string") return t
  const { latest, target } = t, redo = t.redo
  db.prepare("UPDATE agents_version SET undone = 1 WHERE agent = ? AND n = ?").run(id, n)
  if (redo) db.prepare("UPDATE agents_version SET undone = 0 WHERE agent = ? AND n = ?").run(id, target.n)
  const s = target.snapshot
  const back = await change(id, { name: s.name, job: s.job, apps: s.apps, wake: s.wake, config: s.config, ...(s.model ? { model: s.model } : {}), ...(s.instructions ? { instructions: s.instructions } : {}) }, "you",
    redo ? `Brought back version ${target.n}: ${target.what}` : `Undid version ${n}: ${latest.what}`)
  return back
}

// ---------- its chat, kept here so version cards and runs sit in it in order ----------
export type Message = { id: number; role: "you" | "agent"; text: string; version: number | null; need: string | null; at: string; handoff?: string | null; handoffState?: string | null }
export const messagesOf = (agent: string, limit = 100) =>
  (db.prepare("SELECT m.id, m.role, m.text, m.version, m.need, m.at, CASE WHEN h.patch IS NULL THEN h.task END AS handoff, CASE WHEN h.patch IS NULL THEN h.state END AS handoffState FROM agents_message m LEFT JOIN agents_handoff h ON h.message = m.id WHERE m.agent = ? ORDER BY m.id DESC LIMIT ?").all(agent, limit) as Message[]).reverse()
/** A task its chat hands to Captain. */
/** `asking`: Captain is being asked here; `old`: a button that opens a Captain chat with the task (something new). */
export const setHandoff = (message: number, task: string, state: "asking" | "old" = "asking") => db.prepare("INSERT OR REPLACE INTO agents_handoff (message, task, state) VALUES (?, ?, ?)").run(message, task, state)
/** A message the person stopped leaves the chat (Stop, D231). */
export const removeMessage = (id: number) => db.prepare("DELETE FROM agents_message WHERE id = ?").run(id)
export const addMessage = (agent: string, role: Message["role"], text: string, version: number | null = null, need: string | null = null) =>
  db.prepare("INSERT INTO agents_message (agent, role, text, version, need, at) VALUES (?, ?, ?, ?, ?, ?)").run(agent, role, text, version, need, now())

/** The person drops a plan they will not build (or a newer plan replaces it). Only an open plan; true when it was. */
export const dropDraft = (id: string) => db.prepare("UPDATE agents_draft SET status = 'dropped' WHERE id = ? AND status = 'open'").run(id).changes === 1

/** What an AI agent handled in a run: ids from its apps, kept so the next run skips them. At most 2,000 per agent, newest kept. */
export function addHandled(agent: string, items: string[], at = now()) {
  const put = db.prepare("INSERT OR IGNORE INTO agents_handled (agent, item, at) VALUES (?, ?, ?)")
  for (const i of items.map(x => x.trim()).filter(x => x && x.length <= 200).slice(0, 100)) put.run(agent, i, at)
  db.prepare("DELETE FROM agents_handled WHERE agent = ? AND item NOT IN (SELECT item FROM agents_handled WHERE agent = ? ORDER BY at DESC LIMIT 2000)").run(agent, agent)
}
/** The ids it handled, newest first. */
export const handledOf = (agent: string, limit = 300) => (db.prepare("SELECT item FROM agents_handled WHERE agent = ? ORDER BY at DESC LIMIT ?").all(agent, limit) as { item: string }[]).map(r => r.item)
/** What a run covered, in one line. */
export const setCovered = (run: number, covered: string) => db.prepare("UPDATE agents_run SET covered = ? WHERE id = ?").run(covered.slice(0, 300), run)

/** A custom tool's last test (H5). */
export const markToolTested = (id: string, result: string) => db.prepare("UPDATE agents_tool SET tested_at = ?, test_result = ? WHERE id = ?").run(new Date().toISOString(), result.slice(0, 200), id)

/** The versions a Captain chat asked for (change_agent), newest last, so that chat's "This chat so far" can follow them up. */
export const changesOfChat = (chat: string, limit = 20) =>
  (db.prepare(`SELECT c.agent, c.n, c.at, a.name, v.what, v.undone FROM agents_change_chat c JOIN agents_agent a ON a.id = c.agent
    LEFT JOIN agents_version v ON v.agent = c.agent AND v.n = c.n WHERE c.chat = ? ORDER BY c.at DESC LIMIT ?`).all(chat, limit) as { agent: string; n: number; at: string; name: string; what: string | null; undone: number | null }[])
    .reverse().map(r => ({ agent: r.agent, name: r.name, version: r.n, what: r.what ?? "", undone: !!r.undone, at: r.at, screen: `/agents/${r.agent}` }))
export const keepChangeChat = (agent: string, n: number, chat: string) =>
  db.prepare("INSERT OR REPLACE INTO agents_change_chat (agent, n, chat, at) VALUES (?, ?, ?, ?)").run(agent, n, chat, now())

/** Stage 2: what changed in the business facts since this agent's last run (new, changed, gone), then remembers the facts now.
 *  The first time it saw nothing, so nothing is "new". */
export function factChanges(agent: string, now: { path: string; text: string }[]): string[] {
  const before = new Map((db.prepare("SELECT path, text FROM agents_seen_fact WHERE agent = ?").all(agent) as { path: string; text: string }[]).map(r => [r.path, r.text]))
  const out: string[] = []
  if (before.size) {
    const seen = new Set<string>()
    for (const f of now) {
      seen.add(f.path)
      const was = before.get(f.path)
      if (was === undefined) out.push(`New: ${f.text}`)
      else if (was !== f.text) out.push(`Changed: ${f.text} (was: ${was})`)
    }
    for (const [p, t] of before) if (!seen.has(p)) out.push(`No longer true: ${t}`)
  }
  // one transaction (stage 2b review, 22 Nov): up to 500 writes as one commit, not one disk sync each on the event loop,
  // which a slower disk turns into a server stall on every AI agent run
  db.exec("BEGIN")
  try {
    db.prepare("DELETE FROM agents_seen_fact WHERE agent = ?").run(agent)
    const put = db.prepare("INSERT OR REPLACE INTO agents_seen_fact (agent, path, text) VALUES (?, ?, ?)")
    for (const f of now.slice(0, 500)) put.run(agent, f.path, f.text.slice(0, 600))
    db.exec("COMMIT")
  } catch (err) { db.exec("ROLLBACK"); throw err }
  return out.slice(0, 12)
}

/** The app whose Memory space an agent also reads (D199, an app's crew), or none. A trial agent's `app` is only a marker
 *  ("trial-<draft>", which hides it from every list), never a Memory owner: passing it made Memory's context throw, so every
 *  Try it first ran without its instructions, facts or documents (P115, 26 Nov). */
export const crewOf = (a: { app?: string | null }) => a.app && !a.app.startsWith("trial-") ? { crew: a.app } : undefined

// ---------- history ----------
export const STATE_MAX = 4000
export const OUTCOMES_KEEP = 500
/** How many runs it has finished before this one (not counting trials' runs: those leave no history of their own). */
export const finishedRuns = (agent: string) => (db.prepare("SELECT COUNT(*) AS n FROM agents_run WHERE agent = ? AND status != 'running' AND why != 'trial'").get(agent) as { n: number }).n
export type StateRow = { body: string; prev: string; run: number | null; at: string }
export const stateOf = (agent: string): StateRow | null => db.prepare("SELECT body, prev, run, at FROM agents_state WHERE agent = ?").get(agent) as StateRow | undefined ?? null
/** Keeps a new good state; the one it replaces becomes the backup. */
export function setState(agent: string, body: string, run: number | null, at = now()) {
  const old = stateOf(agent)
  db.prepare("INSERT INTO agents_state (agent, body, prev, run, at) VALUES (?, ?, '', ?, ?) ON CONFLICT(agent) DO UPDATE SET prev = excluded.prev, body = excluded.body, run = excluded.run, at = excluded.at")
    .run(agent, body.slice(0, STATE_MAX), run, at)
  if (old?.body) db.prepare("UPDATE agents_state SET prev = ? WHERE agent = ?").run(old.body, agent)
}
export type Outcome = { id: number; agent: string; run: number | null; text: string; at: string }
export function addOutcomes(agent: string, run: number | null, items: string[], at = now()) {
  const put = db.prepare("INSERT INTO agents_outcome (agent, run, text, at) VALUES (?, ?, ?, ?)")
  for (const t of items) put.run(agent, run, t, at)
  db.prepare("DELETE FROM agents_outcome WHERE agent = ? AND id NOT IN (SELECT id FROM agents_outcome WHERE agent = ? ORDER BY id DESC LIMIT ?)").run(agent, agent, OUTCOMES_KEEP)
}
export const outcomesOf = (agent: string, run?: number) => (run === undefined
  ? db.prepare("SELECT * FROM agents_outcome WHERE agent = ? ORDER BY id DESC").all(agent)
  : db.prepare("SELECT * FROM agents_outcome WHERE agent = ? AND run = ? ORDER BY id").all(agent, run)) as Outcome[]
