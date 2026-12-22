// The AI agent harness, H1: every tool call of a run passes through here (agents-harness.md, "Act").
// viaSocket runs the loop and calls our tools; each tool's URL points at /hooks/agents/t/<its own hook path>, so the call
// lands here first: we count it against the run's step budget, pass it on to the feature that owns the tool (Tasks, Memory,
// an app's records) over our own server, record it in the trace, and add the footer (the step and the to-do) to its answer.
// The run comes from the run header askAI puts on every tool of a stoppable run (`agent-run-<id>`, engine.ts runKeyOf).
import type { AiTool } from "viasocket-apps"
import { db } from "@/server/db"
import { PORT, PUBLIC_URL } from "@/server/env"
import { RUN_HEADER } from "@/server/runs"
import { tool } from "@/server/tools"
import { onUsage, type AiUsage } from "@/server/ai"
import { STEP_CAP } from "./core"
import { failKey, FAILS_MAX, trimAnswer } from "./trim"
import { answerOf, emptyAnswer, filterWithoutValue, FOUND_NOTHING, isFilterCall, MATCHED_NOTHING, NO_VALUE, rank, type Action } from "./find"
import { getAgent, getRun } from "../store"
import { deps } from "../deps"
import { placeOff, placesOf } from "./places"
import { isSend, NOT_AGAIN, SENT_DAYS, sentKeyOf, sentWords } from "./sent"
import { TASK_WHY } from "./inbox"
import { CAPTAIN_WHY } from "../kinds"

export type Step = { run: number; n: number; tool: string; input: string; size: number; ms: number; ok: boolean; at: string; note?: string | null }
export type RunUsage = { calls: number; input: number; cached: number; output: number; cost: number; model?: string }

const HOOKS = `${PUBLIC_URL}/hooks/`
/** The run id from a tool call's run header, or null (a call outside an AI agent's run). */
export const runOfHeader = (h: string | undefined) => { const m = /^agent-run-(\d+)$/.exec(h ?? ""); return m ? Number(m[1]) : null }
/** A hook path we may pass a call on to: another feature's tool on our own server, never this proxy itself. */
export const okTarget = (p: string) => /^[a-z][a-z0-9-]*\/[A-Za-z0-9_\/-]{1,200}$/.test(p) && !p.startsWith("agents/t/") && !p.includes("..")

/** Tasks' two look-up tools, which find_action replaces for an AI agent (H3: one call instead of two). */
const REPLACED = new Set(["app_actions", "action_inputs"])
/** The todo tool (off while viaSocket allowed only 3 rounds of tool calls, standup 16; back on once it was lifted, 20 Nov). */
export const TODO_ON = true
/** The run's tools, each pointed through the proxy, plus find_action (when it has app tools) and todo (when on). A tool hosted elsewhere is left as it is. */
export function harnessTools(tools: AiTool[]): AiTool[] {
  const apps = tools.some(t => t.name === "run_action")
  const through = tools.filter(t => !(apps && REPLACED.has(t.name)))
    .map(t => t.url?.startsWith(HOOKS) && okTarget(t.url.slice(HOOKS.length)) ? { ...t, url: `${HOOKS}agents/t/${t.url.slice(HOOKS.length)}` } : t)
  return [...(apps ? [findTool()] : []), ...through, ...(TODO_ON ? [todoTool()] : [])]
}
const findTool = () => tool("agents", "find_action", "Finds the action to use in one of your apps and gives its fields, the app's tips and the closest other actions, in one call. Call it before run_action; call it again with action set to a key from others if the first is not right.",
  { app: { type: "string", description: "The app's slug, e.g. gmail" }, what: { type: "string", description: "What you want to do, in a few words: search unread email, reply to a thread, add a row" },
    action: { type: "string", description: "Only to pick a known action: its key, exactly as others listed it" } }, ["app", "what"])
const todoTool = () => tool("agents", "todo", "Your short plan for this run: one step per line, [x] in front of the steps that are done. Call it first, and again when a step is done or the plan changes.",
  { items: { type: "string", description: "The whole to-do, one step per line" } }, ["items"])

// ---------- the trace ----------
const stepsOf = (run: number) => (db.prepare("SELECT * FROM agents_step WHERE run = ? ORDER BY n").all(run) as (Omit<Step, "ok"> & { ok: number })[]).map(s => ({ ...s, ok: !!s.ok }))
export const traceOf = (run: number): Step[] => stepsOf(run)
const countOf = (run: number) => (db.prepare("SELECT COUNT(*) AS c FROM agents_step WHERE run = ?").get(run) as { c: number }).c
function addStep(s: Omit<Step, "n" | "at"> & { sent?: string | null; task?: number | null }) {
  const n = countOf(s.run) + 1
  db.prepare("INSERT OR IGNORE INTO agents_step (run, n, tool, input, size, ms, ok, at, note, sent, task) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(s.run, n, s.tool, s.input.slice(0, 1500), s.size, s.ms, s.ok ? 1 : 0, new Date().toISOString(), s.note ? s.note.slice(0, 240) : null, s.sent ?? null, s.task ?? null)
  return n
}
/** Runs the person started (Run now, its chat's tasks, Captain's run_now): what they ask for is sent even when it was sent before. */
export const byPerson = (why: string | undefined) => why === "now" || why === TASK_WHY || why === CAPTAIN_WHY
/** A8: a run the person did not start (a schedule, a wake, a follow-up, a carry-on, Care's re-run, the first run). A trial is held whole, so it is not one. */
export const unattendedRun = (why: string | undefined) => why !== TRIAL_WHY && !byPerson(why)
/** When this agent last sent a message with this key, or asked the person about it, within SENT_DAYS; null when it did not.
 *  A send held in Needs you counts only while it can still go out: `dead` is the Tasks ids that were declined, cancelled
 *  (Dismiss) or failed, which never reached anyone, so they no longer block a later run (A2, D417). */
/** How long a send the person declined or dismissed still blocks its repeat: a day, then it may be offered again (A2 review). */
export const DECLINED_QUIET_MS = 24 * 3_600_000
export function sentBefore(agent: string, key: string, now = Date.now(), dead?: ReadonlySet<number>): string | null {
  const rows = db.prepare("SELECT s.at, s.task FROM agents_step s JOIN agents_run r ON r.id = s.run WHERE s.sent = ? AND r.agent = ? AND s.ok = 1 AND s.at >= ? ORDER BY s.at DESC")
    .all(key, agent, new Date(now - SENT_DAYS * 86_400_000).toISOString()) as { at: string; task: number | null }[]
  // a declined or dismissed one stops blocking only after DECLINED_QUIET_MS, so the same card is not offered again on every run
  const quietSince = new Date(now - DECLINED_QUIET_MS).toISOString()
  return rows.find(r => r.task === null || !dead?.has(r.task) || r.at >= quietSince)?.at ?? null
}
/** The agent's recent Tasks that never went out: declined or dismissed (cancelled). Without Tasks, none (a held send
 *  then keeps blocking, the safe side). */
export async function deadSends(agent: string, now = Date.now()): Promise<Set<number>> {
  try {
    const list = (await deps()).tasks?.tasksBy?.(agent, new Date(now - (SENT_DAYS + 1) * 86_400_000).toISOString()) ?? []
    // never "failed": Tasks can retry a failed task on its approval, and a failure can come after the app took the send (review, 10 Dec)
    return new Set(list.filter(t => t.status === "declined" || t.status === "cancelled").map(t => t.id))
  } catch { return new Set() }
}
/** The Tasks id behind a send that was held for the person or set for later (Tasks' answer carries it), so its outcome can be read. */
const taskOf = (answer: unknown): number | null => {
  const a = answer as { status?: unknown; id?: unknown } | null
  return a && typeof a === "object" && (a.status === "waiting_for_approval" || a.status === "scheduled") && typeof a.id === "number" ? a.id : null
}
/** Why a tool answer failed, in its own words (its `error`), for the trace and the work item. */
const whyFailed = (answer: unknown) => answer && typeof answer === "object" && !Array.isArray(answer) && typeof (answer as { error?: unknown }).error === "string" ? (answer as { error: string }).error : null
const todos = new Map<number, string>()
/** The run's to-do, as the model last wrote it. */
export const todoOf = (run: number) => todos.get(run) ?? ""

/** viaSocket's AI allowed only 3 rounds of tool calls in one message on 20 Nov (standup 16, requestId rowolnqnkovl); lifted the
 *  same day (8 calls in a row finished). 0: no limit, so the footer gives no turn warning. Set it again if viaSocket brings one back. */
export const ROUND_LIMIT = 0
/** Calls that start within this long of the round's first call belong to the same round (viaSocket runs them together). */
const SAME_ROUND_MS = 2500
const rounds = new Map<number, { n: number; startedAt: number }>()
/** The round a call belongs to, counted as calls arrive. */
export function roundOf(run: number, at = Date.now()) {
  const r = rounds.get(run)
  if (!r || at - r.startedAt > SAME_ROUND_MS) { const next = { n: (r?.n ?? 0) + 1, startedAt: at }; rounds.set(run, next); return next.n }
  return r.n
}
/** The footer every tool answer carries: the step, the round, the to-do, and a warning before the last round. */
export function footer(run: number, n: number, round = rounds.get(run)?.n ?? 0) {
  const todo = todoOf(run).split("\n").map(l => l.trim()).filter(Boolean).join(" | ")
  if (n >= STEP_CAP) return `Step ${n} of ${STEP_CAP}: your steps are used. Write your result now with what you have, and put what is still to do in Left: (a next run carries on).${todo ? ` To-do: ${todo}` : ""}`
  // the budget keeps its last steps for what the job is for (live, 20 Nov: 9 pages of one read, the send only at step 16 of 16)
  if (n >= STEP_CAP - 3) return `Step ${n} of ${STEP_CAP}: ${STEP_CAP - n} left. Use them for what your job is for (the send, the reply, the change) with what you have; do not read more, and say in Covered what you did not read.${todo ? ` To-do: ${todo}` : ""}`
  const last = ROUND_LIMIT && round >= ROUND_LIMIT - 1 ? ` Your next turn is your last one with tools (${ROUND_LIMIT} turns in all): use it for what your job is for (the send, the reply, the change), with what you have now; do not spend it reading more, and say in Covered what you did not read.` : ""
  return `Step ${n} of ${STEP_CAP}${ROUND_LIMIT ? `, turn ${round} of ${ROUND_LIMIT}` : ""}.${last}${todo ? ` To-do: ${todo}` : TODO_ON ? " No to-do yet: call todo with your plan." : ""}`
}
const withFooter = (answer: unknown, line: string) =>
  answer && typeof answer === "object" && !Array.isArray(answer) ? { ...(answer as object), harness: line } : { result: answer, harness: line }
const failed = (answer: unknown) => !!answer && typeof answer === "object" && !Array.isArray(answer) && ("error" in (answer as object))

/** What gives a step's answer: our own server, in tests a stand-in. */
export type Pass = (path: string, headers: Record<string, string>, body: string) => Promise<{ status: number; text: string }>
const passLive: Pass = async (path, headers, body) => {
  const r = await fetch(`http://127.0.0.1:${PORT}/hooks/${path}`, { method: "POST", headers, body, signal: AbortSignal.timeout(170_000) })
  return { status: r.status, text: await r.text() }
}

const done = new Map<number, Map<string, number>>()
/** A13: the calls of a run that failed, by key: their last error (folded) and how many times in a row it came back. */
const fails = new Map<number, Map<string, { err: string; n: number }>>()
/** A run_action body's identity: the same app, action and inputs is the same call (a retry, a loop). */
const sameKey = (body: string) => { try { const b = JSON.parse(body); return JSON.stringify([b.app, b.action, typeof b.inputs === "string" ? b.inputs.replace(/\s+/g, "") : b.inputs, b.page ?? "", b.at ?? ""]) } catch { return body } }
/** A send's identity (stage 5 review, 22 Nov): the same app, send action and recipient or thread is the same send even when its
 *  words were rewritten, so one run never sends the same message twice. Null for anything that is not a send or reply. */
export function sendKey(body: string): string | null {
  try {
    const b = JSON.parse(body) as { app?: unknown; action?: unknown; inputs?: unknown }
    // the per-run key ignores the words, so it keeps the narrow matcher: forwarding five different mails to one person is five sends
    if (!/send|reply|post_message|message_to/i.test(String(b.action ?? "")) || !isSend(String(b.action ?? ""))) return null
    const i = (typeof b.inputs === "string" ? JSON.parse(b.inputs) : b.inputs ?? {}) as Record<string, unknown>
    const to = ["to", "recipient", "email", "channel", "user", "chat_id", "threadId", "thread_id", "phone"].map(k => i[k]).filter(v => v !== undefined && v !== "").map(v => JSON.stringify(v).toLowerCase())
    return to.length ? `send|${b.app}|${String(b.action).toLowerCase()}|${to.join("|")}` : null
  } catch { return null }
}

/** One tool call through the harness. `path` is the owning feature's hook path; `run` from the run header (null: no budget, no trace). */
/** A run_action body that only reads, by its action's name (stage 5 and 7). */
export const isRead = (body: string) => { const a = actionOf(body); if (!a) return false; if (asks) { try { return !asks(a) } catch { return false } } return /^(search|list|get|read|find|fetch|count|retrieve|lookup|look_up)/i.test(a) }
/** The run's why when Captain tries a plan before Build it (stage 7): its reads run, every change and send is held. */
export const TRIAL_WHY = "trial"
/** What says whether an action is a change: Tasks' own rule (`asks`, the one its runs follow: Settings' actKindOf, else its
 *  strict list), set by normal.ts; without it everything is held (stage 7 review, 22 Nov: a name-prefix read test let
 *  Find_Or_Create_Record through as a read, and Tasks then ran it for real). */
let asks: ((key: string) => boolean) | null = null
export const setAsks = (f: ((key: string) => boolean) | null) => { asks = f }
const actionOf = (body: string) => { try { return String((JSON.parse(body) as { action?: unknown }).action ?? "") } catch { return "" } }
/** A call a trial holds instead of making: anything Tasks would treat as a change, a call to the person's own API, a follow-up. */
export const heldInTrial = (path: string, body: string) => {
  const name = path.split("/").at(-1) ?? path
  if (name === "run_action") { const a = actionOf(body); if (!a || !asks) return true; try { return asks(a) } catch { return true } }
  return path.startsWith("agents/custom/") || name === "follow_up"
}

/** A crew member's trial (apps-1e): tools another feature lends the hidden trial agent that answer from sample data and write
 *  nothing, and what else the trial holds. Registered per run by the engine's `tryCrew`; a trial without one (every plain
 *  agent's) never looks at it. */
export type TrialLend = {
  /** The answer to a lent tool's call (the last segment of its path), or null when the tool is not lent. `held`: it would have
   *  changed something, so it counts as held in the trace ("held: trial"). */
  answer: (name: string, body: string) => { answer: Record<string, unknown>; held: boolean } | null
  /** What the trace keeps of a call: never the model's words from the person's data (only names, ids and keys). */
  redact: (name: string, body: string) => string
  /** Other tools (by name) this trial holds too, such as the app memory's writes. */
  holds: ReadonlySet<string>
}
const lent = new Map<number, TrialLend>()
/** The run's lent tools, while its trial runs. */
export const lendInTrial = (run: number, l: TrialLend) => void lent.set(run, l)
export const unlendInTrial = (run: number) => void lent.delete(run)
/** A13: trace notes. A call refused after failing the same way twice; an answer cut before the model got it (not a failure). */
export const REPEAT_FAIL = "failed the same way twice before"
export const TRIMMED = "cut to fit"
const HELD_ANSWER = "This is a trial before the person builds you: nothing was changed or sent. Carry on as if it worked, and list it in Items as what you would do."

export async function step(path: string, run: number | null, headers: Record<string, string>, body: string, pass: Pass = passLive): Promise<unknown> {
  const name = path.split("/").at(-1) ?? path
  const lend = run !== null && getRun(run)?.why === TRIAL_WHY ? lent.get(run) : undefined // only a crew member's trial has one
  const logged = lend ? lend.redact(name, body) : body // a crew trial's trace never keeps what the model wrote from their data
  // stage 7: a trial makes no change and no send; the AI gets a plain "held" answer and carries on as if it worked
  if (run !== null && lend && countOf(run) < STEP_CAP) {
    const mine = lend.answer(name, body)
    if (mine) {
      roundOf(run)
      const n = addStep({ run, tool: name, input: logged, size: 0, ms: 0, ok: !failed(mine.answer), note: mine.held && !failed(mine.answer) ? "held: trial" : failed(mine.answer) ? whyFailed(mine.answer) : null })
      return withFooter(mine.answer, footer(run, n))
    }
  }
  if (run !== null && getRun(run)?.why === TRIAL_WHY && (heldInTrial(path, body) || !!lend?.holds.has(name)) && countOf(run) < STEP_CAP) {
    roundOf(run)
    const n = addStep({ run, tool: name, input: logged, size: 0, ms: 0, ok: true, note: "held: trial" })
    return withFooter({ ok: true, trial: true, held: true, next: HELD_ANSWER }, footer(run, n))
  }
  if (run !== null) roundOf(run)
  if (run !== null && countOf(run) >= STEP_CAP) {
    addStep({ run, tool: name, input: logged, size: 0, ms: 0, ok: false })
    return { ok: false, done: false, next: `Your ${STEP_CAP} steps for this run are used, so this call was not made. Write your result now with what you have, say in Covered what you did not get to, and put what is still to do in Left: (a next run carries on).` }
  }
  // places (agents v2 Slice B, P189): a run_action that names another sheet, tab or channel than the person picked is refused
  if (run !== null && name === "run_action") {
    const agent = getRun(run)?.agent, off = agent ? await placeOff(placesOf(getAgent(agent)?.config), body) : null
    if (off) { const n = addStep({ run, tool: name, input: logged, size: 0, ms: 0, ok: false, note: "another place than the one picked" }); return withFooter({ ok: false, error: off }, footer(run, n)) }
  }
  // P190: a filter (a lookup) with no value to match would answer an empty list as done; it is refused with how to read everything
  if (run !== null && name === "run_action") {
    const none = filterWithoutValue(body)
    if (none) { const n = addStep({ run, tool: name, input: logged, size: 0, ms: 0, ok: false, note: NO_VALUE }); return withFooter({ ok: false, error: none }, footer(run, n)) }
  }
  // the same run_action twice in a run is not made again: a retry never sends twice, a loop does not read twice (H3)
  const key = (name === "run_action" || path.startsWith("agents/custom/")) && run !== null ? (name === "run_action" && sendKey(body)) || `${path}|${sameKey(body)}` : null
  const before = key ? done.get(run!)?.get(key) : undefined
  if (before !== undefined) {
    const n = addStep({ run: run!, tool: name, input: logged, size: 0, ms: 0, ok: true })
    return withFooter({ ok: true, repeated: true, next: `This is the same ${key!.startsWith("send|") ? "send (same app and recipient)" : "call"} as step ${before}, already made in this run, so it was not made again. Use that answer and carry on.` }, footer(run!, n))
  }
  // A13: the same call that failed the same way FAILS_MAX times in this run is not made again (a loop stops costing)
  const fkey = key ? `${path}|${sameKey(body)}` : null
  const failedBefore = fkey ? fails.get(run!)?.get(fkey) : undefined
  if (failedBefore && failedBefore.n >= FAILS_MAX) {
    const n = addStep({ run: run!, tool: name, input: logged, size: 0, ms: 0, ok: false, note: REPEAT_FAIL })
    return withFooter({ ok: false, error: `This call failed ${failedBefore.n} times the same way in this run, so it was not made again. Do not try it once more: carry on with what you have, and say in your work item what failed.` }, footer(run!, n))
  }
  // Slice C: a run the agent started itself never sends a message it already sent, or asked about, within SENT_DAYS
  const sent = run !== null && name === "run_action" ? sentKeyOf(body) : null, mine = run !== null ? getRun(run) : undefined
  if (sent && mine && mine.why !== TRIAL_WHY && !byPerson(mine.why)) {
    const at = sentBefore(mine.agent, sent.key, Date.now(), await deadSends(mine.agent))
    if (at) { const n = addStep({ run: run!, tool: name, input: logged, size: 0, ms: 0, ok: false, note: NOT_AGAIN }); return withFooter({ ok: false, sentBefore: true, error: sentWords(sent, at) }, footer(run!, n)) }
  }
  const t0 = Date.now()
  let answer: unknown
  try {
    const r = await pass(path, headers, body)
    try { answer = JSON.parse(r.text) } catch { answer = { error: `The tool answered ${r.status} without JSON.` } }
  } catch (err) {
    answer = { error: `The tool could not be reached: ${(err as Error).message.slice(0, 120)}. Carry on without it and say so in your work item.` }
  }
  if (run === null) return answer
  // P190: a filter that matched nothing says so and how to read everything, so the run never reads it as an empty place
  const nothing = name === "run_action" && !failed(answer) && isFilterCall(body) && emptyAnswer(answer)
  if (nothing) answer = { ...(answer && typeof answer === "object" && !Array.isArray(answer) ? answer as object : { result: answer }), found_nothing: FOUND_NOTHING }
  // A13: an oversize answer is cut before the model gets it (it is sent again on every later round); the trace keeps the full size
  const full = JSON.stringify(answer ?? null).length, trim = name === "find_action" ? { answer, cut: false } : trimAnswer(answer)
  const n = addStep({ run, tool: name, input: logged, size: full, ms: Date.now() - t0, ok: !failed(answer), note: whyFailed(answer) ?? (nothing ? MATCHED_NOTHING : trim.cut ? TRIMMED : null), sent: sent?.key ?? null, task: sent ? taskOf(answer) : null })
  if (key && !failed(answer)) { if (!done.has(run)) done.set(run, new Map()); done.get(run)!.set(key, n); fails.get(run)?.delete(fkey!) }
  if (key && failed(answer)) {
    if (!fails.has(run)) fails.set(run, new Map())
    const err = failKey(whyFailed(answer) ?? JSON.stringify((answer as any)?.error ?? "failed")), was = fails.get(run)!.get(fkey!)
    fails.get(run)!.set(fkey!, { err, n: was && was.err === err ? was.n + 1 : 1 })
  }
  return withFooter(trim.answer, footer(run, n))
}

/** find_action: app_actions and action_inputs (Tasks, the agent's own scope) in one step. */
export async function findAction(run: number | null, headers: Record<string, string>, body: string, pass: Pass = passLive): Promise<unknown> {
  const owner = run !== null ? getRun(run)?.agent : undefined
  if (run === null || !owner) return { ok: false, error: "find_action works only inside an AI agent's run." }
  roundOf(run)
  if (countOf(run) >= STEP_CAP) return step("agents/find_action", run, headers, body, pass) // the budget answer
  let b: { app?: string; what?: string; action?: string } = {}
  try { b = JSON.parse(body) } catch { /* empty */ }
  const app = String(b.app ?? "").trim(), t0 = Date.now()
  const call = async (tool: string, payload: object) => { try { return JSON.parse((await pass(`tasks/a/${owner}/${tool}`, headers, JSON.stringify(payload))).text) } catch (e) { return { error: `The app's actions could not be read: ${(e as Error).message.slice(0, 100)}` } } }
  const list = app ? await call("app_actions", { app }) as { actions?: Action[]; tips?: string[]; error?: string } : { error: "Give app, the app's slug." }
  const actions = list.actions ?? []
  const asked = b.action ? actions.find(a => a.key === b.action) : undefined
  const ranked = asked ? [asked, ...actions.filter(a => a !== asked)] : rank(actions, String(b.what ?? ""))
  const chosen = ranked[0]
  const inputs = chosen && !list.error ? await call("action_inputs", { app, action: chosen.key }) as { inputs?: unknown; tips?: string[]; error?: string } : null
  const answer = answerOf(app, list, chosen, inputs, ranked.slice(1, 6))
  const n = addStep({ run, tool: "find_action", input: body, size: JSON.stringify(answer).length, ms: Date.now() - t0, ok: !!answer.ok, note: whyFailed(answer) })
  return withFooter(answer, footer(run, n))
}

/** The todo tool: keeps the plan and answers with the footer. */
export function saveTodo(run: number | null, items: string) {
  if (run === null) return { ok: true }
  roundOf(run)
  todos.set(run, items.slice(0, 2000))
  const n = addStep({ run, tool: "todo", input: items, size: 0, ms: 0, ok: true })
  return { ok: true, saved: true, harness: footer(run, n) }
}
/** Forget a finished run's to-do (the trace stays). */
export const endRun = (run: number) => { todos.delete(run); done.delete(run); rounds.delete(run); fails.delete(run) }

/** The headers a passed-on call keeps: the hook header (its workspace), the run, the body type. */
export const passHeaders = (get: (k: string) => string | undefined): Record<string, string> => {
  const h: Record<string, string> = { "content-type": "application/json" }
  for (const k of ["x-50agents-hook", RUN_HEADER]) { const v = get(k); if (v) h[k] = v }
  return h
}

// ---------- what each run's AI calls used ----------
/** The run a thread belongs to: `run-<agent>-<run>`, also its retry (-2) and fallback (-fb) threads. */
export const runOfThread = (t: string) => { const m = /^run-agent-[A-Za-z0-9]+-(\d+)(?:-2|-fb)?$/.exec(t); return m ? Number(m[1]) : null }
export function addUsage(run: number, u: AiUsage, model?: string) {
  const row = db.prepare("SELECT usage FROM agents_run WHERE id = ?").get(run) as { usage: string | null } | undefined
  if (!row) return
  const was: RunUsage = row.usage ? JSON.parse(row.usage) : { calls: 0, input: 0, cached: 0, output: 0, cost: 0 }
  const num = (v: unknown) => (typeof v === "number" && isFinite(v) ? v : 0)
  const next: RunUsage = { calls: was.calls + 1, input: was.input + num(u.input_tokens), cached: was.cached + Math.max(num(u.cached_tokens), num(u.cache_read_input_tokens)),
    output: was.output + num(u.output_tokens), cost: was.cost + num(u.cost), model: model ?? was.model }
  db.prepare("UPDATE agents_run SET usage = ? WHERE id = ?").run(JSON.stringify(next), run)
}
export const usageOf = (run: number): RunUsage | null => { const r = db.prepare("SELECT usage FROM agents_run WHERE id = ?").get(run) as { usage: string | null } | undefined; return r?.usage ? JSON.parse(r.usage) : null }
let listening = false
/** Starts recording every AI agent run's usage (once per process). */
export function recordUsage() {
  if (listening) return
  listening = true
  onUsage(e => { const run = runOfThread(e.threadId); if (run !== null) addUsage(run, e.usage, e.model) })
}

// ---------- what a run leaves for the next (H4) ----------
/** Tools that only plan, look up or remember: a run made of these alone did no real work. */
const NOT_WORK = new Set(["todo", "find_action", "look_up", "remember", "note"])
/** Whether a run did real work: one of its app actions or tool calls went through (from our own trace, no AI). */
export const didRealWork = (run: number) => traceOf(run).some(s => s.ok && !NOT_WORK.has(s.tool))
/** Whether a run changed or sent something (stage 5: what makes it report "Done" in its chat): an app action that went through
 *  and is not a read by its name (Search, List, Get, Read, Find, Fetch, Count, Retrieve), or a call to the person's own API. */
export function didChange(run: number): boolean {
  return traceOf(run).some(s => {
    if (!s.ok || s.note === "held: trial") return false // a trial's held call changed nothing
    if (s.tool !== "run_action") return s.tool.startsWith("tool-") // a custom tool's call is traced by its id
    return !isRead(s.input) && s.note !== "held: trial"
  })
}

/** How many changes or sends a run made (the same test as didChange): an AI agent's "done in your apps" on its page,
 *  since Tasks also lists its reads as done. */
export const changesOf = (run: number) => traceOf(run).filter(s => s.ok && s.note !== "held: trial" && (s.tool === "run_action" ? !isRead(s.input) : s.tool.startsWith("tool-"))).length

/** The guard's own refusals (a send made before, a filter with no value): the call was not made, so it is not a failure. */
const guarded = (note: string | null | undefined) => note === NOT_AGAIN || note === NO_VALUE || note === REPEAT_FAIL
/** The steps of a run that failed, with why: shown on its work item. */
export const failedOf = (run: number) => traceOf(run).filter(s => !s.ok && !guarded(s.note)).map(s => ({ tool: s.tool, note: s.note ?? "" }))

/** Steps that failed and were not made good later (P174, 2 Dec): a failed step is recovered when the run later made the same
 *  call work: the same tool for code, searches and other tools, the same app action for a read, and for a write (a send, a
 *  change) only the very same call, since a retry with other inputs could be a different send. Only what is left shows on a
 *  work item as "Didn't work this run"; `failedOf` still counts every failure (a run with one is never a recipe). */
export function unrecoveredOf(run: number) {
  const steps = traceOf(run)
  const same = (a: Step, b: Step) => {
    if (a.tool !== b.tool) return false
    if (a.tool.startsWith("tool-")) return a.input === b.input // a custom tool call is a write: only the very same call
    if (a.tool !== "run_action") return true
    let x: { app?: unknown; action?: unknown } = {}, y: { app?: unknown; action?: unknown } = {}
    try { x = JSON.parse(a.input); y = JSON.parse(b.input) } catch { return a.input === b.input }
    return x.app === y.app && x.action === y.action && (isRead(a.input) || a.input === b.input)
  }
  return steps.filter(s => !s.ok && !guarded(s.note) && !steps.some(t => t.n > s.n && t.ok && t.note !== "held: trial" && same(s, t))).map(s => ({ tool: s.tool, note: s.note ?? "" }))
}

/** The key a recipe is kept under: the agent, or `<agent>:<recipe>` when a run names one (apps-1f-b: a duty). */
export const recipeKey = (agent: string, recipe?: string) => recipe ? `${agent}:${recipe}` : agent
export type RecipeStep = { app: string; action: string; inputs: string }
/** The app actions a run took that worked, in order, each once (a second page of the same read is left out). */
export function recipeFrom(steps: Step[]): RecipeStep[] {
  const out: RecipeStep[] = [], seen = new Set<string>()
  for (const s of steps) {
    if (s.tool !== "run_action" || !s.ok) continue
    let b: { app?: unknown; action?: unknown; inputs?: unknown; page?: unknown } = {}
    try { b = JSON.parse(s.input) } catch { continue }
    if (typeof b.app !== "string" || typeof b.action !== "string" || (b.page && String(b.page) !== "1")) continue
    const key = `${b.app}/${b.action}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ app: b.app, action: b.action, inputs: (typeof b.inputs === "string" ? b.inputs : JSON.stringify(b.inputs ?? {})).slice(0, 600) })
  }
  return out
}
/** After a run: a good run (no failed steps, at least one app action) becomes the agent's recipe; a later good run that differs replaces it. */
export function keepRecipe(agent: string, run: number) {
  if (failedOf(run).length) return false
  const steps = recipeFrom(traceOf(run))
  if (!steps.length) return false
  db.prepare("INSERT INTO agents_recipe (agent, steps, run, at) VALUES (?, ?, ?, ?) ON CONFLICT(agent) DO UPDATE SET steps = excluded.steps, run = excluded.run, at = excluded.at")
    .run(agent, JSON.stringify(steps), run, new Date().toISOString())
  return true
}
export const recipeOf = (agent: string): RecipeStep[] => { const r = db.prepare("SELECT steps FROM agents_recipe WHERE agent = ?").get(agent) as { steps: string } | undefined; return r ? JSON.parse(r.steps) : [] }
/** The run whose good steps the recipe under `key` holds, or null when none is kept (apps-1f-b: did this run keep it?). */
export const recipeRunOf = (key: string): number | null => (db.prepare("SELECT run FROM agents_recipe WHERE agent = ?").get(key) as { run: number } | undefined)?.run ?? null
/** The recipe for its prompt (L2): what worked last time, to start from; the AI still decides. */
export function recipeWords(agent: string) {
  const steps = recipeOf(agent)
  if (!steps.length) return ""
  return `## What worked last time
Your last good run took these app actions. Start from them: call run_action with them directly (no find_action needed), changing the inputs to fit this run. If one no longer fits, use find_action.
${steps.map((s, i) => `${i + 1}. ${s.app} ${s.action} with inputs ${s.inputs}`).join("\n")}`
}

/** A tool our own server answers (H5: custom tools): counted, traced and footed like any other step. */
export async function ownStep(run: number | null, name: string, body: string, answerFor: () => Promise<unknown>): Promise<unknown> {
  if (run === null) return answerFor()
  roundOf(run)
  if (countOf(run) >= STEP_CAP) {
    addStep({ run, tool: name, input: body, size: 0, ms: 0, ok: false })
    return { ok: false, done: false, next: `Your ${STEP_CAP} steps for this run are used, so this call was not made. Write your result now with what you have.` }
  }
  const t0 = Date.now()
  let answer: unknown
  try { answer = await answerFor() } catch (err) { answer = { error: `It failed: ${(err as Error).message.slice(0, 160)}` } }
  const n = addStep({ run, tool: name, input: body, size: JSON.stringify(answer ?? null).length, ms: Date.now() - t0, ok: !failed(answer) && (answer as { ok?: unknown })?.ok !== false, note: whyFailed(answer) })
  return withFooter(answer, footer(run, n))
}
