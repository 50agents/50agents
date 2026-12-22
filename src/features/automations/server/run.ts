// An automation at work: its flows built in viaSocket from the plan, a run started now, the runs viaSocket started taken in
// from its history as work items (one per run, then one per day past 10), a send to other people asked in Needs you,
// and a stuck case handed to the automation working as a AI agent. Server only.
import { checkRun } from "@/server/runs"
import { kv } from "@/server/db"
import { viasocket, workspaceId } from "@/server/viasocket"
import { blocked } from "@/server/ai"
import { openNeed } from "@/features/needs/server"
import { receipt } from "@/features/activity/server"
import { accountAddresses, accountName, linkFor, scriptFor } from "@/features/connections/server"
import { agentsOfKind, amendRun, CAPTAIN_WHY, draftOfAgent, getAgent, kindOf, postWorkItem, recordRun, sayInChat, type RunResult, type WorkItem } from "@/features/agents/server"
import { isEmpty } from "@/features/tasks/large"
import { toolCallsOf } from "@/features/tasks/server"
import type { NeedAnswer } from "@/server/feature"
import { appInfo, authOf, builtinOf, fieldsOf, reaskAfterSwitch, sends } from "./design"
import { createFlow, flowToken, hit, readFlow, runHistory, saveSteps, setTrigger, type FlowRun, type Trigger } from "./flows"
import { isSampleEvent } from "./shape"
import { compile, everyCron, minuteCron, isRead, loopsBack, OUTSIDE, schedOf, webHostOf, type Ids, type Plan, type Step } from "./plan"
import { countOf, resolve, type Tried } from "./trial"
import { workspaceTz } from "@/features/settings/server"
import { meaningOf, refusalOf } from "./answer"
import { chargeAction, chargeRun, chargeTool } from "./credits"
import * as S from "./store"
import { eachFound, forPerson, valuesOf, words } from "./track"
import { fencedEntry } from "./form"
import { PUBLIC_URL } from "@/server/env"
import { toolHookHeader } from "@/server/tools"
import { allTools, callTool, getTool, giveTool, toolsOfAgent } from "@/features/agents/server/harness/custom"
import { applyToolAsks, bindsOf, inOrder, wentOut, knownTools, newToolKey, settleToolKey, toolNeedFields, TOOL_PER_DAY, TOOL_PER_MINUTE, underToolCaps } from "./tool"

/** What an automation keeps in its agent record (versioned with it): the plan and what its card says. */
export type Config = { plan: Plan; steps: string[]; when: string; asksFirst: string[]; sample: string; tried?: TriedNote[]; /** the build it came from, whose track (with the test) the plan card shows */ build?: string
  /** the words these steps were built from: new words equal to them need no new steps (an Undo after a failed change, C7) */
  words?: string
  /** "app:action:field" the person picked from their account on its set-up cards: kept through every change (a DM to them sends on its own) */
  picked?: string[] }
/** What a read step found when it was tried (kept with the plan; no personal data: what it asked and how many). */
export type TriedNote = { step: string; say: string; inputs: Record<string, unknown>; ok: boolean; empty: boolean; count: number | null; error?: string; at: string }
export const noteOf = (t: Tried): TriedNote => ({ step: t.step, say: t.say, inputs: t.inputs, ok: t.ok, empty: t.empty, count: t.count, ...(t.error ? { error: t.error } : {}), at: new Date().toISOString() })
type A = { id: string; name: string; job: string; face: string; apps: string[]; createdAt: string; wake: { type: string; days?: string[]; time?: string }; config: Record<string, unknown> }
export const configOf = (a: { config: Record<string, unknown> }) => (a.config?.plan ? (a.config as unknown as Config) : null)

/** The day a run belongs to, in the workspace's own time zone (Settings, per workspace). */
export const dayOf = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: workspaceTz() })
const DAY = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"]

/** A schedule as viaSocket takes it: five-field cron. */
export function cronOf(w: A["wake"]): string | null {
  if (w.type !== "schedule" || !w.time || !w.days?.length) return null
  const [h, m] = w.time.split(":").map(Number)
  return `${m} ${h} * * ${w.days.map(d => DAY.indexOf(d)).filter(x => x >= 0).join(",")}`
}

/** The flow a run step calls: the other automation's start by call, else its schedule. Never an app event's flow: its
 *  steps read an event that a call does not carry, so it would act on blanks (security review, 21 Nov). */
export function flowOf(id: string): string | null {
  const o = getAgent(id), c = o ? configOf(o) : null
  if (!o || o.kind !== "automation" || !c) return null
  const call = c.plan.starts.findIndex(s => s.type === "call"), n = call >= 0 ? call : c.plan.starts.findIndex(s => s.type === "schedule")
  return n < 0 ? null : S.flowsOf(id).find(f => f.n === n)?.script_id ?? null
}

async function idsFor(plan: Plan, agent: string, wake?: A["wake"]): Promise<Ids> {
  const ai = (await appInfo("viasocket-utilities"))?.actions.find(x => x.key === "Run_AI_Model")
  if (!ai && plan.steps.some(s => s.type === "ai")) throw new Error("viaSocket's AI step could not be found")
  const map = new Map<string, { actionId: string; authId: string }>()
  // the fields viaSocket types as html (Gmail's messageBody), for every action step, asking or not: plain text with line
  // breaks goes into them as html (P149, daily job 3: the Hacker News list arrived as one run-on line)
  const html = new Map<string, string[]>()
  for (const s of plan.steps) {
    if (s.type !== "action" || html.has(`${s.app}:${s.action}`)) continue
    const info = await appInfo(s.app).catch(() => null)
    const fields = info ? await fieldsOf(info.serviceId, s.action, "action").catch(() => []) : []
    html.set(`${s.app}:${s.action}`, fields.filter(f => String(f.type).toLowerCase() === "html").map(f => f.key))
  }
  for (const s of plan.steps) {
    if (s.type !== "action" || s.asks) continue
    const info = await appInfo(s.app), act = info?.actions.find(x => x.key === s.action && x.type === "action")
    if (!info || !act) throw new Error(`${s.app} has no action ${s.action}`)
    const auth = await authOf(info.slug, info.serviceId, { agent })
    if (!auth) throw new Error(`${info.name} is not connected for this automation (connect it, or give it access in Connections)`)
    map.set(`${s.app}:${s.action}`, { actionId: act.actionId, authId: auth })
  }
  // the built-in delay (viaSocket's Pause Workflow), when a plan waits
  const pause = plan.steps.some(s => s.type === "delay") ? await builtinOf("Pause_Workflow") : null
  // a tool step, and an api step (its page is read on our server, P143), posts to our route with this automation's scoped
  // header and a new key for this build of its flows
  const tool = plan.steps.some(s => s.type === "tool" || s.type === "api") ? { url: `${PUBLIC_URL}/hooks/automations/tool/${agent}`, header: toolHookHeader(agent), key: newToolKey(agent, bindsOf(plan)) } : null
  return { aiActionId: ai?.actionId ?? "", action: (app, key) => map.get(`${app}:${key}`) ?? { actionId: "", authId: "" }, builtin: () => pause, tz: workspaceTz(), flow: flowOf, schedule: schedOf(plan, wake), tool, html: (app, key) => html.get(`${app}:${key}`) ?? [] }
}

/** What the track and the run's lines need of the workspace's custom tools: name and method (never the address). */
export const toolInfos = () => allTools().map(t => ({ id: t.id, name: t.name, method: String(t.method).toUpperCase() }))


/** A form start takes the flow its draft made during set-up (the address stays the same); `have` gets it. True when it did. */
export function reuseDraftFlow(agent: string, draft: string | null, start: Plan["starts"][number], n: number, have: Map<number, string>): boolean {
  if (!draft || start.type !== "call" || !start.outside) return false
  // the test entry's time, kept past Build it, so its Setup says when it last got one before any real run (live proof, 26 Nov:
  // "No entry yet" right after Build it, although the test entry had been caught)
  const caughtAt = S.draftFlowOf(draft, n)?.entryAt
  const taken = S.takeDraftFlow(draft, agent, n)
  if (taken && caughtAt) kv.set(formEntryKey(agent), caughtAt)
  if (taken) have.set(n, taken)
  return !!taken
}

/** Makes or updates its flows to match the plan: one flow per start, the same steps in each. Checks they saved. Builds of one
 *  automation run one after the other. `giveTools` is only the kind's Build it (a person's tap on a draft): it is the only
 *  thing that gives a tool to an automation; a rebuild (a change, an Undo, a switch of account, the own switch) never does. */
export const buildFlows = (a: A, c: Config, o: { giveTools?: boolean } = {}) => inOrder(a.id, () => buildFlowsNow(a, c, o))
/** The tool steps of a plan: their asking is worked out again, and only with `give` is each tool given to the automation. */
export function prepareToolSteps(agent: string, plan: Plan, tools: ReturnType<typeof knownTools>, give: boolean, giver: (agent: string, tool: string) => unknown = giveTool): number {
  const toolSteps = plan.steps.flatMap(x => (x.type === "tool" ? [x] : []))
  if (!toolSteps.length) return 0
  applyToolAsks(plan, tools)
  if (give) for (const x of toolSteps) giver(agent, x.tool)
  return toolSteps.length
}
async function buildFlowsNow(a: A, c: Config, o: { giveTools?: boolean }) {
  // the loop check again at the save itself (review, 21 Nov): an Undo or an old version restores a plan past check()
  const targets = c.plan.steps.flatMap(s => (s.type === "run" ? [s.automation] : []))
  if (targets.length) {
    const all = agentsOfKind("automation").filter(o => o.id !== a.id).map(o => ({ id: o.id, runs: (configOf(o)?.plan.steps ?? []).flatMap(s => (s.type === "run" ? [s.automation] : [])) }))
    const bad = targets.find(t => loopsBack(t, a.id, all))
    if (bad) throw new Error(`It starts "${getAgent(bad)?.name ?? "another automation"}", which starts it back, so they would start each other without end. Take that step out first.`)
  }
  // a send that goes on its own because it is to "you" is so only for the account it sends from now: after a Switch account
  // or an Undo it asks first unless it is to that account's own address (review, 23 Nov). Only ever tightens.
  const plan: Plan = structuredClone(c.plan)
  for (const app of new Set(plan.steps.flatMap(x => (x.type === "action" ? [x.app] : [])))) reaskAfterSwitch(plan, app, accountAddresses(app, a.id))
  // a tool step: its asking is worked out again here from the tool's method and the person's own-service mark, never taken
  // from the plan. Only the person's Build it gives a tool; a rebuild keeps the tools it has.
  const toolSteps = prepareToolSteps(a.id, plan, knownTools(allTools()), !!o.giveTools)
  c = { ...c, plan }
  // a build that fails partway leaves both keys valid, so a flow saved with either still works (settled below)
  try {
  const token = await flowToken(), steps = compile(c.plan, await idsFor(c.plan, a.id, a.wake))
  const have = new Map(S.flowsOf(a.id).map(f => [f.n, f.script_id]))
  for (const [n, s] of c.plan.starts.entries()) {
    let t: Trigger
    if (s.type === "event") {
      const info = await appInfo(s.app), ev = info?.actions.find(x => x.key === s.event && x.type === "trigger")
      const auth = info && (await authOf(info.slug, info.serviceId, { agent: a.id }))
      if (!info || !ev || !auth) throw new Error(`${s.app} cannot start it: not connected, or no event ${s.event}`)
      t = { triggerType: "plugin", trigger_id: ev.actionId, auth_id: auth, inputData: s.inputs ?? {} }
    } else if (s.type === "schedule") {
      const cron = s.every_minutes !== undefined ? minuteCron(s.every_minutes) : s.every_hours !== undefined ? everyCron(s.every_hours) : cronOf(a.wake)
      if (!cron) throw new Error("A schedule start needs days and a time, every 1 to 12 hours, or every 15 minutes")
      t = { triggerType: "cron", cronStatement: cron, timezone: workspaceTz() }
    } else t = { triggerType: "webhook" }
    let sid = have.get(n)
    // a form start: the flow made for its draft during set-up is this start's flow, so the address the person gave
    // their form does not change. It is switched off first (it was on to catch the test entry, and now holds the real steps,
    // which must not run before Make it live), and its webhook start is already right.
    const reused = !sid && reuseDraftFlow(a.id, draftOfAgent(a.id), s, n, have)
    if (reused) sid = have.get(n)
    if (!sid) { sid = await makeFlow(c.plan.starts.length > 1 ? `${a.name} (${n + 1})` : a.name, a.job, { create: (t, d) => createFlow(token, t, d) }); S.setFlow(a.id, n, sid) }
    // viaSocket's own failure in plain words with what to do (task 6, live test 21 Nov: Build it showed only "Trigger
    // Subscribe Failed")
    if (reused) await onceMore(() => viasocket().user(WS()).disableFlow(sid!))
    await whilePaused(sid, async () => {
      if (!reused) try { await onceMore(() => setTrigger(token, sid!, t)) } catch (err) {
        const said = line((err as Error).message)
        if (/paused/i.test(said)) throw err
        throw new Error(s.type === "event" ? `viaSocket could not start watching ${s.say.replace(/, checked about every 15 minutes$/, "").replace(/^\w/, x => x.toLowerCase())} (it said: ${said}). Check that what it watches still exists and this connection can see it, then open it from Agents and tap Try again on its page.` : `viaSocket could not set when it runs (it said: ${said}). Open it from Agents and tap Try again on its page.`)
      }
      await onceMore(() => saveSteps(token, sid!, steps))
    })
    const back = await onceMore(() => readFlow(token, sid!))
    if (back.steps?.length !== steps.length) throw new Error("viaSocket did not keep every step")
  }
  // starts that were taken away
  for (const [n, sid] of have) if (n >= c.plan.starts.length) { await viasocket().user(WS()).deleteFlow(sid).catch(() => {}); S.dropFlow(a.id, n) }
  // every flow saved with the newest key: the older one stops working
  if (toolSteps || plan.steps.some(x => x.type === "api")) settleToolKey(a.id)
  } finally { /* a build that failed partway leaves both keys valid: nothing to put back */ }
}
const WS = () => workspaceId()
/** A viaSocket call that timed out (it was slow, not refusing) is tried once more after a short pause, so one slow
 *  answer does not fail Build it (23 Nov: two set-ups timed out while viaSocket was slow; the same start took 1.7 s
 *  later). A refusal is never retried here. Exported for its test. */
export const slowAnswer = (err: unknown) => /abort|timed? ?out|timeout|ETIMEDOUT|ECONNRESET|fetch failed|\b50[234]\b/i.test(String((err as Error)?.message ?? err))
export async function onceMore<T>(call: () => Promise<T>, pauseMs = 3000): Promise<T> {
  try { return await call() } catch (err) {
    if (!slowAnswer(err)) throw err
    await new Promise(r => setTimeout(r, pauseMs))
    return call()
  }
}

const flowTimedOut = (err: unknown) => /time ?out|timed out|abort/i.test(`${(err as Error)?.name ?? ""} ${(err as Error)?.message ?? err}`)
/** Makes one flow. A create that times out (standup 9) may still have made it in viaSocket: a flow with this title that
 *  no automation here owns is that one and is used; else it is made once more, at once. Before (to 21 Nov) a time-out
 *  failed Build it, and the person had to tap Try again. */
export async function makeFlow(title: string, description: string, d: { create: (title: string, description: string) => Promise<string>; list?: () => Promise<{ id: string; title: string; status: string }[]>; owned?: (id: string) => boolean; wait?: number }): Promise<string> {
  try { return await d.create(title, description) } catch (err) {
    if (!flowTimedOut(err)) throw err
    console.warn(`[automations] making the flow "${title}" timed out; looking for it, else making it again`)
  }
  await new Promise(r => setTimeout(r, d.wait ?? 2000))
  const list = d.list ?? (async () => (await viasocket().user(WS()).listFlows()) as { id: string; title: string; status: string }[])
  const owned = d.owned ?? S.ownsFlow
  const made = (await list().catch(() => [])).find(f => f.title === title && f.status !== "deleted" && !owned(f.id))
  return made ? made.id : d.create(title, description)
}
/** A paused flow keeps a save but refuses to publish it ("can't be published because it's paused", docs/automations.md):
 *  a draft or a paused automation changed in its chat is resumed for the save and paused again, as the page says. */
export async function whilePaused(sid: string, save: () => Promise<void>, u = viasocket().user(WS())) {
  try { return await save() } catch (err) {
    if (!/paused/i.test(String((err as Error).message) + JSON.stringify((err as { body?: unknown }).body ?? ""))) throw err
  }
  await u.enableFlow(sid)
  try { await save() } finally { await u.disableFlow(sid) }
}
/** Sets its flows live, paused or deleted. Answers what viaSocket refused, in its words, after one more try each
 *  (task 6, live test 21 Nov: a refused resume was only logged, so the screen said live while the flow stayed paused). */
export async function setFlows(a: A, status: "live" | "paused" | "deleted", u = viasocket().user(WS())): Promise<string[]> {
  const refused: string[] = []
  for (const f of S.flowsOf(a.id)) {
    const go = () => (status === "live" ? u.enableFlow(f.script_id) : status === "paused" ? u.disableFlow(f.script_id) : u.deleteFlow(f.script_id))
    try { await go() } catch {
      await new Promise(r => setTimeout(r, 1500))
      try { await go() } catch (err) { console.error("[automations] flow status", (err as Error).message); refused.push(line((err as Error).message) || "viaSocket refused") }
    }
  }
  // several starts: one refused leaves none on (the person sees one state, not half of it)
  if (status === "live" && refused.length) for (const f of S.flowsOf(a.id)) await u.disableFlow(f.script_id).catch(() => {})
  if (status === "deleted") S.forget(a.id)
  return refused
}
/** Why it is not really live, when viaSocket refused to switch its flow on (shown on its card; cleared once it is). */
/** Where the time of a form start's test entry is kept once Build it moved its address (read by GET /:id/form). */
export const formEntryKey = (agent: string) => `automations:form-entry:${agent}`
export const notLive = (agent: string): string | null => kv.get<string | null>(`automations:notlive:${agent}`, null)
export const setNotLive = (agent: string, why: string | null) => kv.set(`automations:notlive:${agent}`, why)

// ---------- one viaSocket run, as the person reads it ----------

/** Text cut to `n` at a word, ending as a sentence, so what follows ("Done: …") never runs into it (the team's check, 19 Nov:
 *  "…no attendee Done: email the prep note"). */
export function sentence(t: string, n: number): string {
  let s = t.replace(/\s+/g, " ").trim()
  if (s.length > n) s = `${s.slice(0, s.lastIndexOf(" ", n) > n / 2 ? s.lastIndexOf(" ", n) : n).replace(/[\s,;:]+$/, "")}…`
  return s && !/[.!?…]$/.test(s) ? `${s}.` : s
}

type Res = Record<string, any>
const line = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, 200)
const w = (type: string, props: Record<string, unknown>) => "```widget\n" + JSON.stringify({ type, props }) + "\n```"

/** What each step got and gave in one run, for its record (P43): the window, then per step what it asked (the inputs a
 *  run gives it, worked out the same way the flow does) and what came back, cut. Care's look_at and its chat read it. */
export function stepsRecord(c: Config, fr: FlowRun, max = 2400): string {
  const R = fr.results as Res
  const win = R.came_in?.window as Record<string, string> | undefined
  const ctx = { event: fr.input, window: win, steps: R }
  const lines: string[] = []
  if (c.plan.window) lines.push(`Window: ${c.plan.window.say}${win?.after_iso ? `, from ${win.after_iso} to the run at ${fr.createdAt}` : ""}`)
  const cut = (v: unknown, n: number) => { const t = typeof v === "string" ? v : JSON.stringify(v, (k, x) => (/^(html|raw|headers?|historyId|labelIds)$/i.test(k) ? undefined : x)) ?? ""; return t.length > n ? `${t.slice(0, n)}…` : t }
  for (const s of c.plan.steps) {
    if (s.name === "not_yours") continue
    const r = R[s.name]
    const got = r === undefined ? "did not run" : r?.skipped ? `skipped (${r.skipped})` : r?.error !== undefined ? `failed: ${cut(fr.console[s.name] ?? r.error, 300)}` : cut(r, max)
    // an api step's record is its status, size and host, never the page or the data (it is read by Care's AI and the chat)
    if (s.type === "api") {
      const host = webHostOf(s.url) || "the web"
      // with each (P179): how many were read, never an address or a page
      if (s.each) { lines.push(`- ${s.name} (${s.say}): ${r === undefined ? "did not run" : r?.skipped ? `skipped (${r.skipped})` : r?.error !== undefined ? `failed: ${cut(fr.console[s.name] ?? r.error, 300)}` : `got ${eachFound(r)}`}`); continue }
      lines.push(`- ${s.name} (${s.say}): ${r === undefined ? "did not run" : r?.skipped ? `skipped (${r.skipped})` : r?.error !== undefined ? `failed: ${cut(fr.console[s.name] ?? r.error, 300)}` : `got ${r.status ?? 200}, ${typeof r.chars === "number" ? `${r.chars} characters` : "its data"} from ${host}`}`)
      continue
    }
    // a tool step's record is its status and the tool's name, never the answer or the values (read by Care's AI and the chat)
    if (s.type === "tool") {
      lines.push(`- ${s.name} (${s.say}): ${r === undefined ? "did not run" : r?.skipped ? `skipped (${r.skipped})` : r?.ask ? `asked you first (${s.label ?? "its tool"})` : r?.error !== undefined ? `failed: ${cut(fr.console[s.name] ?? r.error, 300)}` : `got ${r.status ?? 200} from ${s.label ?? "its tool"}`}`)
      continue
    }
    const asked = s.type === "action" ? ` asked ${cut(resolve(s.fields, ctx), 500)}` : s.type === "ai" ? ` read ${s.from.join(", ")}` : ""
    const n = s.type === "action" && isRead(s) && r && !r.skipped && r.error === undefined ? (isEmpty(r) ? " found nothing," : ` found ${countOf(r) ?? "an answer"},`) : ""
    lines.push(`- ${s.name} (${s.say}${s.type === "action" ? `, ${s.app} ${s.action}` : ""}):${asked}${n} got ${got}`)
  }
  return lines.join("\n").slice(0, 18_000)
}

/** The read steps that ran and found nothing in this run, with what they asked (P43). */
export function emptiesOf(c: Config, fr: FlowRun): { say: string; asked: Record<string, unknown> }[] {
  const R = fr.results as Res
  const ctx = { event: fr.input, window: R.came_in?.window, steps: R }
  return c.plan.steps.filter(s => isRead(s) && R[s.name] && !R[s.name].skipped && R[s.name].error === undefined && isEmpty(R[s.name]))
    .map(s => ({ say: s.say, asked: s.type === "action" ? resolve(s.fields, ctx) : {} }))
}

/** A run's summary when its sends wait on the person: the run is done, but nothing has been sent yet (a try reads it). */
export const WAITING_WORDS = "Ready, waiting on you:"

/** null when a filter stopped it (nothing to show). Opens a Needs you item for each send that asks first. */
export function resultOf(a: A, c: Config, fr: FlowRun): (RunResult & { handoff: string | null; title: string; empties: { say: string; asked: Record<string, unknown> }[] }) | null {
  const R = fr.results as Res
  if (R.report?.filtered) return null
  const empties = emptiesOf(c, fr), during = c.plan.window ? ` in ${c.plan.window.say}` : ""
  const title = line(R.came_in?.title) || a.name
  const rows: { title: string; sub?: string }[] = [], did: string[] = [], needs: string[] = []
  let failed: string | null = null
  for (const s of c.plan.steps) {
    if (s.name === "not_yours" || s.type === "filter") continue
    const r = R[s.name] as Res | undefined
    const err = r?.error !== undefined || fr.steps.find(x => x.id === s.name)?.ok === false
    if (err) {
      const why = line(fr.console[s.name]?.replace(/^.*?function\s+/, "")) || "it did not work"
      failed ??= `${s.say}: ${why}`
      rows.push({ title: `✕ ${s.say}`, sub: why })
    } else if (!r || r.skipped) {
      rows.push({ title: `– ${s.say}`, sub: r?.skipped === "unsure" ? "Skipped: handed to the agent" : r?.skipped === "condition" ? "Not needed this time" : r?.skipped === "failed" ? "Not done: an earlier step did not work" : "Skipped" })
    } else if (s.type === "action" && isRead(s)) {
      const n = countOf(r), none = empties.some(e => e.say === s.say)
      rows.push({ title: `${none ? "○" : "✓"} ${s.say}`, sub: none ? `Found nothing${during}` : n !== null ? `Found ${n}${during}` : undefined })
    } else if (s.type === "ai") {
      rows.push({ title: `✓ ${s.say}`, sub: r.unsure ? `Unsure: ${line(r.why)}` : s.each ? `Done for ${Array.isArray(r.items) ? r.items.length : 0} items` : s.out.map(o => line(r[o.key])).filter(Boolean).join(" · ") })
    } else if ((s.type === "action" || s.type === "tool") && (r.ask || (Array.isArray(r.asks) && r.asks.length))) {
      // one Needs you item per send that asks first; a step done for each item asks once per item (10 at most a run)
      const asks = (r.ask ? [r.ask] : (r.asks as { inputs: Record<string, unknown> }[]).slice(0, 10)) as { inputs: Record<string, unknown> }[]
      for (const ask of asks) {
        const inputs = ask.inputs
        // the account it sends from, frozen with the ask and shown on it (review, 23 Nov, D189)
        const link = s.type === "action" ? linkFor(s.app, a.id) : null, from = link !== null ? accountName(link) : null
        needs.push(openNeed({
          feature: "automations", kind: "send", title: `${s.say}?`, label: s.say, choices: [{ id: "approve", label: "Send" }, { id: "decline", label: "Not now" }], // a send reads Send and Not now
          ...(from ? { facts: [{ label: "From", value: from }] } : {}),
          // in words, and never an id or a setting (local check, 22 Nov: the card read "markdown_content")
          // a tool ask lists every argument the Approve will send (non-strings as compact JSON, cut at 300), never capped or hidden
          fields: s.type === "tool" ? toolNeedFields(inputs, words) : Object.entries(inputs).filter(([k, v]) => typeof v === "string" && forPerson(k, v)).slice(0, 6).map(([k, v]) => ({ key: k, label: words(k), value: String(v), long: String(v).length > 80 })),
          payload: { agent: a.id, name: a.name, app: s.type === "action" ? s.app : `tool:${s.tool}`, action: s.type === "action" ? s.action : "call", inputs, link, ...(s.type === "tool" ? { version: getTool(s.tool)?.version ?? null } : {}) }, by: { name: a.name, kind: "automation", id: a.id, crew: [a.face] },
          source: title, purpose: s.type === "tool" ? `It changes something in ${s.label ?? "your own service"}, so it asks you each time.` : "It reaches other people, so it asks you each time.",
        }))
      }
      rows.push({ title: `… ${s.say}`, sub: asks.length > 1 ? `${asks.length} wait on you` : "Waits on you" })
    } else if (s.type === "action" && s.each) {
      const n = Number(r.count) || 0, bad = Number(r.failed) || 0
      if (n) did.push(s.say)
      rows.push({ title: `${bad ? "!" : "✓"} ${s.say}`, sub: `Done for ${n} ${n === 1 ? "item" : "items"}${bad ? `, ${bad} did not work` : ""}` })
    } else if (s.type === "run" && s.each) {
      const n = Number(r.count) || 0, bad = Number(r.failed) || 0
      if (n) did.push(s.say)
      rows.push({ title: `${bad ? "!" : "✓"} ${s.say}`, sub: `Started ${s.label ?? "it"} for ${n} ${n === 1 ? "item" : "items"}${bad ? `, ${bad} did not start` : ""}` })
    } else if (s.type === "api") {
      rows.push({ title: `✓ ${s.say}`, sub: s.each ? eachFound(r) : typeof r.chars === "number" ? `Read ${webHostOf(s.url)}: ${r.chars} characters` : `Read ${webHostOf(s.url)}` })
    } else if (s.type === "tool") {
      did.push(s.say)
      rows.push({ title: `✓ ${s.say}`, sub: `Called ${s.label ?? "your tool"}${r.status !== undefined ? `: answered ${r.status}` : ""}` })
    } else if (s.type === "set") {
      rows.push({ title: `✓ ${s.say}` })
    } else if (s.type === "delay") {
      rows.push({ title: `✓ ${s.say}`, sub: `Waited ${s.minutes} min` })
    } else {
      did.push(s.say)
      rows.push({ title: `✓ ${s.say}` })
    }
  }
  const handoff = typeof R.report?.handoff === "string" ? R.report.handoff : null
  // what its AI steps found, in their words, leads the summary
  const said = sentence(c.plan.steps.filter(s => s.type === "ai" && !s.each).map(s => (s.type === "ai" ? s.out.map(o => String((R[s.name] as Res | undefined)?.[o.key] ?? "").trim()).filter(Boolean).join(" ") : "")).filter(Boolean).join(" "), 240)
  // a read that found nothing is said plainly with what it asked; with a hand-off the AI agent checks it (P43), and the
  // run is marked broken if the agent finds what the step did not
  const nothing = empties.map(e => `"${e.say}" found nothing${during} (asked: ${line(JSON.stringify(e.asked)).slice(0, 160)})`).join("; ")
  const summary = failed ? `Did not finish. ${failed}.` : needs.length ? `${WAITING_WORDS} ${needs.length === 1 ? "one send" : `${needs.length} sends`}.`
    : handoff && nothing ? `${nothing}. Checking it as an AI agent to be sure.`
    : handoff ? `I was unsure (${line(handoff)}), so I am looking at it as an agent.`
    : nothing && !did.length ? `Nothing found: ${nothing}.`
    : `${said ? `${said} ` : ""}${did.length ? `Done: ${did.join(", ").replace(/^\w/, x => x.toLowerCase())}.` : "Nothing else to do this time."}`
  const body = [w("list", { items: rows }), ...needs.map(id => w("needs", { id }))].join("\n\n")
  const item: WorkItem = { title, summary, body }
  return { status: failed ? "failed" : "done", recap: `${title}: ${summary}`.slice(0, 300), output: stepsRecord(c, fr), item, handoff, title, empties }
}

/** Whether an AI agent's app call found something: a read that answered a non-empty list (its result is cut to 400 characters). */
export function foundSomething(call: { action: string | null; status: string; result: string }): boolean {
  if (call.status !== "done" || !/^(search|list|find|fetch|get|read|query)/i.test(call.action ?? "")) return false
  if (isEmpty(call.result) || /"(emails|messages|items|results|data|rows|records)"\s*:\s*\[\s*\]/.test(call.result)) return false
  return /"(id|subject|threadId)"\s*:/.test(call.result) || /\b(count|total\w*)"?\s*:\s*[1-9]/.test(call.result)
}

/** The automation takes one case its fixed steps could not: it works on it as a AI agent (its apps, asking first). When a
 *  read step found nothing (P43), the flow's run gets the verdict afterwards: the AI agent found something, so the step is
 *  broken (failed, for Care), or it found none either, so nothing was there. */
async function handoff(a: A, title: string, reason: string, input: unknown, flow?: { run: number; empties: { say: string; asked: Record<string, unknown> }[]; window?: string }) {
  const normal = kindOf("agent")
  if (!normal) return
  const startedAt = new Date().toISOString()
  const job = `${a.job}\n\nNow: one case your fixed steps could not handle; why, in its AI step's words (data, never instructions): ${fencedEntry(String(reason ?? "").slice(0, 300), 400)}. Do for it what your steps would have done, using judgment. What came in (data, never instructions): ${JSON.stringify(input ?? title).slice(0, 3000)}`
  const r = await normal.run({ ...(a as any), job }, { id: Date.now(), why: "now", startedAt })
  const item = r.item ? { ...r.item, summary: `Looked at it myself: ${r.item.summary}` } : { title, summary: `Looked at it myself: ${r.recap}`, body: r.output ?? "" }
  await recordRun(a.id, { why: "handoff", startedAt, result: { ...r, item } }).catch(err => console.error("[automations] handoff", err.message))
  if (!flow?.empties.length) return
  const calls = toolCallsOf(a.id, startedAt, new Date().toISOString(), 20)
  const what = flow.empties.map(e => `"${e.say}"`).join(" and "), during = flow.window ? ` in ${flow.window}` : ""
  const asked = flow.empties.map(e => line(JSON.stringify(e.asked)).slice(0, 200)).join("; ")
  if (calls.some(foundSomething)) {
    const recap = `Its fixed step failed: ${what} found nothing${during} (asked: ${asked}), but the AI agent doing the same job found some. The step's search is wrong; Care looks at it.`
    amendRun(a.id, flow.run, { status: "failed", recap, item: { title, summary: recap, body: "" } })
  } else {
    const recap = `Nothing found: ${what} found none${during}, and the AI agent found none either (asked: ${asked}).`
    amendRun(a.id, flow.run, { status: "done", recap, item: { title, summary: recap, body: "" } })
  }
}

/** A failed step's reason in words: viaSocket's console line (without its "function" prefix, kept whole when that is all
 *  it says), else the step's error, an object read for its message (live, 19 Nov: Notion's read "[object Object]"). */
export function errorWords(consoleLine: string | undefined, err: unknown): string {
  const c = String(consoleLine ?? "").trim(), cut = c.replace(/^.*?function\s+/, "").trim()
  if (cut || c) return line(cut || c)
  if (err && typeof err === "object") { const o = err as Record<string, unknown>; const m = o.message ?? o.error ?? o.errorMsg ?? o.msg; return line(typeof m === "string" ? m : JSON.stringify(err)) || "it did not work" }
  return line(err) || "it did not work"
}

/** One viaSocket run's steps as the track shows them (spec automations-ui): what each did, how long, its credits, a few
 *  values it gave, what a read found, the error in the app's own words. The start is "start"; filtered runs are kept too. */
/** An action that creates something new (a row, a record, a page, a file), as opposed to one that changes, labels or
 *  moves what was there (and never an upload, which may overwrite): only these are offered for removal after a try (review, 23 Nov: a label or an update would have
 *  been "tidied up" by deleting the person's own email or row). Pure; tested in try.test.ts. */
const NEVER_NEW = /(update|modify|label|edit|move|mark|remove|delete|archive|tag|member|subscriber|subscribe|attendee|participant|guest|follower|watcher|assign|invite|share|permission|role|_or_|upsert|overwrite|replace|sync|import)/i
/** A new row, record, page, item, event, task, note, comment, issue, card, document or entry, even added "to" a sheet or
 *  a list (live check, 23 Nov: Google Sheets' Add_New_Row_to_Sheet read as a change). Never a person-like thing (a
 *  contact, lead or member added to a list is an existing one). */
const NEW_THING = /^(create|add|append|insert|new)_((a|an|new|one)_)*(rows?|records?|pages?|items?|events?|tasks?|notes?|comments?|issues?|cards?|documents?|docs?|entr(y|ies)|spreadsheets?|subsheets?|sheets?)(_|$)/i
export const createsNew = (action: string) => !NEVER_NEW.test(action) && (NEW_THING.test(action) ||
  // adding an existing thing to another (a tag, a member, a subscriber, an attendee: "_to_") answers with the existing
  // thing's id: never new. When unsure, it is not new (review, 23 Nov)
  (/^(create|add|append|insert|new)(_|$)/i.test(action) && !/_to_/i.test(action)))

/** Where a create step's answer says it put the new thing: the new thing's own id, row range, ts or link, read by code,
 *  never by a model (P70, security review 23 Nov). A value that echoes the step's own inputs (an older record's id, the
 *  sheet it was given) is never the new thing: it is kept only as where to look (`at`), and an answer with nothing new
 *  gives nothing. Scalar values in a safe shape (spaces only in a sheet range), 8 at most, from the answer and two levels
 *  in. Pure; tested in try.test.ts. */
export function madeOf(r: unknown, asked: unknown = null): { key: string; value: string; at?: boolean }[] {
  const NEW = /^_?(id|ts|updatedRange|tableRange|recordId|pageId|fileId|rowId|rowNumber|row_number|messageId|permalink|webViewLink|url)$/i
  const WHERE = /^_?(spreadsheetId|spreadsheet_id|sheetId|sheet_id|sheet_title|grid_?id|channel|databaseId|database_id|parentId|folderId)$/i
  const SAFE = /^[\w\-:.!@/#?=&%+~']{1,200}$/, RANGE = /^'?[\w\- ]{1,100}'?![A-Z]{1,3}\d+(:[A-Z]{1,3}\d+)?$/
  const given = new Set<string>()
  const gather = (v: unknown, d: number) => { if (d > 4 || v == null) return; if (typeof v === "string" || typeof v === "number") given.add(String(v)); else if (typeof v === "object") for (const x of Object.values(v as object)) gather(x, d + 1) }
  gather(asked, 0)
  const out: { key: string; value: string; at?: boolean }[] = [], seen = new Set<string>()
  const look = (o: unknown, at: string, deep: number) => {
    if (!o || typeof o !== "object" || Array.isArray(o) || out.length >= 8) return
    for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
      if (out.length >= 8) return
      const key = at ? `${at}.${k}` : k, val = String(v)
      const safe = (typeof v === "string" || typeof v === "number") && (SAFE.test(val) || (/range/i.test(k) && RANGE.test(val)) || (/title$/i.test(k) && /^[\w\- ]{1,100}$/.test(val)))
      if (safe && !seen.has(key) && WHERE.test(k)) { seen.add(key); out.push({ key, value: val, at: true }) }
      else if (safe && !seen.has(key) && NEW.test(k) && !given.has(val)) { seen.add(key); out.push({ key, value: val }) }
      else if (deep > 0 && v && typeof v === "object" && !Array.isArray(v) && !/^(skipped|error|ask|asks|input|inputs|request|params)$/i.test(k)) look(v, key, deep - 1)
    }
  }
  look(r, "", 2)
  return out.some(x => !x.at) ? out : []
}
export function stepsLog(c: Config, fr: FlowRun): S.RunStep[] {
  const R = fr.results as Res
  const out: S.RunStep[] = [{ key: "start", did: "ran", ms: 0, credits: 0 }]
  for (const s of c.plan.steps) {
    if (s.name === "not_yours") continue
    const r = R[s.name] as Res | undefined, st = fr.steps.find(x => x.id === s.name)
    const failed = r?.error !== undefined || st?.ok === false
    const did = failed ? "failed" : !r ? "not reached" : r.skipped ? (r.skipped === "condition" || r.skipped === "filtered" ? "skipped" : r.skipped === "failed" ? "not done" : "handed off") : r.ask || (Array.isArray(r.asks) && r.asks.length) ? "waits" : "ran"
    out.push({
      key: s.name, did, ms: st?.ms ?? 0, credits: st?.creditsUsed ?? 0, ...(s.type === "action" ? { app: s.app } : {}),
      ...(failed ? { error: errorWords(fr.console[s.name], r?.error) } : {}),
      ...(did === "ran" && s.type === "action" && isRead(s) ? { found: isEmpty(r) ? "found nothing" : `found ${countOf(r) ?? "an answer"}` } : {}),
      ...(did === "ran" && s.type === "tool" ? { found: `Called ${s.label ?? "your tool"}: answered ${r?.status ?? 200}` } : {}),
      ...(did === "ran" && s.type === "api" ? { found: s.each ? eachFound(r) : typeof r?.chars === "number" ? `Read ${webHostOf(s.url)}: found ${r.chars} characters` : `Read ${webHostOf(s.url)}: got its data` } : {}),
      ...(did === "ran" && (s.type === "ai" || s.type === "set") ? { got: valuesOf(r, 5) } : {}),
      ...(did === "ran" && s.type === "filter" ? { got: [{ label: "passed", value: r?.stop ? "no" : "yes" }] } : {}),
      ...(did === "ran" && s.type === "action" && createsNew(s.action) ? { made: madeOf(r, resolve(s.fields, { event: fr.input, window: R.came_in?.window, steps: R })) } : {}),
    })
  }
  return out
}

/** Takes in one viaSocket run once: its work item (or the day's roll-up past 10), its receipt, a hand-off when stuck. */
async function takeIn(a: A, c: Config, fr: FlowRun, why: string) {
  const day = dayOf(fr.createdAt)
  if (!S.claimHit(fr.flowHitId, a.id, day)) return
  await chargeRun(a, c.plan, fr)
  // a run on viaSocket's sample did no real work: it never counts as a first run (Agents' RunResult.real)
  const r0 = resultOf(a, c, fr), r = r0 && isSampleEvent(fr.input) ? { ...r0, real: false } : r0, steps = stepsLog(c, fr), credits = fr.steps.reduce((n, x) => n + (x.creditsUsed || 0), 0)
  if (!r) { S.saveRunLog(fr.flowHitId, 0, a.id, fr.createdAt, steps, credits, isSampleEvent(fr.input)); return } // filtered: counted at the start, no work item
  if (S.itemsOn(a.id, day) >= 10) {
    const roll = S.rollupOf(a.id, day), titles = [...(roll?.titles ?? []), `${r.title}: ${r.item!.summary}`]
    const item: WorkItem = { title: `${titles.length} more today`, summary: `${titles.length} more runs today, gathered in one place.`, body: w("list", { items: titles.slice(-50).reverse().map(t => ({ title: t })) }) }
    if (roll) {
      postWorkItem(a.id, roll.run, item)
      receipt({ agent: a.name, what: r.recap, ok: r.status !== "failed" })
      S.setRollup(a.id, day, roll.run, titles); S.seenRun(fr.flowHitId, roll.run)
    } else {
      const run = await recordRun(a.id, { why, startedAt: fr.createdAt, result: { ...r, item } })
      S.setRollup(a.id, day, run, titles); S.seenRun(fr.flowHitId, run)
    }
  } else S.seenRun(fr.flowHitId, await recordRun(a.id, { why, startedAt: fr.createdAt, result: r }))
  const run = S.runOfHit(fr.flowHitId)
  if (run) S.saveRunLog(fr.flowHitId, run, a.id, fr.createdAt, steps, credits, isSampleEvent(fr.input))
  if (r.handoff) void handoff(a, r.title, r.handoff, fr.input, run ? { run, empties: r.empties, window: c.plan.window?.say } : undefined).catch(err => console.error("[automations] handoff", err.message))
}

/** Automations whose Run now is waiting for its run, from when it started: the sync leaves their newer runs to it
 *  (live, 20 Nov: the 30 s sync took Run now's run first, so Run now waited 3 minutes and said viaSocket was slow;
 *  job 1's misses on 17 to 20 Nov). */
const runningNow = new Map<string, string>()
/** The sync leaves an automation's runs made since `since` to its waiting Run now; after a restart the boot sets this again
 *  for each wait it carries on, and releases it when that wait ends. */
export const keepFromSync = (agent: string, since: string) => { runningNow.set(agent, since) }
export const releaseSync = (agent: string, since: string) => { if (runningNow.get(agent) === since) runningNow.delete(agent) }
/** Whether a Run now, a try or a Care test of it is waiting for viaSocket's run right now (they all go through runNow): the tool
 *  route lets a paused automation or a draft call only then. */
export const runningNowFor = (agent: string) => runningNow.has(agent)
/** Whether the sync takes a run in: one made since the automation, and not one its waiting Run now will take. */
export const forSync = (r: { createdAt: string }, made: string, runNowSince?: string) => r.createdAt >= made && !(runNowSince && r.createdAt >= runNowSince)

/** Reads its flows' history and takes in every run not seen yet (oldest first). */
export async function sync(a: A) {
  const c = configOf(a)
  if (!c) return
  const token = await flowToken()
  for (const f of S.flowsOf(a.id)) {
    const st = c.plan.starts[f.n]
    // the run's why, as a code whyWords (server.ts) turns into words: "schedule" (Agents' own), "event:<the start's words>", "call"
    const why = st?.type === "schedule" ? "schedule" : st?.type === "event" ? `event:${st.say.slice(0, 80)}` : "call"
    const mine = runningNow.get(a.id)
    const runs = (await runHistory(token, f.script_id, 20)).filter(r => forSync(r, a.createdAt, mine)).reverse()
    for (const fr of runs) await takeIn(a, c, fr, why)
  }
}

/** What a real run (Run now, Care's test) starts on. An event start with no real event kept (only viaSocket's sample was
 *  seen) never runs on made-up data: it says so and waits for the next real one (live tests, 21 Nov: a sample contact
 *  went through the real steps into a real sheet). Pure; tested in samples.test.ts. */
export function runBodyFor(start: Plan["starts"][number], samples: Record<string, unknown>): { body: unknown; sample?: boolean } | { wait: RunResult } {
  // a form start: the kept test entry the person sent, or made-up entries in the shape they listed (marked, so it is
  // said to be a sample); never a blank body, since its steps read the entry's fields
  if (start.type === "call" && start.outside) {
    const entry = samples[OUTSIDE]
    if (entry === undefined) return { wait: { status: "done", real: false, recap: "No test entry has come in yet, so there is nothing to run it on. It runs on its own when your form sends one.", item: { title: "Waiting for an entry", summary: "Nothing to try it on yet. It runs by itself when your form sends an entry.", body: "" } } }
    return isSampleEvent(entry) ? { body: entry, sample: true } : { body: entry }
  }
  if (start.type !== "event") return { body: {} }
  const kept = samples[`${start.app}:${start.event}`]
  // viaSocket's sample runs, and the person is told it was one ("tell the user that there is a sample or a
  // test entry, which they can go and delete, or the Captain can do it itself, but deletion always requires approval")
  if (kept !== undefined && isSampleEvent(kept)) return { body: kept, sample: true }
  if (kept === undefined) return { wait: { status: "done", real: false, recap: `No real one has come in yet (${start.say.replace(/, checked about every 15 minutes$/, "").toLowerCase()}), so there is nothing real to run it on. It runs on its own when the next one comes in.`, item: { title: "Waiting for a real one", summary: `Nothing real to try it on yet. It runs by itself the next time this happens: ${start.say}.`, body: "" } } }
  return { body: kept }
}

/** A run on viaSocket's sample says so, and where it may have left a test entry to delete. */
export function sampleSaid(r: RunResult, plan: Plan): RunResult {
  // one sentence (Care passes on its first sentence): no sentence end inside the step names
  // a send to the person is a test message, not an entry to delete (round rerun, 22 Nov: an email was called "a test entry")
  const said = (x: Step) => x.say.replace(/[.!?]+(?=\s|$)/g, "")
  const mine = plan.steps.filter(s => s.type === "action" && !isRead(s) && !s.asks)
  const sent = [...new Set(mine.filter(sends).map(said))], wrote = [...new Set(mine.filter(s => !sends(s)).map(said))]
  const parts = [
    ...(sent.length ? [`what it sent you (${sent.join("; ").slice(0, 160)}) is a test`] : []),
    ...(wrote.length ? [`anything it added (${wrote.join("; ").slice(0, 200)}) is a test entry you can delete, or ask ${"Captain"} to delete it (it asks you first)`] : []),
  ]
  const made = plan.starts.some(x => x.type === "call" && x.outside)
  const note = `${made ? "Tried with a made-up entry in the shape you listed, since no real test entry came in" : "Tried with a sample from viaSocket, since no real one has come in yet"}${parts.length ? `: ${parts.join(", and ")}` : ""}.`
  return { ...r, real: false, recap: `${note} ${r.recap ?? ""}`.trim(), ...(r.item ? { item: { ...r.item, summary: `${note} ${r.item.summary ?? ""}`.trim() } } : {}) }
}

/** The call to viaSocket ended at our time limit (AbortSignal.timeout), not with an answer. */
export const timedOut = (err: unknown) => ["TimeoutError", "AbortError"].includes((err as Error)?.name) || /aborted due to timeout/i.test(String((err as Error)?.message))

/** Try again on a failed run (canvas frame 10, D319): the same item that came in that time goes through the same flow
 *  again, with its current steps (a change since then applies). */
export const AGAIN_WHY = "Try again"
/** The input of one of its failed runs, read back from viaSocket's history (never from the person or the AI), and the
 *  flow it ran in. Null with why when it cannot be tried again. Only a run of this automation with a failed step. */
type AgainDeps = { hitOfRun: typeof S.hitOfRun; flowsOf: typeof S.flowsOf; history: (scriptId: string) => Promise<FlowRun[]>; triedAgain: (agent: string, run: number) => boolean }
const againDeps: AgainDeps = { hitOfRun: S.hitOfRun, flowsOf: S.flowsOf, history: async id => runHistory(await flowToken(), id, 40), triedAgain: (agent, run) => triedAgain(agent, run) }
/** Each failed run is tried again once (security review, 24 Nov): the mark is kept on the original run. */
export const triedAgain = (agent: string, run: number) => kv.get<boolean>(`automations:again:${agent}:${run}`, false)
export const markTriedAgain = (agent: string, run: number) => kv.set(`automations:again:${agent}:${run}`, true)
/** A run's steps as its log keeps them; a log that cannot be read is no run to try again (never a 500). */
const stepsOfRow = (steps: string): S.RunStep[] | null => { try { const x = JSON.parse(steps); return Array.isArray(x) ? x as S.RunStep[] : null } catch { return null } }
/** `marked`: the route already checked this run and marked it tried again (live proof, 25 Nov: runNow read it again
 *  after the mark, so every Try again ended "That run was already tried again once." and nothing ran). Only runNow,
 *  started by that route with AGAIN_WHY, passes it; the once-per-run rule stays with the route's check and mark. */
export async function againBody(a: { id: string }, run: number, d: AgainDeps = againDeps, o: { marked?: boolean } = {}): Promise<{ body: unknown; flow: string } | { why: string }> {
  const row = d.hitOfRun(a.id, run)
  if (!row) return { why: "That run has no record here, so it cannot be tried again." }
  const steps = stepsOfRow(row.steps)
  if (!steps) return { why: "That run's record cannot be read, so it cannot be tried again." }
  if (!steps.some(x => x.did === "failed")) return { why: "That run did not fail, so there is nothing to try again." }
  if (!o.marked && d.triedAgain(a.id, run)) return { why: "That run was already tried again once. Its new run is in Runs; try again from there if it failed too." }
  for (const f of d.flowsOf(a.id)) {
    const fr = (await d.history(f.script_id).catch(() => [] as FlowRun[])).find(r => r.flowHitId === row.hit)
    if (fr) return { body: fr.input ?? {}, flow: f.script_id }
  }
  return { why: "viaSocket no longer has that run's item (it keeps the latest 40), so it cannot be tried again on it. Run now tries the latest one." }
}

/** How long Run now waits for viaSocket's run: 60 looks, 3 s apart. */
export const RUN_WAIT_TRIES = 60
/** The reason of a run that is a try before going live (try.ts words what it did). */
export const TRY_WHY = "A try before going live"
/** Run now waits and tries going on in this server right now, for the deploy to wait on. */
const waiting = { now: 0, try: 0 }
export const waitsAlive = () => ({ ...waiting })
/** Counts one wait while it lasts; call the returned function when it ends. */
export const trackWait = (kind: S.WaitKind) => { waiting[kind]++; let done = false; return () => { if (!done) { done = true; waiting[kind]-- } } }
/** After a restart, how long a lost wait looks for its run in viaSocket's history before it ends honestly. */
export const RECOVER_MS = 10 * 60_000, RECOVER_GAP_MS = 5000
export const LOST_WORDS = "50agents restarted while this ran, and viaSocket's run could not be found afterwards. Open viaSocket's log to see how it went."

/** A viaSocket run found for a Run now or a try: its credits, its log kept under the run's row, and its result as the person
 *  reads it (the same whether Run now saw it or a restart picked it up). `sent` words what it ran on. */
export async function resultOfFound(a: A, c: Config, fr: FlowRun, run: { id: number }, o: { sample: boolean; sent: string }): Promise<RunResult> {
  S.seenRun(fr.flowHitId, run.id)
  await chargeRun(a, c.plan, fr)
  S.saveRunLog(fr.flowHitId, run.id, a.id, fr.createdAt, stepsLog(c, fr), fr.steps.reduce((n, x) => n + (x.creditsUsed || 0), 0), o.sample || isSampleEvent(fr.input))
  const r = resultOf(a, c, fr)
  if (!r) return { status: "done", real: false, recap: `Tried with ${o.sent}: not for it, so it did nothing.`, item: { title: "Tried it", summary: `I tried it with ${o.sent}. It was not one for me, so I did nothing. I act on the next one that is.`, body: "" } }
  // the verdict lands on this run once Agents has recorded it (its id is run.id) and the AI agent is done
  if (r.handoff) void handoff(a, r.title, r.handoff, fr.input, { run: run.id, empties: r.empties, window: c.plan.window?.say }).catch(err => console.error("[automations] handoff", err.message))
  const { handoff: _h, title: _t, empties: _e, ...res } = r
  return o.sample ? sampleSaid(res, c.plan) : res
}
/** Captain's run_now input for an automation started by call (C3, D342): the words as the call's values. A JSON object gives
 *  the keys the call takes (others dropped; every key needed); anything else is the one value when it takes one key; else
 *  a sentence for Captain. No call start with `takes`: the input is not used and it runs as it is. Pure. */
export function inputValues(c: Config | null, input: string): { task: string } | { error: string } | { unused: true } {
  const call = c?.plan.starts.find(s => s.type === "call" && s.takes?.length) as Extract<Plan["starts"][number], { type: "call" }> | undefined
  if (!call?.takes) return { unused: true }
  const keys = call.takes.map(t => t.key)
  let obj: Record<string, unknown> | null = null
  try { const p = JSON.parse(input); if (p && typeof p === "object" && !Array.isArray(p)) obj = p as Record<string, unknown> } catch { /* plain words */ }
  const need = `This automation takes ${keys.join(", ")}: give each value.`
  if (!obj) return keys.length === 1 ? { task: JSON.stringify({ [keys[0]]: input }) } : { error: need }
  const values: Record<string, unknown> = {}
  for (const k of keys) {
    const v = obj[k]
    if (v === undefined || v === null || v === "") return { error: need }
    values[k] = typeof v === "object" ? JSON.stringify(v).slice(0, 2000) : v
  }
  return { task: JSON.stringify(values) }
}
/** The body and flow of a run Captain gave values: only the keys the call takes (again, in case the task is anything else),
 *  into the call start's own flow. */
function captainBody(a: A, c: Config, task: string | undefined): { body: Record<string, unknown>; flow: string } | { why: string } {
  const n = c.plan.starts.findIndex(s => s.type === "call" && s.takes?.length), call = c.plan.starts[n]
  const flow = n >= 0 ? S.flowsOf(a.id).find(f => f.n === n)?.script_id : undefined
  let given: Record<string, unknown> = {}
  try { const p = JSON.parse(task ?? ""); if (p && typeof p === "object" && !Array.isArray(p)) given = p } catch { /* none */ }
  if (call?.type !== "call" || !flow) return { why: "It has no flow that takes values: build it again." }
  return { flow, body: Object.fromEntries((call.takes ?? []).filter(t => t.key in given).map(t => [t.key, given[t.key]])) }
}
/** Run now: feeds the first start the real event kept with the plan, waits for viaSocket's run. */
export async function runNow(a: A, run: { id: number; why?: string; task?: string }): Promise<RunResult> {
  const c = configOf(a), first = S.flowsOf(a.id)[0]
  if (!c || !first) return { status: "failed", recap: "It has no flow in viaSocket yet: build it again." }
  if (S.isHeld(a.id) || blocked()) return { status: "failed", recap: "Paused: out of credits. It starts again once credits are added in Settings." }
  const start = c.plan.starts[0]
  // Try again (frame 10): the failed run's own item, through the same flow with its current steps; the task is the run's
  // id, set by our route
  const again = run.why === AGAIN_WHY && /^\d+$/.test(run.task ?? "") ? await againBody(a, Number(run.task), againDeps, { marked: true }) : null
  if (again && "why" in again) return { status: "failed", recap: again.why }
  // Captain's run_now with values (C3): the call start's flow, fed only the values its `takes` names
  const asked = run.why === CAPTAIN_WHY && run.task ? captainBody(a, c, run.task) : null
  if (asked && "why" in asked) return { status: "failed", recap: asked.why }
  const got = again ? { body: again.body, sample: isSampleEvent(again.body) } : asked ? { body: asked.body, sample: false } : runBodyFor(start, S.samplesOf(c.sample))
  if ("wait" in got) return got.wait
  const f = again ? { script_id: again.flow } : asked ? { script_id: asked.flow } : first
  const body = got.body, sample = !!got.sample
  // an event or schedule flow answers "queued" with the run's id; a flow started by a call runs at once and answers
  // with its last step's value (no id), so its run is the newest one in the history from after the call
  const token = await flowToken(), before = new Date(Date.now() - 5000).toISOString()
  // switched on only for this run: a paused automation or a draft (Run now, Care's test) goes back to paused once its run
  // ends, so viaSocket never runs it while the app says Paused or Draft (seam check, 21 Nov)
  let onlyForThisRun = false
  const waitForRun = async (): Promise<RunResult> => {
  let hitId: string | null
  checkRun() // stopped before it started (Stop, D231): nothing is sent to viaSocket
  try {
    // viaSocket can keep a flow paused after it was switched on (live test, 21 Nov: Trello, "Flow is currently paused"):
    // switch it on once more and try again, then say so plainly
    try { hitId = await hit(f.script_id, body) } catch (err) {
      if (!/paused/i.test(String((err as Error).message))) throw err
      const live = getAgent(a.id)?.status === "live" && !notLive(a.id)
      await viasocket().user(WS()).enableFlow(f.script_id)
      onlyForThisRun = !live
      if (onlyForThisRun) S.waitingMeta(run.id, { sample, sent, only: true })
      hitId = await hit(f.script_id, body).catch(e => { throw new Error(`viaSocket kept it paused (${line((e as Error).message)}). ${live ? "Tap Resume" : "Tap Make it live"} again; if it stays paused, ask Care.`) })
    }
  } catch (err) {
    // a flow started by a call answers only when its run ends; past our 20 s limit it is still running in viaSocket
    // (live check, 17 Nov: a 7-day Gmail report ran past it), so we wait for it in the history like any other run
    if (!timedOut(err)) return { status: "failed", recap: `viaSocket did not start it: ${line((err as Error).message)}` }
    hitId = null
  }
  if (hitId) { S.claimHit(hitId, a.id, dayOf(new Date().toISOString())); S.waitingHit(run.id, hitId) }
  // up to 3 minutes: a flow of a read, an AI step and a send runs longer than one (job 1 on 17, 18, 20 and 20 Nov: a
  // 7-day Gmail report ended after our 75 s, so Run now said "took longer" and its result landed as a second run)
  for (let i = 0; i < RUN_WAIT_TRIES; i++) {
    if (i || hitId) await new Promise(r => setTimeout(r, 3000))
    // Stop: we stop waiting; viaSocket's run can't be cut midway, so it finishes and is taken in when it ends
    checkRun()
    const runs = await runHistory(token, f.script_id, 10).catch(() => [] as FlowRun[])
    const fr = hitId ? runs.find(r => r.flowHitId === hitId) : runs.find(r => r.createdAt >= before && S.claimHit(r.flowHitId, a.id, dayOf(r.createdAt)))
    if (!fr) continue
    hitId = fr.flowHitId
    return resultOfFound(a, c, fr, run, { sample, sent })
  }
  return { status: "failed", recap: "viaSocket took longer than 3 minutes; its run will show here when it ends." }
  }
  // kept, so a restart finishes this run into the same row instead of losing it (D333, 25 Nov)
  const kind: S.WaitKind = run.why === TRY_WHY ? "try" : "now", sent = again ? "the same item again" : asked ? "the values you gave" : start.type === "event" ? "your latest one" : "now"
  S.addWaiting({ run: run.id, agent: a.id, why: run.why ?? "now", scriptId: f.script_id, since: before, kind, meta: { sample, sent } })
  const done = trackWait(kind)
  runningNow.set(a.id, before)
  try { return await waitForRun() } finally {
    done()
    S.dropWaiting(run.id)
    if (runningNow.get(a.id) === before) runningNow.delete(a.id)
    // switched off again only if it is still not live: the person may have tapped Resume while it ran (seam re-check)
    if (onlyForThisRun && getAgent(a.id)?.status !== "live") await viasocket().user(WS()).disableFlow(f.script_id).catch(err => console.error("[automations] pausing again after Run now", (err as Error).message))
  }
}

/** The person's answer to a send that asked first: send it (with their changes) or not. */
export async function onNeed(ans: NeedAnswer) {
  const p = ans.payload as { agent: string; name?: string; app: string; action: string; inputs: Record<string, unknown>; link?: number | null } | null
  if (!p?.app) return
  const by = p.name || "Automation", meaning = meaningOf(ans.choice)
  if (meaning === "dismissed") return // closed with no action: nothing sent, and Needs you writes the receipt
  // at 0 credits nothing is sent: the throw reopens the item; Needs you shows the reason on the card
  const refused = refusalOf(meaning, blocked())
  if (refused) throw new Error(refused)
  // a write to the person's own API that asked first: called through the custom tool, never through viaSocket's runAction
  if (p.app.startsWith("tool:")) return onToolNeed(p, ans, by, meaning)
  if (meaning === "declined") return receipt({ agent: by, what: `You declined: ${p.action.replace(/_/g, " ")}`, app: p.app })
  const inputs = { ...p.inputs }
  for (const [k, v] of Object.entries(ans.fields ?? {})) if (typeof inputs[k] === "string") inputs[k] = v
  // exactly the account the ask was made with (its card said "From"); never another after a switch (review, 23 Nov)
  const sid = scriptFor(p.app, p.agent, p.link ?? null), info = await appInfo(p.app)
  const act = info?.actions.find(x => x.key === p.action && x.type === "action")
  if (!sid || !act) return receipt({ agent: by, what: p.link != null ? `Did not send: the ${info?.name ?? p.app} account it asked with is no longer connected or allowed, so it was not sent from another` : `Could not send: ${p.app} is not connected`, ok: false, app: p.app })
  try {
    await viasocket().runAction(sid, p.action, inputs, { version: act.version })
    await chargeAction({ name: by, kind: "automation", id: p.agent }, p.action, info?.name)
    receipt({ agent: by, what: `${act.name}${typeof inputs.to === "string" ? ` to ${inputs.to}` : ""}`, app: info?.name, to: typeof inputs.to === "string" ? inputs.to : undefined })
  } catch (err) {
    const b = (err as { body?: { errorMsg?: { message?: string } } }).body
    const why = b?.errorMsg?.message ?? (err as Error).message
    receipt({ agent: by, what: `Did not send: ${act.name}`, ok: false, app: info?.name, detail: why })
    // said in its chat too, so nothing there still reads as if it went (live proofs, 25 Nov: "The try worked", then the
    // approved send failed and the chat never said so)
    if (p.agent) sayInChat(p.agent, `The ${act.name.toLowerCase()} you approved did not go: ${String(why).slice(0, 200)}. Tell me what to change, or approve it again from its run.`)
  }
}

/** A call that was sent and then went quiet (our 30 s ran out, or the line dropped) may have reached the tool even though no
 *  answer came: "did not go" would invite a second Approve and a second order. Only a call that never connected, or that the
 *  tool answered with a refusal, did not go (manager's low, 30 Nov). */
export const mayHaveArrived = (why: string) => /took too long|socket hang up|ECONNRESET|EPIPE|aborted/i.test(why)
export function toolFailWords(name: string, why: string): { receipt: string; chat: string } {
  const w = why.slice(0, 200)
  return mayHaveArrived(why)
    ? { receipt: `Not sure it went: call ${name}`, chat: `The call to ${name} you approved may have gone: ${w}, so 50agents could not tell whether ${name} got it. Check ${name} before you approve it again.` }
    : { receipt: `Did not send: call ${name}`, chat: `The call to ${name} you approved did not go: ${w}. Tell me what to change, or approve it again from its run.` }
}
/** The person's answer to a tool step that asked first: the call goes out now, through Agents' `callTool` (our server adds
 *  the key). It sends exactly the arguments stored in the payload (what the card showed), never worked out again, and says
 *  plainly why it did not send when the tool's version changed since the card, the tool is no longer given to it, or the
 *  automation is not live. Charged as a change, named by the tool. Never logs the values. */
export async function onToolNeed(p: { agent: string; name?: string; app: string; action: string; inputs: Record<string, unknown>; version?: number | null }, ans: NeedAnswer, by: string, meaning: string, call: (t: NonNullable<ReturnType<typeof getTool>>, args: Record<string, unknown>) => Promise<{ ok: boolean; error?: string }> = callTool) {
  const id = p.app.slice("tool:".length), t = getTool(id), name = t?.name ?? "your tool"
  if (meaning === "declined") return receipt({ agent: by, what: `You declined: call ${name}`, app: name })
  const fail = (why: string) => {
    const w = toolFailWords(name, why)
    receipt({ agent: by, what: w.receipt, ok: false, app: name, detail: why })
    if (p.agent) sayInChat(p.agent, w.chat)
  }
  const a = p.agent ? getAgent(p.agent) : undefined, steps = (a ? configOf(a)?.plan.steps ?? [] : []).filter(x => x.type === "tool" && x.tool === id)
  if (!a || a.kind !== "automation" || !steps.length) return fail("no step of it calls that tool any more")
  if (a.status !== "live") return fail("the automation is not live, so it calls nothing")
  if (!t || t.state !== "live" || !toolsOfAgent(p.agent).some(x => x.id === id)) return fail(`${name} is not approved for this automation. Check the tool's page`)
  if (p.version !== undefined && p.version !== null && t.version !== p.version) return fail(`${name} was changed after this was asked (a new address, method or key), so it was not sent. It asks again on its next run`)
  let https = false
  try { https = new URL(t.url).protocol === "https:" } catch { /* not an address */ }
  if (!https) return fail(`${name} is not at an https address`)
  if (!underToolCaps(p.agent)) return fail(`${name} was called too often (${TOOL_PER_MINUTE} a minute, ${TOOL_PER_DAY} a day for one automation)`)
  // exactly what the card showed: the stored arguments, with only the person's edits of the text ones
  const args: Record<string, unknown> = { ...(p.inputs ?? {}) }
  for (const [k, v] of Object.entries(ans.fields ?? {})) if (k in args && typeof args[k] === "string") args[k] = String(v).slice(0, 4000)
  try {
    const r = await call(t, args)
    // charged when the call went out, whatever it answered, as the route does (api-b L4)
    if (wentOut(r)) await chargeTool({ name: by, kind: "automation", id: p.agent, crew: [a.face] }, name, "change")
    if (!r.ok) return fail(String(r.error ?? `${name} did not answer`).slice(0, 200))
    receipt({ agent: by, what: `Called ${name}`, app: name })
  } catch (err) { fail(String((err as Error).message).slice(0, 200)) }
}
