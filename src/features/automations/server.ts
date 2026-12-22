// Automations: the agent kind for the same steps every time, hybrid: fixed steps, AI only in a step that
// needs judgment, and the automation working as a AI agent on a case its steps cannot handle. Each one runs as
// viaSocket flows (one per start: an app event, a schedule, or a call). Plugs into Agents with registerKind; lends Chief
// no tools (draft_agent and change_agent do it). Notes: CLAUDE.md.
import { kv } from "@/server/db"
import { isScheduleStart, ranOn } from "./testedon"
import { blocked } from "@/server/ai"
import { Hono } from "hono"
import type { Feature } from "@/server/feature"
import { atLeast, eachWorkspace, operator, person, ws } from "@/server/workspace"
import { switchesFor } from "./server/v2"
import { systemsOn, SYS_ID, groupFor, actsOnSystem, afterOf, setSystemName, systemOf, afterPartDeleted, partsToSwitch, systemAfterReplace, inSystemSwitch, linkSecond, partOfAgent, setPartAgent, splitLine, switchesTogether, systemOfAgent, systemOfDraft, togetherTo, unbuiltRefusal, worksWithWords } from "./server/system"
import { wordsOf } from "./server/store"
import { type AgentKind, plansOfChat, agentsOfKind, deleteAgent, draftOfAgent, amendVersion, jobWithout, staleJob, careFix, changeAgentAs, draftConfig, draftStatus, getAgent, instructionsOf, kindOf, registerKind, runsWithOutput, runWith, runsOfAgent, sayInChat, setStatusInRequest } from "@/features/agents/server"
import { recentTasks } from "@/features/tasks/server"
import { answerBuild, answerQuestion, buildDone, buildsAlive, buildView, dayWords, isDayWords, failCutOff, markCarried, resumeBuilds, sharedMoveRefusal, startBuild } from "./server/builder"
import { optionsFor } from "./server/options"
import { caps, capsError, setCaps } from "./server/caps"
import { receipt } from "@/features/activity/server"
import { CATCH_HEADER, N as FORM_N, addressOf, catchEntry, cleanAddresses, readCapped, rowsOf } from "./server/form"
import { inFlight, resumeChanges } from "./server/resume"
import { recoverWaits } from "./server/recover"
import { AGAIN_WHY, formEntryKey, runningNowFor, toolInfos, inputValues, againBody, markTriedAgain, triedAgain, buildFlows, configOf, slowAnswer, dayOf, notLive, onNeed, runNow, setFlows, setNotLive, sync, waitsAlive, type Config } from "./server/run"
import { appInfo, reaskAfterSwitch } from "./server/design"
import { chargeTool, setupCredits, draftCredits } from "./server/credits"
import { testOf, trackOf, type AppRef, type ChangeTest } from "./server/track"
import { apiHostProblem, isRead, planNextRun, type Plan } from "./server/plan"
import { workspaceTz } from "@/features/settings/server"
import { lookup as dnsLookup } from "node:dns/promises"
import { isPrivate, netWords, request as webRequest } from "../agents/server/harness/net"
import { checkOf, testedOf } from "./server/built-check"
import { changesOfSteps, chatContext, stepsChanged, TRIAL_HOW, TRIAL_SHAPE, trialFound, trialRun } from "./server/chat"
import * as S from "./server/store"
import { isApiCall, webCall } from "./server/web"
import { applyToolAsks, dropToolKey, isOwnTool, okToolKey, knownTools, scopedHeaderOk, setOwnTool, toolCall, toolWrites, TOOL_BODY_MAX, TOOL_KEY_HEADER } from "./server/tool"
import { agentsOfTool, allTools, callTool, forgetAgentTools, getTool, toolsOfAgent } from "@/features/agents/server/harness/custom"
import { enforce, HELD_WORDS, personSet } from "./server/hold"
import { CHIEF } from "@/lib/product"
import { accountAddresses, accountsFor, dropPins, keepDraftAccounts, onAccountChange, pinAccount, unpin } from "@/features/connections/server"
import { cleanupRun, CLEANUP_WHY, closeTry, NO_PLACE_KIND, offerTry, onTry, TRY_KIND } from "./server/try"

const NAMES: Record<string, string> = { sun: "Sunday", mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday" }
function scheduleWords(w: { type: string; days?: string[]; time?: string }) {
  if (w.type !== "schedule" || !w.days?.length || !w.time) return "on a schedule"
  const k = w.days.join(","), t = w.time.replace(/^0/, "")
  const days = k === "sun,mon,tue,wed,thu,fri,sat" ? "Every day" : k === "mon,tue,wed,thu,fri" ? "Weekdays" : w.days.length === 1 ? `Every ${NAMES[w.days[0]]}` : w.days.map(d => NAMES[d]).join(", ")
  return `${days} at ${t}`
}


/** A schedule's start in the words of its time now: a new time changes only the start (onChange), so the plan's words for
 *  it are its first time (changes tester, 21 Nov: "How it works" said 9:00 AM for minutes after a change to 10:00). */
/** A run with nothing to do: stopped at the start, or its filter said no (round rerun, 22 Nov: Run now's "not for it, so it
 *  did nothing" is kept with its run's id, so Overview counted it under "Did something"). */
const idle = (l: { run: number; steps: S.RunStep[] }) => !l.run || l.steps.some(x => x.got?.some(g => g.label === "passed" && g.value === "no"))
const timeNow = (plan: Config["plan"], wake: Parameters<typeof scheduleWords>[0]) =>
  wake.type === "schedule" ? { ...plan, starts: plan.starts.map(s => s.type === "schedule" && !s.every_hours && !s.every_minutes ? { ...s, say: scheduleWords(wake) } : s) } : plan
/** A change to an automation (Agents' onChange): a new plan rebuilds its flows, a new time resets its start, new words
 *  start the builder (changeSteps). Wrapped by the kind's onChange, which closes an open try card once it is taken. */
type OnChange = NonNullable<AgentKind["onChange"]>
async function changeIt(...[before, after, ctx]: Parameters<OnChange>): ReturnType<OnChange> {
    const old = configOf(before), next = configOf(after), flows = S.flowsOf(after.id).length > 0
    // a new plan (the builder's, below, or an Undo): its flows are made to match
    if (JSON.stringify(after.config) !== JSON.stringify(before.config)) { if (next && flows) await buildFlows(after, next); return }
    // a new time is only its start
    if (old && flows && JSON.stringify(after.wake) !== JSON.stringify(before.wake)) await buildFlows(after, old)
    const ins = (after as typeof after & { instructions?: string }).instructions
    if (ins === undefined || !old) return
    // words the steps were already built from (an Undo back to them): nothing to work out, and no loop with Care
    if (old.words !== undefined && old.words.trim() === ins.trim()) return
    // new words: the builder works the change out from the plan it runs now, tests it, and says here when it is ready
    const was = await instructionsOf(after.id)
    // who asked for it: a failed change Care made never goes back to Care (the loop, 23 Nov)
    trackChange(after.id, changeSteps(after, old, ins, was, ctx?.version, ctx?.by), ctx?.by)
    return { ...(old as unknown as Record<string, unknown>), changed: "Working out its steps again" }
}

registerKind({
  kind: "automation",
  word: "automation",
  face: "flow",
  faces: ["keeper", "chaser", "booker", "ledger", "sunny"],
  when: "The same steps every time, started by an app event (a new email, a new payment), a schedule, or when asked. Fixed steps, with an AI step only where judgment is needed (what someone wants, sorting); a case it cannot handle goes to it working as a AI agent. Fast and nearly free. Prefer it over a AI agent whenever the steps are the same each time.",
  ownTimer: true,
  // P184: its card's next run follows its own plan's schedule. Every 15 minutes or every N hours lives only in the
  // plan, so the wake's days and time were wrong or empty ("next run tomorrow 9:00" for one that runs every 15 minutes).
  // A plan with no schedule start (an event or a call) has no next run; days and a time keep the wake's.
  nextRun: a => { const c = configOf(a); return c ? planNextRun(c.plan, Date.now(), workspaceTz()) : undefined },
  // C3: Captain's run_now input is the values of a start by call
  takes: (a, input) => inputValues(configOf(a), input),
  // its build ends as a draft: the plan was already tested on real data with every send held back, so nothing runs
  // until the person taps Make it live (the team, 18 Nov; round 1: a first run sent Friday's reminder on a Tuesday)
  liveByPerson: true,
  // C2: what its build tested, for Captain's "This chat so far". Read only: the build's test and the read steps it tried.
  builtCheck: a => {
    const c = configOf(a)
    return checkOf(testedOf(c?.build ? S.getBuild(c.build)?.track : null), c?.tried ?? [])
  },
  facts: a => {
    const c = configOf(a)
    const asks = c?.plan.steps.some(s => s.type === "action" && s.asks)
    return {
      steps: c?.steps,
      alone: `Reading, its AI steps, and sending to you${asks ? "" : " (all it sends)"}`,
      asks: asks ? "Sending to anyone else: each time, in Needs you" : "Nothing: it only sends to you, as approved with its plan",
    }
  },
  whyWords: why => why === "event" ? "Something came in" : why === "handoff" ? "Looked at it as an agent" : why === "cleanup" ? "Tidying up after the try" : why === AGAIN_WHY ? "Tried again on the same item" : why === "A try before going live" ? "A try before going live" : why === "call" ? "Asked to run" : why.startsWith("event:") ? why.slice(6).replace(/^when\s+/i, "").replace(/^\w/, x => x.toUpperCase()) : undefined,
  // the builder (harness batch 2): draft_agent answers at once, the card shows the build's progress, and Build it waits
  // until it is ready (Agents' live hook). A change made in its chat goes through the same builder (onChange).
  async plan(b, spec, { draft }) {
    // two automations that work together (D359 step 2): only with AUTOMATIONS_SYSTEMS=1. The second's instructions name the
    // first ("Builds after draft-…"); the id is checked against our own store (P70), the phrase is always stripped when on
    // (the person never sees an id), and the link is kept in the record. Off: nothing here runs, the plan is as before.
    let system: { id: string; n: number } | undefined
    if (systemsOn()) {
      // drafted again after a question: the part moves to this draft, and a later part keeps waiting on it
      // only a part that waits on another one waits again (the first part just builds)
      const replaced = typeof b.replaces === "string" && /^draft-[a-z0-9]{6,40}$/.test(b.replaces) ? systemAfterReplace(b.replaces, draft) : null
      if (replaced) system = replaced
      const link = afterOf(spec.instructions)
      if (link.follows) {
        spec.instructions = link.words
        const first = link.follows, cfg = draftConfig(first) as { building?: string; build?: string } | null
        if (cfg && draftStatus(first) === "open") {
          const firstName = (wordsOf(String(cfg.build ?? cfg.building ?? "")) as { name?: string } | null)?.name
          system = linkSecond(first, draft, spec.name, firstName, link.together)
        }
      }
    }
    const id = startBuild({ name: spec.name, job: spec.job, steps: spec.steps, instructions: spec.instructions, ...(system ? { system } : {}), apps: spec.apps, schedule: spec.wake.type === "schedule" ? scheduleWords(spec.wake) : null, wake: spec.wake.type === "schedule" ? { days: spec.wake.days, time: spec.wake.time } : null, starts: typeof b.starts === "string" ? b.starts.slice(0, 300) : undefined, ...(typeof b.replaces === "string" && /^draft-[a-z0-9]{6,40}$/.test(b.replaces) ? { after: b.replaces } : {}) }, { name: spec.name, kind: "automation", id: draft })
    console.log(`[automations] draft "${spec.name.slice(0, 40)}": building as ${id}`)
    return { steps: ["Planning it now: finding the apps, reading your latest items and testing the steps"], asksFirst: [], config: { building: id } }
  },
  live(spec) {
    const id = typeof spec.config?.building === "string" ? spec.config.building : null
    const v = id ? buildView(id) : null
    if (!v) return null
    const r = v.result as { steps: string[]; asksFirst: string[]; config: Record<string, unknown> } | null
    return { state: v.state, progress: v.progress, question: v.question, error: v.error, ...(v.state === "failed" && v.why ? { why: v.why } : {}), spec: v.state === "ready" && r ? { steps: r.steps, asksFirst: r.asksFirst, config: r.config } : undefined }
  },
  whenWords: ({ wake, config }) => {
    const c = configOf({ config })
    // not worked out yet: a start that is not a schedule is never called one (20 Nov: Captain said "on a schedule" for a new-email start)
    if (!c) return wake.type === "schedule" ? scheduleWords(wake) : "When it happens in the app (the plan card shows how)"
    return c.plan.starts.map((s, i) => { const w = s.type === "schedule" && !s.every_hours && !s.every_minutes ? scheduleWords(wake) : s.say; return i ? w.replace(/^\w/, x => x.toLowerCase()) : w }).join(", or ")
  },
  build: [{
    key: "flow", label: "Setting it up, switched off",
    async do(a) {
      const c = configOf(a)
      if (!c) throw new Error(`It has no plan: ask ${CHIEF} to make it again.`)
      // viaSocket's own words when it is slow or busy read as code; say what happened and that nothing is half-made
      // ("softly tell them and explain what is up", never blaming the person)
      // the accounts its draft read with (picked on a card, else the newest) are the ones it keeps (connections, 23 Nov)
      const draft = draftOfAgent(a.id)
      const refused = draft ? keepDraftAccounts(draft, a.id, [...c.plan.starts.flatMap(x => x.type === "event" ? [x.app] : []), ...c.plan.steps.flatMap(x => x.type === "action" ? [x.app] : [])]) : []
      // the account it was tested with is kept for other AI agents only: say so, never build it on another account
      if (refused.length) throw new Error(`It was tested on ${refused.map(x => `${x.app} (${x.account})`).join(" and ")}, which is set for other agents only. Let it use that account on Connections, then tap Try again.`)
      try { await buildFlows(a, c, { giveTools: true }) } catch (err) {
        const m = String((err as Error).message)
        if (slowAnswer(err)) throw new Error("viaSocket, where it runs, took too long to answer just now, so it is not set up yet. This is usually brief.")
        throw err
      }
      // part of a system: its automation is now on the record, so Make it live can see every part is built (D359 step 5)
      const sys = draft ? systemOfDraft(draft) : null, part = sys?.parts.find(p => p.draft === draft)
      if (sys && part) setPartAgent(sys.id, part.n, a.id)
      // one real try, only on the person's tap: the card asks, nothing runs until they say so
      try { offerTry(a, c.plan, S.samplesOf(c.sample)) } catch (err) { console.error("[automations] offering a try", (err as Error).message) }
      return `${c.plan.starts.length === 1 ? "One start" : `${c.plan.starts.length} starts`}, ${c.plan.steps.length} steps`
    },
  }],
  // a clean-up after a try (try.ts) is the automation working as an AI agent on a fenced list; anything else is Run now
  run: (a, run) => (run.why === CLEANUP_WHY ? cleanupRun(a, run) : runNow(a, run)).catch(err => ({ status: "failed" as const, recap: `It could not run: ${String((err as Error).message).slice(0, 160)}` })),
  // any change that is taken (steps, words, time): an open try card would describe what it no longer is; a change that is
  // refused (it throws) leaves the card as it was (review, 23 Nov)
  async onChange(before, after, ctx) {
    // a system part's steps put back by Undo, or saved by hand, never move a shared sheet the other parts use (step 6b):
    // only a new config whose plan differs is checked; the builder's own change build already checks its plan
    const undoBad = sharedMoveRefusal(before, after)
    if (undoBad) throw new Error(undoBad)
    const r = await changeIt(before, after, ctx)
    closeTry(after.id, "It changed since the card was made")
    return r
  },
  async onStatus(a, status) {
    if (status !== "live" && status !== "paused") return
    // resumed by the person while out of credits: its flows stay paused, and it starts once credits are back
    const to = personSet(a.id, status) === "hold" ? "paused" : status
    // part of a system (D359 steps 5 and 6, only with AUTOMATIONS_SYSTEMS). Going live is refused until every part is built.
    // By a person's own tap, every other part goes live (or is paused) through Agents' own path (`setStatusInRequest`) and
    // this one last, or each goes back as it was (`togetherTo`). A pause acts on the parts that run now; a paused or unbuilt
    // one is left as it is. A sibling's nested onStatus switches only its own flows. A path with no person (Care's pause, a
    // timer) switches only this part; the credits hold (hold.ts) never comes here, it calls setFlows itself. Resumed while
    // out of credits (`to` paused, `status` live) is no pause by the person: only this part's flows, as before.
    const sys = actsOnSystem(to, status) ? systemOfAgent(a.id) : null
    const me = sys?.parts.find(p => p.agent === a.id)
    if (sys && me && to === "live") { const refusal = unbuiltRefusal(sys.parts, me.n); if (refusal) throw new Error(refusal) }
    const parts = sys && me ? partsToSwitch(to, sys.parts, me.n, id => getAgent(id)?.status) : []
    const undos = new Map<string, () => Promise<void>>()
    // a sibling's nested onStatus (inside another part's switch) only switches its own flows, and says only viaSocket's reason
    const nested = !!me && inSystemSwitch(a.id)
    const together = switchesTogether({ part: !!(sys && me), person: !!person(), nested })
    const refused = together && me
      ? await togetherTo(to, parts, me.n, { self: () => setFlows(a, to),
          on: id => setStatusInRequest(id, to).then(undo => { if (undo) undos.set(id, undo); return { changed: !!undo, refused: [] as string[] } }, err => ({ changed: false, refused: [String((err as Error).message).slice(0, 200)] })),
          off: id => (undos.get(id)?.() ?? Promise.resolve()).then(() => null, err => String((err as Error).message).slice(0, 200)) })
      : await setFlows(a, to)
    // told on its card, never only logged (task 6): viaSocket refused to switch it on
    // together, every refusal and refused put-back is said (a part that could not be switched back is named)
    const rest = together && refused.length > 1 ? `; ${refused.slice(1).join("; ")}` : ""
    const why = to === "live" && refused.length ? `Not running yet: viaSocket did not switch it on (${refused[0]}${rest}). Try again in a minute; if it stays, ask Care.` : null
    setNotLive(a.id, why)
    // Agents puts the status back and tells the person when this throws (agents b5bdb80): never "live" while it is not,
    // and never "paused" while viaSocket still runs it
    if (why) throw new Error(why)
    if (to === "live") closeTry(a.id, "It is live now")
    if (to === "paused" && refused.length) throw new Error(nested ? `viaSocket did not pause it (${refused[0]})` : together
      ? `Not paused, so they keep running together: ${refused[0]}${rest}. Tap Pause again; if it stays, ask Care.`
      : `It is still running: viaSocket did not pause it (${refused[0]}). Tap Pause again; if it stays, ask Care.`)
  },
  // Captain's delete card says the other parts of its system go with it (D359 step 6b, Agents' optional deleteNote)
  deleteNote(a) {
    const sys = systemsOn() ? systemOfAgent(a.id) : null
    const names = (sys?.parts ?? []).filter(p => p.agent && p.agent !== a.id).map(p => getAgent(p.agent!)?.name || p.say || `part ${p.n}`)
    return worksWithWords(names)
  },
  // a system shows as one card on Agents, with its own page; only with AUTOMATIONS_SYSTEMS=1 and two parts or more
  groupOf: a => groupFor(a.id),
  async onDelete(a) {
    dropPins(a.id); closeTry(a.id, "It was deleted"); await setFlows(a, "deleted"); setNotLive(a.id, null); kv.set(formEntryKey(a.id), null)
    // its tool route refuses its flows at once, and it no longer uses any custom tool
    dropToolKey(a.id); forgetAgentTools(a.id)
    // part of a system (D359 step 6, only with AUTOMATIONS_SYSTEMS): by a person's own tap the other parts are deleted too,
    // through Agents' own delete (`deleteTogether`); a half-built one (Stop during Build it) goes back to unbuilt on the
    // record; with no person only this part leaves the record. Never throws: this one's flows are gone already, and a
    // sibling that could not be deleted is said in Activity and kept on the record.
    await afterPartDeleted(a, { on: systemsOn(), person: !!person(), del: deleteAgent, receipt, notLive: setNotLive })
  },
  // its chat sees what each step got and gave, and can run a read step as a trial (P43)
  chatContext: async a => { const c = configOf(a); return c ? chatContext(c, runsWithOutput(a.id, 3)) : "" },
  trial: { how: TRIAL_HOW, shape: TRIAL_SHAPE, run: (a, ask) => trialRun(a, ask) },
})

// Its card and page say why it stopped; Agents shows `held` first, with a sad face. Set here until AgentKind types it.
/** A change asked for in its chat (round 1, 18 Nov: the old planner rewrote the whole plan and dropped steps): the builder
 *  starts from the plan it runs now, changes only what was asked, tests it on real data with sends held back, and the
 *  result lands as a version with Undo. Asking or failing is said in its chat; the steps stay as they were. */
type Changed = { ok: true; what: string; version: number; test: ChangeTest | null } | { ok: false; why: string; asking?: boolean; /** refused by the day cap: never handed to Care */ capped?: boolean }
/** Changes of steps still being worked out, per automation: Care waits on it (`settled`) before testing (C7, 20 Nov:
 *  Care ran the old steps, said "it worked", then the change failed). Who waits says the result; with nobody waiting,
 *  the automation says it in its chat and a failure goes to Care, so the person never has to carry it elsewhere. */
const changing = new Map<string, Promise<Changed>>()
/** Try again on a run, while it goes (one at a time per run). */
const againNow = new Set<string>()
/** When each automation last looked a run up for Try again (a small rate limit on viaSocket history calls). */
const againAt = new Map<string, number>(), AGAIN_GAP_MS = 5000
/** The change build of each automation while it runs (its chat shows its progress and any set-up card). */
const changeBuilds = new Map<string, string>()
const waited = new Set<string>()
/** Follows a change to its end: Care's `settled` waits on it, its chat line is said, and only then is its pending record
 *  dropped (D333: a restart before that carries it on, see resumeChanges). */
function trackChange(id: string, work: Promise<Changed>, by?: string) {
  const p = work.catch(err => ({ ok: false as const, why: String((err as Error).message).slice(0, 200) }))
  changing.set(id, p)
  void p.then(r => afterChange(id, r, by).then(() => { S.dropPending(id) })).catch(err => console.error(`[automations] ${id} after a change`, (err as Error).message)).finally(() => { if (changing.get(id) === p) changing.delete(id) })
}
/** After a restart, in each workspace (D333, 25 Nov): every change that was waiting on its build is followed again, its
 *  result landed (or its failure said) and its chat line said, the same as if the server had not stopped. One that had
 *  already landed only says its line. */
export const followPending = () => resumeChanges<Changed>({
  pending: S.pendingChanges(), following: id => changing.has(id), exists: id => !!getAgent(id), asking: b => S.getBuild(b)?.state === "asking",
  land: (p, told) => waitAndLand(p.agent, p.build, p.old as Config, p.version ?? undefined, told), follow: trackChange, drop: S.dropPending, claim: S.claimPending,
})
export async function settled(id: string): Promise<string | null> {
  const p = changing.get(id)
  if (!p) return null
  waited.add(id)
  const r = await p
  return r.ok ? null : r.why
}
/** settled(), with what the change it waited on was tested on: `{ ok: true, test }` once landed (test null when there was
 *  no change to wait on), `{ ok: false, why }` when it did not land. For Care's fix check (harness 3b), loaded by path. */
export async function settledTest(id: string): Promise<{ ok: true; test: ChangeTest | null } | { ok: false; why: string }> {
  const p = changing.get(id)
  if (!p) return { ok: true, test: null }
  waited.add(id)
  const r = await p
  return r.ok ? { ok: true, test: r.test } : { ok: false, why: r.why }
}
async function afterChange(id: string, r: Changed, by?: string) {
  const someoneWaits = waited.delete(id)
  if (!getAgent(id)) return
  // said as it was: real data, or made-up items in its real shape when nothing real was there (Care builder, 23 Nov)
  // the version's card is under the message the change was asked in; the done line says so in words and, when that card is
  // already in the chat, does not show it a second time (live proofs, 25 Nov); a change nobody posted a card for still gets it here
  if (r.ok) return void sayInChat(id, `My steps are changed and tested ${r.test?.real === false ? "on made-up items in its real format, nothing sent" : `${ranOn(undefined, isScheduleStart((() => { const a = getAgent(id); return a ? configOf(a)?.plan.starts : undefined })()))}, nothing sent`}${r.what ? `: ${r.what}` : ""}.`, { version: S.versionShown(id, r.version) ? null : r.version })
  if (r.asking) return void sayInChat(id, `To change my steps I need one answer: ${r.why}`)
  if (someoneWaits) return // Care asked for it: Care takes it back and says so
  // the day's limit for changes was reached: said here, never handed to Care, whose fix would be one more change (burn, 23 Nov)
  if (r.capped) return void sayInChat(id, r.why)
  // the loop (Testing 16, 23 Nov): a failed change went to Care as a new ask, Care's fix was another change build that
  // failed and asked Care again, 8 builds in 29 minutes. Care never gets back a change it made itself, and at most one
  // hand-off per automation in 6 hours, whoever asked (`handToCare`)
  const care = S.handToCare(id, by) ? await careFix() : null
  const handed = care?.fixInBackground?.(id, `A change to its steps could not be made: ${r.why}. Its steps are as before. Find why and make the change work.`, { by: "care", reportTo: id })
  if (handed) S.markHandedToCare(id)
  sayInChat(id, `I could not change my steps yet (${r.why}); they are as before.${handed ? " Care is on it and reports here." : ` Ask ${CHIEF} to look at it.`}`)
}
async function changeSteps(a: { id: string; name: string; job: string; face: string; apps: string[]; wake: { type: string; days?: string[]; time?: string } }, old: Config, ins: string, was: string, n?: number, by?: string): Promise<Changed> {
  // every change is a new build: together they stop at the day's limit, before one more starts (credits burn, 23 Nov)
  const day = caps().day
  if (S.dayBuildSpend(a.id) >= day) return { ok: false, why: dayWords(day), capped: true }
  const id = startBuild({
    name: a.name, job: a.job, steps: old.steps, instructions: ins, apps: a.apps, schedule: a.wake.type === "schedule" ? scheduleWords(a.wake) : null,
    wake: a.wake.type === "schedule" ? { days: a.wake.days, time: a.wake.time } : null, self: a.id, ...partOfAgent(a.id), // a built part keeps its shared things (D359 step 6)
    from: { plan: old.plan, samples: S.samplesOf(old.sample), picked: old.picked ?? [], change: `Its words were: ${was.slice(0, 1500)}\nNow they are: ${ins.slice(0, 1500)}` },
  }, { name: a.name, kind: "automation", id: a.id, crew: [a.face] })
  // kept, so a restart while it builds still lands it
  S.setPending({ agent: a.id, build: id, old, version: n, by })
  return waitAndLand(a.id, id, old, n)
}
/** Waits for the change's build (through the person's cards) and lands it; the result is kept for a restart in between. */
async function waitAndLand(agentId: string, id: string, old: Config, n?: number, told = false): Promise<Changed> {
  const r = await waitForBuild(agentId, id, told) ?? await landChange(agentId, id, old, n)
  S.setPendingResult(agentId, r)
  return r
}
/** Null once the build ended and the change can land; else why it cannot. */
async function waitForBuild(agentId: string, id: string, told: boolean): Promise<Changed | null> {
  // cards for changes (20 Nov): a change that needs a new pick waits for the person's card in its chat, then goes on
  changeBuilds.set(agentId, id)
  try {
    for (;;) {
      await buildDone(id)
      const w = S.getBuild(id)
      if (!(w?.state === "asking" && w.setup && !(w.setup as { answers?: unknown }).answers)) return null
      // a change Care asked for cannot choose for the person: it says so and Care asks them
      if (waited.has(agentId)) return { ok: false, why: "the change needs the person to pick something on its card" }
      if (!told) { told = true; sayInChat(agentId, "To make this change I need you to pick something: it's on the card below. The rest stays as it is.") }
      for (let i = 0; i < 2400 && getAgent(agentId) && S.getBuild(id)?.state === "asking"; i++) await new Promise(r => setTimeout(r, 3000))
      if (!getAgent(agentId) || S.getBuild(id)?.state === "asking") return { ok: false, why: "nothing was picked on the card in 2 hours" }
    }
  } finally { if (changeBuilds.get(agentId) === id) changeBuilds.delete(agentId) }
}
/** The landing after the build ended: the new steps become the automation's version (D333: split out of changeSteps so a
 *  restart can run it). `a.id` is the automation. */
async function landChange(agentId: string, id: string, old: Config, n?: number): Promise<Changed> {
  const a = { id: agentId }
  const b = buildView(id), cfg = (b?.result as { config?: Config } | null)?.config
  if (!getAgent(a.id)) return { ok: false, why: "it was deleted" }
  if (b?.state === "ready" && cfg) {
    const what = stepsChanged(old, cfg)
    // one change, one version (rerun, 22 Nov: a chat change wrote two, both "Steps changed"): the new steps go into the
    // version the person's change made, so Undo takes back the whole change; if another change came first, a version of its own
    const words = `Steps changed${what ? `: ${what}` : ""}`
    // amendVersion writes the config without calling onChange, so its flows are rebuilt here first (changeAgentAs would have)
    const now = getAgent(a.id)
    if (n && now && S.flowsOf(a.id).length) await buildFlows({ ...now, config: cfg as unknown as Record<string, unknown> } as Parameters<typeof buildFlows>[0], cfg)
    // its apps are the new plan's, and its job line drops an app it no longer has (P189, 9 Dec: after "Remove Slack" its
    // record, Connections and its page still said Slack)
    const apps = planAppsOf(cfg), job = now && apps.length ? jobAfter(now.job, now.apps, apps) : null
    const more = { ...(apps.length ? { apps } : {}), ...(job ? { job } : {}) }
    const amended = n ? await amendVersion(a.id, n, words, { config: cfg as unknown as Record<string, unknown>, ...more }) : "no version"
    const version = typeof amended === "number" ? amended : await changeAgentAs(a.id, { config: cfg as unknown as Record<string, unknown>, ...more }, "agent", words)
    // which steps it changed, as data, for its version card (frame 11): with what the change's test held back on each
    try {
      const stations = (S.getBuild(id)?.track as { stations?: { key: string; test?: { held?: { inputs?: { label: string; value: string }[] } } }[] } | null)?.stations ?? []
      const changes = changesOfSteps(old, cfg).map(c => { const h = stations.find(x => x.key === c.key)?.test?.held?.inputs; return h?.length ? { ...c, held: h.slice(0, 6) } : c })
      if (typeof version === "number" && changes.length) S.saveChange(a.id, version, changes)
    } catch (err) { console.error(`[automations] ${a.id} change record`, (err as Error).message) }
    return { ok: true, what, version, test: testOf(S.getBuild(id)?.track) }
  }
  if (b?.state === "asking") return { ok: false, why: b.question ?? "a question", asking: true }
  return { ok: false, why: b?.error ?? "planning stopped", ...(isDayWords(b?.error) ? { capped: true } : {}) }
}

/** The apps a plan works in (its app starts and app steps), in order, each once. */
export const planAppsOf = (cfg: Config) => [...new Set([...cfg.plan.starts.flatMap(x => (x.type === "event" ? [x.app] : [])), ...cfg.plan.steps.flatMap(x => (x.type === "action" ? [x.app] : []))].filter(Boolean))]
/** Its job line once apps it named are gone (P189), or null to keep it. */
export function jobAfter(job: string, before: string[], after: string[]): string | null {
  const stale = staleJob(job, before, after)
  return stale.length ? jobWithout(job, stale) : null
}

Object.assign(kindOf("automation")!, { settled, held: (a: { id: string }) => (S.isHeld(a.id) ? HELD_WORDS : notLive(a.id)) })

/** Takes in what every live automation did since the last look (the run that crossed 0 is charged in full here), then
 *  stops them all at 0 credits or starts the ones it stopped once credits are back. */
async function syncAll() {
  const autos = agentsOfKind("automation")
  for (const a of autos) if (a.status === "live") await sync(a).catch(err => console.error(`[automations] sync ${a.id}`, (err as Error).message))
  await enforce(autos)
  // a dropped, replaced or never-built draft's form address ends
  await cleanAddresses().catch(err => console.error("[automations] draft addresses", (err as Error).message))
}
// Settings calls onCredits once each time the workspace runs out or gets credits back, in that workspace (optional: the
// 30 s pass is the fallback), so a top-up starts the held automations at once.
void (async () => {
  try {
    const file = new URL("../settings/server.ts", import.meta.url)
    const st = await import(file.href) as { onCredits?: (fn: (out: boolean) => void) => unknown }
    st.onCredits?.(() => void enforce(agentsOfKind("automation")).catch(err => console.error("[automations] credits", (err as Error).message)))
  } catch { /* no Settings in this copy: the 30 s pass does it */ }
})()
// One pass at a time; a pass that has run over 3 minutes no longer blocks the next (pattern 5: a stalled call must not
// stop automations from pausing at 0 credits or starting again after a top-up).
let syncing = 0
const timer = setInterval(() => {
  if (syncing && Date.now() - syncing < 3 * 60_000) return
  if (syncing) console.error("[automations] a pass ran over 3 minutes; starting the next one anyway")
  const mine = (syncing = Date.now())
  void eachWorkspace(syncAll, "automations sync").finally(() => { if (syncing === mine) syncing = 0 })
}, 30_000)
timer.unref?.()
// a build cut off by a restart (a deploy) says so within about 30 s, on its own timer so a slow sync never holds it up
// (Testing 16, 24 Nov: the person heard nothing for 14 minutes, twice; the shared tick runs only every 5 minutes)
const cutOff = setInterval(() => void eachWorkspace(async () => { failCutOff() }, "automations cut off").catch(() => {}), 30_000)
cutOff.unref?.()
// After a restart (a deploy), once per workspace and before the first cut-off check: the builds a restart cut off carry on
// from their checkpoint instead of failing (D333, 25 Nov: "everything survives a restart"). 5 s after start, so the
// migrations have run; until it is done nothing is failed as cut off.
setTimeout(() => {
  void eachWorkspace(async () => {
    const built = resumeBuilds()
    followPending()
    recoverWaits()
    if (built.length) console.log(`[automations] carried on ${built.length} build(s) after the restart: ${built.join(", ")}`)
  }, "automations resume").catch(() => {}).finally(markCarried)
}, 5_000).unref()

// the account behind an automation changed (reconnected as a new row, re-scoped, allowed again): its flows hold the old
// one, so they are made again; with no account it may use, they stop and its page says why (audit, 23 Nov)
onAccountChange(async (owners, slug) => {
  for (const id of owners) {
    const a = getAgent(id), cfg = a && a.kind === "automation" ? configOf(a) : null
    if (!a || !cfg || !S.flowsOf(a.id).length) continue
    try {
      await buildFlows(a, cfg)
      setNotLive(a.id, null)
      if (a.status === "live") await setFlows(a, "live")
    } catch (err) {
      await setFlows(a, "paused").catch(() => {})
      setNotLive(a.id, `Not running: its ${slug.replace(/-/g, " ")} account is not available to it (${String((err as Error).message).slice(0, 120)}). Reconnect it, or switch account on its page.`)
    }
  }
})

/** One automation build's record for the operator (chat-builds, draft-build): state, progress, question, error, cards, turns,
 *  tests and credits; never the person's data. Runs inside the workspace that holds the draft. */
async function buildRow(workspace: string, draft: string, name: string | null, status: string | null) {
  const cfg = draftConfig(draft) as { build?: string; building?: string } | null, id = String(cfg?.build ?? cfg?.building ?? "")
  const b = id ? S.getBuild(id) : null, got = id ? S.setupOf(id) : null
  // the memo, not the cards' copy of it: a build with no cards keeps only its counts (keepCounts, 9 Dec)
  const memo = (id ? S.memoOf(id) : null) as { testLog?: unknown; turnsAll?: number; asked?: number; tests?: number; tries?: number; searches?: number; strangers?: string[]; turnCredits?: number[]; refusals?: string[]; scope?: unknown } | null
  const setup = got?.setup as { cards?: { app: string; fields?: unknown[]; accounts?: unknown[] }[]; answers?: unknown } | null
  return { workspace, draft, name, status, build: id || null, state: b?.state ?? null, ...(id ? S.buildTimes(id) : {}),
    progress: b?.progress ?? [], question: b?.question ?? null, error: b?.error ?? null,
    cards: setup?.cards?.map(x => ({ app: x.app, fields: x.fields?.length ?? 0, accounts: x.accounts?.length ?? 0 })) ?? null, answered: !!setup?.answers,
    turns: memo?.turnsAll ?? null, askedAgain: memo?.asked ?? 0, tests: memo?.tests ?? null, searches: memo?.searches ?? null, appsLookedAt: memo?.strangers ?? null, turnCredits: memo?.turnCredits ?? null, refusals: memo?.refusals ?? null, scope: memo?.scope ?? null, testLog: memo?.testLog ?? null, credits: await draftCredits(draft) }
}
const api = new Hono()
  // operator only ("add a control in the operator panel for me to adjust this whenever i want"): the builder's
  // credit caps for all of 50agents, a build's and an owner's day, read at every budget check (server/caps.ts)
  .get("/admin/caps", c => {
    if (!operator()) return c.json({ error: "Only whoever runs 50agents can see this." }, 403)
    return c.json(caps())
  })
  .post("/admin/caps", async c => {
    if (!operator()) return c.json({ error: "Only whoever runs 50agents can change this." }, 403)
    const b = await c.req.json<{ build?: unknown; day?: unknown }>().catch(() => ({} as { build?: unknown; day?: unknown }))
    const why = capsError(b)
    if (why) return c.json({ error: why }, 400)
    const was = caps(), now = { build: b.build as number, day: b.day as number }
    setCaps(now)
    const n = (x: number) => x.toLocaleString("en-US")
    receipt({ agent: "50agents", what: `Automation builds may now spend ${n(now.build)} credits a build and ${n(now.day)} a day per person (were ${n(was.build)} and ${n(was.day)}), set by ${person()?.name || "the operator"}` })
    return c.json({ ok: true, ...caps() })
  })
  // operator only, once (P71): in every workspace, the automations whose runs went through with viaSocket's sample event,
  // and the apps they write to, so the people affected can clean up. Names, apps, counts and dates; never the content.
  .get("/admin/sample-runs", async c => {
    if (!operator()) return c.json({ error: "Only whoever runs 50agents can see this." }, 403)
    const out: { workspace: string; automation: string; writesTo: string[]; runs: number; first: string; last: string }[] = []
    await eachWorkspace(async w => {
      await new Promise(r => setImmediate(r)) // a turn for everyone else between workspaces
      for (const r of S.sampleRuns()) {
        const a = getAgent(r.agent), cfg = a ? configOf(a) : null
        out.push({ workspace: w.id, automation: a?.name ?? "(deleted since)", writesTo: [...new Set((cfg?.plan.steps ?? []).filter(s => s.type === "action" && !isRead(s)).map(s => (s as { app: string }).app))], runs: r.runs, first: r.first, last: r.last })
      }
    }, "sample-runs")
    return c.json({ count: out.length, automations: out })
  })
  // operator only (a person's build stuck on "Getting your picks ready" in another workspace): the automation
  // builds of one Captain chat, in whichever workspace owns it, as the screens would show them, with how many turns and
  // credits each took. Read only; the chat id is the one in the person's address bar.
  .get("/admin/chat-builds", async c => {
    if (!operator()) return c.json({ error: "Only whoever runs 50agents can see this." }, 403)
    const chat = c.req.query("chat") ?? ""
    if (!/^chief-[a-z0-9]{6,40}$/.test(chat)) return c.json({ error: "Give ?chat=chief-…" }, 400)
    const out: unknown[] = []
    await eachWorkspace(async w => {
      for (const p of plansOfChat(chat).filter(x => x.kind === "automation")) out.push(await buildRow(w.id, p.draft, p.name, p.status))
    }, "chat-builds")
    return c.json({ chat, builds: out })
  })
  // the same for one draft, in whichever workspace holds it, when its chat is not known (D349, 27 Nov: the spend ledger names
  // the draft, and no route led from it to its build)
  .get("/admin/draft-build", async c => {
    if (!operator()) return c.json({ error: "Only whoever runs 50agents can see this." }, 403)
    const draft = c.req.query("draft") ?? ""
    if (!/^draft-[a-z0-9]{6,40}$/.test(draft)) return c.json({ error: "Give ?draft=draft-…" }, 400)
    const out: unknown[] = []
    await eachWorkspace(async w => { if (draftConfig(draft)) out.push(await buildRow(w.id, draft, null, draftStatus(draft))) }, "draft-build")
    return c.json({ draft, builds: out })
  })
  // runs Agents recorded in the last 7 days that have no steps log, in every workspace (round rerun, 22 Nov: "Runs today 0"
  // next to a Done Run now on a Calendly sample; the hosted log resets on each deploy, so the gap is read from the data).
  // Never the content: which automation, the run, when, why it started and its status.
  // builds running in this server right now, for the deploy to wait on (Testing 16, 24 Nov: two builds died in deploys);
  // a count only, never what they are
  .get("/admin/building", c => {
    // the test login may read it too, so the ship script (scripts/wait-builds.ts) can wait for 0 before a deploy
    if (!operator() && person()?.id !== "smoke") return c.json({ error: "Only whoever runs 50agents can see this." }, 403)
    // everything a restart would interrupt: builds, changes landing (not one waiting on a card), Run now waits, tries
    const w = waitsAlive()
    return c.json(inFlight({ builds: buildsAlive(), changes: [...changing.keys()].filter(id => !changeBuilds.has(id)).length, runs: w.now, tries: w.try }))
  })
  // each AUTOMATIONS_ switch as this server reads it for one workspace, operator only (P194, 10 Dec: emptied switches never
  // reached live and only the build records showed it): on or off, and the value it was given; never another variable
  .get("/admin/switches", c => {
    if (!operator()) return c.json({ error: "Only whoever runs 50agents can see this." }, 403)
    const asked = String(c.req.query("workspace") ?? "").trim()
    if (asked && !/^w-[A-Za-z0-9-]{1,40}$/.test(asked)) return c.json({ error: "Give a workspace id like w-10001." }, 400)
    let here: string | undefined
    try { here = ws().id } catch { here = undefined }
    return c.json(switchesFor(asked || here, process.env, systemsOn))
  })
  // one read of a public page from this server, as an api step's test makes it (29 Nov: a live read failed with an empty reason):
  // the operator only; the page's addresses, the status and how long it took, or why it failed; never the page itself
  .get("/admin/web-probe", async c => {
    if (!operator()) return c.json({ error: "Only whoever runs 50agents can see this." }, 403)
    let u: URL
    const host = String(c.req.query("host") ?? "").trim()
    // a host only (review, 29 Nov): never a path, query, fragment or sign-in that would change what is read
    if (!host || /[/?#@\\\s]/.test(host)) return c.json({ error: "Give a host only, like news.ycombinator.com." }, 400)
    try { u = new URL(`https://${host}/`) } catch { return c.json({ error: "Give a host, like news.ycombinator.com." }, 400) }
    const bad = apiHostProblem(u)
    if (bad) return c.json({ error: bad }, 400)
    // the addresses it resolves to, private ones left out (review, 29 Nov: the probe never maps an internal network)
    const addresses = (await dnsLookup(u.hostname, { all: true }).catch(() => [])).filter(a => !isPrivate(a.address))
    const t0 = Date.now()
    try {
      const r = await webRequest(u.href, { method: "GET", headers: { "user-agent": "50agents-automation/1.0", accept: "text/html" }, maxBytes: 4096, timeoutMs: 20_000 })
      return c.json({ ok: true, status: r.status, ms: Date.now() - t0, addresses })
    } catch (err) { return c.json({ ok: false, error: netWords(err), ms: Date.now() - t0, addresses }) }
  })
  .get("/admin/run-gaps", async c => {
    if (!operator()) return c.json({ error: "Only whoever runs 50agents can see this." }, 403)
    const since = new Date(Date.now() - 7 * 86_400_000).toISOString()
    const out: { workspace: string; automation: string; run: number; startedAt: string; why: string; status: string; ranNothing: boolean }[] = []
    await eachWorkspace(async w => {
      await new Promise(r => setImmediate(r))
      for (const a of agentsOfKind("automation")) {
        const runs = runsWithOutput(a.id, 100).filter(r => r.startedAt >= since && r.status !== "running" && r.why !== "handoff")
        const logged = S.loggedRuns(runs.map(r => r.id))
        for (const r of runs) if (!logged.has(r.id) && out.length < 500) out.push({ workspace: w.id, automation: a.name, run: r.id, startedAt: r.startedAt, why: r.why, status: r.status, ranNothing: /^No real one has come in yet/.test(r.recap ?? "") })
      }
    }, "run-gaps")
    return c.json({ count: out.length, runs: out })
  })
  // which automations are paused for credits, and any pause or resume viaSocket refused (for the checks and Care)
  // automations whose first real run landed in the last day, for Home's "while you were away" (  // the first real run finds you); a live one only, a filtered or sample run never counts
  .get("/firsts", c => {
    const day = Date.now() - 86_400_000
    const firsts = agentsOfKind("automation").filter(a => a.status === "live").flatMap(a => {
      const f = S.firstRealRun(a.id)
      return f.at && Date.parse(f.at) >= day ? [{ id: a.id, name: a.name, at: f.at, runs: f.runs }] : []
    })
    return c.json({ firsts })
  })
  .get("/held", c => c.json({ held: [...S.heldIds()], errors: S.holdErrors() }))
  // what the builder learned here (harness batch 4): lessons it proposed for review, facts it remembered
  .get("/lessons", c => c.json({ proposed: S.lessons(), facts: S.facts(100) }))
  // the builder's latest builds for an automation's name, with the plan once ready (the bench grades these)
  .get("/builds", c => c.json({ builds: S.buildsNamed(String(c.req.query("name") ?? "").slice(0, 80)) }))
  // the track of a plan while it is built and once tested (spec automations-ui): stations with icons, the real item, the test
  .get("/drafts/:id/track", c => {
    const cfg = draftConfig(c.req.param("id")) as { build?: string; building?: string } | null
    const b = cfg ? S.getBuild(String(cfg.build ?? cfg.building ?? "")) : null
    if (!b) return c.json({ error: "no track for this plan" }, 404)
    return c.json({ state: b.state, build: String(cfg!.build ?? cfg!.building), progress: b.progress, question: b.question, error: b.error, track: b.track, setup: b.setup })
  })
  // the person's set-up answers from the plan card (20 Nov): the same build carries on with them
  // a tap on one of the builder's own answers (P151): the same build carries on, every pick kept; never a chat turn
  .post("/drafts/:id/answer", async c => {
    const cfg = draftConfig(c.req.param("id")) as { build?: string; building?: string } | null
    const id = cfg ? String(cfg.build ?? cfg.building ?? "") : ""
    const { answer } = await c.req.json<{ answer?: unknown }>().catch(() => ({ answer: null }))
    if (!id || typeof answer !== "string" || !answer.trim()) return c.json({ error: "Nothing to answer for this plan." }, 400)
    const why = await answerQuestion(id, answer.slice(0, 300))
    return why ? c.json({ error: why }, 409) : c.json({ ok: true })
  })
  .post("/drafts/:id/setup", async c => {
    const cfg = draftConfig(c.req.param("id")) as { build?: string; building?: string } | null
    const id = cfg ? String(cfg.build ?? cfg.building ?? "") : ""
    const { answers } = await c.req.json<{ answers?: unknown }>().catch(() => ({ answers: null }))
    if (!id || !answers || typeof answers !== "object") return c.json({ error: "Nothing to set up for this plan." }, 400)
    const why = await answerBuild(id, answers as Parameters<typeof answerBuild>[1])
    return why ? c.json({ error: why }, 409) : c.json({ ok: true })
  })
  // a form-link start's card: the address and the test entry caught so far, as label and value rows. Read every 3 s.
  .get("/drafts/:id/form", c => {
    const id = c.req.param("id"), f = draftConfig(id) ? S.draftFlowOf(id, FORM_N) : null
    if (!f) return c.json({ error: "no address for this plan" }, 404)
    return c.json({ address: addressOf(f.script), since: f.createdAt, caught: f.entry ? { at: f.entryAt, rows: rowsOf(f.entry) } : null })
  })
  // "Send another": forget the kept entry and wait again
  .post("/drafts/:id/form/clear", c => {
    const id = c.req.param("id")
    return draftConfig(id) && S.clearEntry(id, FORM_N) ? c.json({ ok: true }) : c.json({ error: "no address for this plan" }, 404)
  })
  // a built form start's address and when it last got an entry (its Setup, D334); the address never changes after Build it
  .get("/:id/form", c => {
    const a = getAgent(c.req.param("id")), cfg = a?.kind === "automation" ? configOf(a) : null
    const n = cfg?.plan.starts.findIndex(x => x.type === "call" && x.outside) ?? -1
    const flow = a && n >= 0 ? S.flowsOf(a.id).find(f => f.n === n) : undefined
    if (!a || !flow) return c.json({ form: null })
    return c.json({ form: { address: addressOf(flow.script_id), last: S.lastRunAt(a.id) ?? kv.get<string | null>(formEntryKey(a.id), null) } })
  })
  // a change being worked out, as its chat shows it: progress, and the set-up card while it waits on the person
  .get("/:id/change", c => {
    const id = changeBuilds.get(c.req.param("id")), b = id ? S.getBuild(id) : null
    return c.json(b ? { state: b.state, progress: b.progress.slice(-3), setup: b.setup } : { state: null })
  })
  .post("/:id/change/setup", async c => {
    const id = changeBuilds.get(c.req.param("id"))
    const { answers } = await c.req.json<{ answers?: unknown }>().catch(() => ({ answers: null }))
    if (!id || !answers || typeof answers !== "object") return c.json({ error: "Nothing to set up for this change." }, 400)
    const why = await answerBuild(id, answers as Parameters<typeof answerBuild>[1])
    return why ? c.json({ error: why }, 409) : c.json({ ok: true })
  })
  // which account of an app a plan reads with, picked on its set-up card (connections test, 23 Nov)
  .post("/drafts/:id/account", async c => {
    const id = c.req.param("id"), { app, link } = await c.req.json<{ app?: string; link?: number }>().catch(() => ({} as { app?: string; link?: number }))
    if (!draftConfig(id) || !app || typeof link !== "number") return c.json({ error: "Which plan, app and account?" }, 400)
    return pinAccount(id, app, link) ? c.json({ ok: true, accounts: accountsFor(app, id) }) : c.json({ error: "That account cannot be used here." }, 409)
  })
  .get("/drafts/:id/accounts", c => {
    const id = c.req.param("id"), apps = (c.req.query("apps") ?? "").split(",").map(x => x.trim()).filter(x => /^[a-z0-9-]{1,60}$/.test(x)).slice(0, 8)
    if (!draftConfig(id)) return c.json({ error: "no such plan" }, 404)
    return c.json({ apps: Object.fromEntries(apps.map(a => [a, accountsFor(a, id)])) })
  })
  // the other parts of its system by name, for the words beside Pause and Delete (D359 step 6); none when systems are off
  // a system's own page: its parts with their starts and steps, what they share, today across every part, the latest
  // runs of each and what setting them up cost together. Only with AUTOMATIONS_SYSTEMS=1.
  .get("/systems/:sys", async c => {
    const sys = systemsOn() && SYS_ID.test(c.req.param("sys")) ? systemOf(c.req.param("sys")) : null
    if (!sys) return c.json({ error: "no such group" }, 404)
    const today = dayOf(new Date().toISOString())
    const parts = await Promise.all(sys.parts.map(async p => {
      const a = p.agent ? getAgent(p.agent) : undefined, cfg = a ? configOf(a) : null
      if (!a || !cfg) return { n: p.n, say: p.say, agent: null, starts: null, steps: [], today: 0 }
      const app = await appsOf(cfg.plan)
      const steps = cfg.plan.steps.slice(0, 6).map(st => ({ say: st.say, ...(st.type === "action" ? { app: app(st.app) ?? null } : { mark: st.type }) }))
      const runs = runsOfAgent(a.id, 50).filter(r => dayOf(r.startedAt) === today && r.status !== "running")
      return { n: p.n, say: p.say, agent: a.id, name: a.name, starts: cfg.plan.starts.map(st => st.say).join(" or "), steps, today: runs.length }
    }))
    const all = sys.parts.flatMap(p => (p.agent ? runsOfAgent(p.agent, 30).map(r => ({ ...r, n: p.n })) : []))
    const day = all.filter(r => dayOf(r.startedAt) === today && r.status !== "running")
    const runs = [...all].sort((x, y) => y.startedAt.localeCompare(x.startedAt)).slice(0, 8).map(r => ({ n: r.n, agent: r.agent, id: r.id, status: r.status, recap: r.recap, at: r.endedAt ?? r.startedAt }))
    const costs = await Promise.all(sys.parts.filter(p => p.agent).map(p => setupCredits(p.agent!).catch(() => null)))
    const setup = costs.some(x => typeof x === "number") ? Math.round(costs.reduce<number>((t, x) => t + (typeof x === "number" ? x : 0), 0)) : null
    return c.json({
      id: sys.id, name: sys.name, parts,
      shared: sys.shared.map(x => ({ app: x.app, field: x.field.replace(/_/g, " "), label: x.label ?? String(x.value) })),
      today: { runs: day.length, did: day.filter(r => r.status === "done").length, waits: day.filter(r => r.status === "waits").length, failed: day.filter(r => r.status === "failed").length },
      runs, setup,
    })
  })
  // ⋯ Rename on its page: the person's words, 1 to 60 characters
  .post("/systems/:sys", async c => {
    const id = c.req.param("sys"), sys = systemsOn() && SYS_ID.test(id) ? systemOf(id) : null
    if (!sys) return c.json({ error: "no such group" }, 404)
    const body = (await c.req.json().catch(() => ({}))) as { name?: unknown }
    if (typeof body.name !== "string" || !setSystemName(id, body.name)) return c.json({ error: "Give it a name of 1 to 60 characters." }, 400)
    return c.json({ ok: true, name: systemOf(id)!.name })
  })
  .get("/:id/system", c => {
    const a = getAgent(c.req.param("id"))
    if (!a || a.kind !== "automation") return c.json({ error: "no such automation" }, 404)
    const sys = systemsOn() ? systemOfAgent(a.id) : null
    const names = (sys?.parts ?? []).filter(p => p.agent && p.agent !== a.id).map(p => getAgent(p.agent!)?.name || p.say || `part ${p.n}`)
    return c.json({ with: names, words: worksWithWords(names) })
  })
  // the accounts an automation uses, per app, and switching one: its flows are made again on the new account
  .get("/:id/accounts", c => {
    const a = getAgent(c.req.param("id"))
    if (!a || a.kind !== "automation") return c.json({ error: "no such automation" }, 404)
    return c.json({ apps: a.apps.map(slug => ({ slug, accounts: accountsFor(slug, a.id) })) })
  })
  .post("/:id/account", async c => {
    const a = getAgent(c.req.param("id")), cfg = a ? configOf(a) : null
    const { app, link } = await c.req.json<{ app?: string; link?: number }>().catch(() => ({} as { app?: string; link?: number }))
    if (!a || !cfg || !app || typeof link !== "number" || !a.apps.includes(app)) return c.json({ error: "Which automation, app and account?" }, 400)
    const before = accountsFor(app, a.id).find(x => x.used)?.id
    if (!pinAccount(a.id, app, link)) return c.json({ error: "That account cannot be used here." }, 409)
    // a send that went on its own because it was to the old account's own address asks first now, and its page says so
    // (live check, 23 Nov: after a switch the page still said "it only sends to you" while the flow asked)
    const plan: typeof cfg.plan = structuredClone(cfg.plan)
    const asked = reaskAfterSwitch(plan, app, accountAddresses(app, a.id))
    let next = cfg
    if (asked.length) {
      next = { ...cfg, plan, asksFirst: cfg.asksFirst.map(x => asked.some(say => x.startsWith(`${say}: `)) ? `${x.split(": ")[0]}: asks you each time (it reaches other people)` : x) }
      changeAgentAs(a.id, { config: next as unknown as Record<string, unknown> }, "you", `Switched ${app.replace(/-/g, " ")} account; asks you first now: ${asked.join("; ").slice(0, 200)}`)
    }
    if ((before !== link || asked.length) && S.flowsOf(a.id).length) {
      try { await buildFlows(a, next) } catch (err) {
        if (before !== undefined) pinAccount(a.id, app, before); else unpin(a.id, app) // put it back: the flows still run on the old one
        return c.json({ error: `It could not be switched: ${String((err as Error).message).slice(0, 200)}` }, 502)
      }
    }
    const name = accountsFor(app, a.id).find(x => x.used)?.name
    sayInChat(a.id, `Switched to ${name ?? "the new account"} for ${app.replace(/-/g, " ")}. It runs on that account from now on.`)
    return c.json({ ok: true, accounts: accountsFor(app, a.id) })
  })
  // "This is my own service": the one switch that lets a write through a custom tool go on its own. Only a signed-in
  // person's tap sets it; it is per tool, so it changes every automation using it: each is saved as a version and its flows made again
  .post("/tools/:tool/own", async c => {
    const me = person(), t = getTool(c.req.param("tool"))
    if (!me) return c.json({ error: "Only a signed-in person can change this." }, 403)
    // it lets writes through a tool go without asking in every automation that uses it: an Owner's or Admin's call (api-b L7)
    if (!atLeast("Admin")) return c.json({ error: "Only an Owner or Admin can mark a tool as your own service." }, 403)
    if (!t) return c.json({ error: "No such tool." }, 404)
    const { own } = await c.req.json<{ own?: unknown }>().catch(() => ({} as { own?: unknown }))
    if (typeof own !== "boolean") return c.json({ error: "own is true or false." }, 400)
    setOwnTool(t.id, own)
    receipt({ agent: "50agents", what: own ? `${me.name || "A person"} marked ${t.name} as their own service: automations call it without asking each time` : `${me.name || "A person"} turned off "own service" for ${t.name}: automations ask first again`, app: t.name })
    const failed: string[] = []
    for (const id of agentsOfTool(t.id)) {
      const a = getAgent(id), cfg = a?.kind === "automation" ? configOf(a) : null
      if (!a || !cfg || !cfg.plan.steps.some(s => s.type === "tool" && s.tool === t.id)) continue
      const plan: typeof cfg.plan = structuredClone(cfg.plan)
      const changed = applyToolAsks(plan, knownTools(allTools()))
      if (!changed.length) continue
      const asksFirst = cfg.asksFirst.map(x => { const say = changed.find(sy => x.startsWith(`${sy}: `)); return say ? `${say}: ${own ? "on its own (your own service, approved with this plan)" : `asks you each time (it changes something in ${t.name})`}` : x })
      const next = { ...cfg, plan, asksFirst }
      changeAgentAs(a.id, { config: next as unknown as Record<string, unknown> }, "you", own ? `Calls ${t.name} on its own now` : `Asks you first before calling ${t.name}`)
      if (S.flowsOf(a.id).length) try { await buildFlows(a, next) } catch (err) { failed.push(`${a.name}: ${String((err as Error).message).slice(0, 120)}`) }
      sayInChat(a.id, own ? `${t.name} is marked as your own service, so I call it on my own now.` : `I ask you first before calling ${t.name}, each time.`)
    }
    // the mark stands; a flow that could not be made again is safe either way (an old one still asks, or its call is refused at
    // the route, which looks at the tool's mark itself) until it is built again; said plainly
    if (failed.length) return c.json({ error: `Saved, but one flow could not be made again (${failed[0]}). It keeps asking first until it is: tap Try again on its page.` }, 502)
    return c.json({ ok: true, own })
  })
  // one field's options from the person's account, given what is chosen so far on its card (a tab needs its sheet)
  .post("/options", async c => {
    const b = await c.req.json<{ app?: string; key?: string; field?: string; chosen?: Record<string, unknown>; search?: string; owner?: string }>().catch(() => ({} as Record<string, never>))
    if (!b.app || !b.key || !b.field) return c.json({ error: "app, key and field are needed" }, 400)
    // a plan's lists come from the account it reads with (only a real draft of this workspace names one)
    // a plan's draft, or an automation (a change's cards): its own account's lists (audit, 23 Nov)
    // only while that change waits on its cards: never a way to read through an automation's account at any time (review, 23 Nov)
    const waits = (id: string) => { const bid = changeBuilds.get(id); return !!bid && S.getBuild(bid)?.state === "asking" }
    const owner = typeof b.owner === "string" && (draftConfig(b.owner) || (getAgent(b.owner)?.kind === "automation" && waits(b.owner))) ? b.owner : undefined
    return c.json(await optionsFor(String(b.app), String(b.key), String(b.field), b.chosen && typeof b.chosen === "object" ? b.chosen : {}, b.search ? String(b.search).slice(0, 80) : undefined, owner))
  })
  // its track for its home (spec automations-ui): the stations with icons, and today's count through each, failures marked
  .get("/:id/track", async c => {
    const a = getAgent(c.req.param("id")), cfg = a ? configOf(a) : null
    if (!a || !cfg) return c.json({ error: "no such automation" }, 404)
    const t = trackOf(timeNow(cfg.plan, a.wake), { appOf: await appsOf(cfg.plan), tools: toolInfos() })
    const today = dayOf(new Date().toISOString()), logs = S.runLogsSince(a.id, new Date(Date.now() - 36 * 3_600_000).toISOString()).filter(l => dayOf(l.at) === today)
    // a tool step's switch: whether the person marked its tool their own service
    for (const st of t.stations) if (st.tool) st.own = isOwnTool(st.tool)
    for (const st of t.stations) {
      const key = st.key.startsWith("start") ? "start" : st.key
      st.today = logs.filter(l => l.steps.some(x => x.key === key && ["ran", "waits", "handed off"].includes(x.did))).length
      st.failedToday = logs.filter(l => l.steps.some(x => x.key === key && x.did === "failed")).length
    }
    // "Runs today" agrees with its Runs list (Agents' records): a run whose steps' log is missing still counts (round rerun,
    // 22 Nov: "Runs today 0" next to a Done Run now on a Calendly sample; the cause is logged here to be traced on live)
    const recorded = runsWithOutput(a.id, 60).filter(r => dayOf(r.startedAt) === today && r.status !== "running").length
    if (recorded > logs.length) console.warn(`[automations] ${a.id} track: ${recorded} runs today in Agents, ${logs.length} in the run log`)
    return c.json({ track: t, runs: Math.max(logs.length, recorded), filtered: logs.filter(idle).length, failed: logs.filter(l => l.steps.some(x => x.did === "failed")).length, credits: Math.round(logs.reduce((n, l) => n + l.credits, 0) * 100) / 100 })
  })
  // which steps each change made, by version (frame 11): its chat's and Setup's version cards
  .get("/:id/changes", async c => {
    const a = getAgent(c.req.param("id")), cfg = a ? configOf(a) : null
    if (!a || !cfg) return c.json({ error: "no such automation" }, 404)
    const t = trackOf(timeNow(cfg.plan, a.wake), { appOf: await appsOf(cfg.plan), tools: toolInfos() })
    const marks = Object.fromEntries(t.stations.map(x => [x.key, { mark: x.mark, app: x.app ?? null }]))
    return c.json({ versions: S.changesOf(a.id), marks })
  })
  // its usage (spec automations-ui): runs per day, what they came to, typical time, the steps that did not work and why
  .get("/:id/usage", async c => {
    const a = getAgent(c.req.param("id")), cfg = a ? configOf(a) : null
    if (!a || !cfg) return c.json({ error: "no such automation" }, 404)
    const days = Math.min(90, Math.max(1, Number(c.req.query("days")) || 7))
    const logs = S.runLogsSince(a.id, new Date(Date.now() - days * 86_400_000).toISOString())
    const t = trackOf(timeNow(cfg.plan, a.wake), { appOf: await appsOf(cfg.plan), tools: toolInfos() }), sayOf = (k: string) => t.stations.find(s => s.key === k)?.say ?? k
    const appNameOf = (k: string) => t.stations.find(s => s.key === k)?.app?.name ?? null
    const byDay = new Map<string, { runs: number; failed: number; nothing: number }>()
    for (let i = days - 1; i >= 0; i--) byDay.set(dayOf(new Date(Date.now() - i * 86_400_000).toISOString()), { runs: 0, failed: 0, nothing: 0 })
    const fails = new Map<string, { say: string; app: string | null; times: number; error: string; at: string; run: number }>()
    // where the credits go (frame 13): each step's charge, averaged over the runs it did something in
    const spent = new Map<string, { total: number; runs: number }>()
    for (const l of logs) {
      const d = byDay.get(dayOf(l.at)); const bad = l.steps.find(x => x.did === "failed")
      if (d) { d.runs++; if (bad) d.failed++; else if (idle(l)) d.nothing++ }
      if (bad) { const f = fails.get(bad.key); if (f) f.times++; else fails.set(bad.key, { say: sayOf(bad.key), app: bad.app ?? appNameOf(bad.key), times: 1, error: bad.error ?? "", at: l.at, run: l.run }) }
      for (const x of l.steps) if (x.credits > 0) { const e = spent.get(x.key) ?? { total: 0, runs: 0 }; e.total += x.credits; e.runs++; spent.set(x.key, e) }
    }
    const perStep = t.stations.flatMap(st => { const e = spent.get(st.key) ?? (st.key === "start0" ? spent.get("start") : undefined); return e ? [{ key: st.key, say: st.say, mark: st.mark, app: st.app ?? null, credits: Math.round((e.total / e.runs) * 10) / 10 }] : [] })
    const ms = logs.map(l => l.steps.reduce((n, x) => n + (x.ms || 0), 0)).filter(Boolean).sort((x, y) => x - y)
    const setup = await setupCredits(a.id).catch(() => null)
    return c.json({ setup, days: [...byDay].map(([day, v]) => ({ day, ...v })), runs: logs.length, failed: logs.filter(l => l.steps.some(x => x.did === "failed")).length, nothing: logs.filter(idle).length, typicalMs: ms.length ? ms[Math.floor(ms.length / 2)] : null, failing: [...fails.values()].sort((x, y) => y.times - x.times), perStep })
  })
  // one run's steps, as its log (spec automations-ui): each station with what it did, how long, values, the error
  // Try again on a failed run (canvas frame 10, D319): it runs once more on exactly what came in that time, read back from
  // viaSocket's history by our code. Through Agents' runWith, like Run now: Stop, the credit gate and a send to anyone else
  // asking first all hold. Checked here first, so the person hears at once why it cannot; the run itself goes on in the
  // background and lands in Runs. One at a time per run.
  .post("/:id/runs/:run/again", async c => {
    const a = getAgent(c.req.param("id")), run = Number(c.req.param("run"))
    if (!a || a.kind !== "automation" || !Number.isInteger(run) || run <= 0) return c.json({ error: "no such run" }, 404)
    if (blocked()) return c.json({ error: "Out of credits. Add credits in Settings, then try again." }, 409)
    if (a.status === "building") return c.json({ error: "It is still being built." }, 409)
    // a run of it going now (Run now, its schedule, another Try again): runWith would start nothing (security review, 24 Nov)
    if (runsOfAgent(a.id, 1)[0]?.status === "running") return c.json({ error: "It is running right now. Try again once that run ends." }, 409)
    // a few looks at viaSocket's history a minute at most, per automation
    const last = againAt.get(a.id) ?? 0
    if (Date.now() - last < AGAIN_GAP_MS) return c.json({ error: "Wait a few seconds before trying again." }, 429)
    const key = `${a.id}:${run}`
    if (againNow.has(key)) return c.json({ error: "It is already being tried again." }, 409)
    againNow.add(key); againAt.set(a.id, Date.now()) // taken before the first await, so two taps never both pass
    let started = false
    try {
      const got = await againBody(a, run)
      if ("why" in got) return c.json({ error: got.why }, 409)
      markTriedAgain(a.id, run) // once per failed run, kept on the original run
      started = true
      void runWith(a.id, { why: AGAIN_WHY, task: String(run) })
        .then(r => { if (!r) console.warn(`[automations] ${a.id} try again of ${run}: nothing started (a run was going or credits ran out)`) })
        .catch(err => console.error(`[automations] ${a.id} try again`, (err as Error).message))
        .finally(() => againNow.delete(key))
      return c.json({ ok: true, next: "It is running again on the same item. The new run shows in Runs when it ends." })
    } finally { if (!started) againNow.delete(key) }
  })
  .get("/:id/runs/:run/log", async c => {
    const a = getAgent(c.req.param("id")), cfg = a ? configOf(a) : null, log = S.runLog(Number(c.req.param("run")))
    if (!a || !cfg || !log) return c.json({ error: "no log for this run" }, 404)
    const t = trackOf(timeNow(cfg.plan, a.wake), { appOf: await appsOf(cfg.plan), tools: toolInfos() })
    // `writes`: a step that adds, changes or sends, so Try again can say what it does again; `again`: tried again already
    return c.json({ at: log.at, credits: log.credits, again: triedAgain(a.id, Number(c.req.param("run"))), steps: log.steps.map(s => { const st = t.stations.find(x => x.key === s.key || (s.key === "start" && x.key === "start0")); return { ...s, say: st?.say ?? s.key, mark: st?.mark ?? "app", app: st?.app, ...(st?.writes ? { writes: true } : {}) } }) })
  })
  // pulls an automation's runs now (its screen can call it; the timer does it every 30 s anyway)
  .post("/:id/sync", async c => {
    const a = getAgent(c.req.param("id"))
    if (!a || a.kind !== "automation") return c.json({ error: "no such automation" }, 404)
    await sync(a)
    return c.json({ ok: true })
  })
  // a read step tried once on real data (P43): nothing saved, nothing sent. Body: { step?, hours?, fields?: [{ key, value }] }.
  // Its chat runs the same trial; the live check reads it to know what mail exists before it checks a run's report.
  .post("/:id/trial", async c => {
    const a = getAgent(c.req.param("id"))
    if (!a || a.kind !== "automation") return c.json({ error: "no such automation" }, 404)
    const b = await c.req.json().catch(() => ({})) as Record<string, unknown>
    const r = await trialFound(a, b)
    return typeof r === "string" ? c.json({ ok: false, error: r }, 400) : c.json({ ok: true, ...r })
  })

/** Each app a plan uses, with viaSocket's name and icon (cached by appInfo). */
async function appsOf(plan: Plan): Promise<(slug: string) => AppRef | undefined> {
  const slugs = [...new Set([...plan.steps.flatMap(s => (s.type === "action" ? [s.app] : [])), ...plan.starts.flatMap(s => (s.type === "event" ? [s.app] : []))])]
  const got = new Map<string, AppRef>()
  for (const slug of slugs) { const i = await appInfo(slug).catch(() => null); got.set(slug, { slug, name: i?.name ?? slug, icon: i?.icon, color: i?.color }) }
  return slug => got.get(slug)
}

/** Asks the person made three times or more lately, the same app action each time: offered as an automation. */
function repeats(): string {
  const since = Date.now() - 30 * 86_400_000, groups = new Map<string, string[]>()
  for (const t of recentTasks("chief", 200)) if (t.app && t.action && +new Date(t.at) > since) groups.set(`${t.app} ${t.action}`, [...(groups.get(`${t.app} ${t.action}`) ?? []), t.title])
  const many = [...groups].filter(([, v]) => v.length >= 3)
  return many.length ? `\nAsked again and again (the last 30 days): ${many.map(([k, v]) => `${k}, ${v.length} times ("${v[0]}")`).join("; ")}. When the person asks one of these again, do it, then offer once with a choices widget: "Make it automatic?" A yes is draft_agent with kind "automation".` : ""
}

// The catch hook: a form's test entry, passed on by the draft's own viaSocket flow. Outside sign-in; index.ts lets in
// only the scope header for this draft, and catchEntry needs the draft's random secret too (404 for anything else).
const hooks = new Hono().post("/catch/:draft", async c => {
  const r = await catchEntry(c.req.param("draft"), c.req.header(CATCH_HEADER), () => readCapped(c.req.raw))
  return c.json(r.body, r.status)
})
// A tool step's call: the flow's own header and this build's key, from index.ts (only this automation's route). The plan's
// step names the tool and the fields; the body's are only values. Never logs the body, the values or the answer.
// An api step's read comes the same way (P143): the body names only the step, and our server reads the plan's address with the
// same code the test uses (`webCall`, web.ts), never in viaSocket.
.post("/tool/:automation", async c => {
  const id = c.req.param("automation")
  // a wrong key looks like no route at all, before anything in the body is read; and only this automation's own scoped header,
  // never the workspace's general hook header, which index.ts also lets through (api-b L6)
  if (!scopedHeaderOk(id, c.req.header("x-50agents-tool")) || !okToolKey(id, c.req.header(TOOL_KEY_HEADER))) return c.json({ ok: false, error: "not found" }, 404)
  const raw = await readCapped(c.req.raw, TOOL_BODY_MAX)
  const automation = (x: string) => { const a = getAgent(x), cfg = a ? configOf(a) : null; return a ? { kind: a.kind, status: a.status, plan: cfg?.plan ?? null } : null }
  if (isApiCall(automation(id)?.plan, raw)) {
    const w = await webCall(id, c.req.header(TOOL_KEY_HEADER), raw, { automation, running: runningNowFor })
    return c.json(w.body, w.status)
  }
  const r = await toolCall(id, c.req.header(TOOL_KEY_HEADER), async () => raw, {
    automation,
    running: runningNowFor,
    tools: toolsOfAgent,
    call: (t, args) => { const full = getTool(t.id); return full ? callTool(full, args) : Promise.resolve({ ok: false, error: "No such tool." }) },
    charge: t => { const a = getAgent(id); if (a) void chargeTool({ name: a.name, kind: "automation", id: a.id, crew: [a.face] }, t.name, toolWrites(t.method) ? "change" : "read") },
  })
  return c.json(r.body, r.status)
})

export default {
  migrations: S.MIGRATIONS,
  api, hooks,
  onNeed: ans => (ans.kind === TRY_KIND || ans.kind === NO_PLACE_KIND ? onTry(ans, id => { const a = getAgent(id); return a ? configOf(a)?.plan ?? null : null }) : onNeed(ans)),
  // a build cut off by a restart says so on the next tick; one stuck in this server, after 10 minutes as before
  async tick() { failCutOff(); S.failStale(); await syncAll() },
  // kept short (D302: "we need efficient prompts"; viaSocket refuses Captain prompts over 50,000 characters): what
  // Captain needs to route and act; how a build works is the builder's and the card's
  // trimmed to about half for Captain (C1 round 2, D330, 26 Nov): what it repeats from Captain's core and the card's own words went
  prompt: () => `Automations (kind "automation"): same steps every time, on an app event, a schedule (or every 1 to 12 hours), a form's link or when asked; AI only as a step.
- Draft at once, stating each default: vague "what came in" is their email; no time is 09:00 workspace time (morning 08:00, evening 18:00), a meeting it books 10:00 for 30 min; "tell me" is an email to them. Ask first only for someone else's address, or an unnamed app.
- Never ask for a sheet, tab, columns, label or channel: the set-up cards do. App not connected: only its Connect card; on the app note, call draft_agent.
- Instructions: plain steps (the start, each step, who it sends to with the address), the start also in starts. What, never how; "last week" stays, no dates. "Since the last run" works on a schedule; a watched sheet may be empty. Apps as slugs. A web page or address to read: its full https address in the steps. A keyed API: custom_tool first, then its name. Sends to others ask first.
${splitLine()}- After draft_agent it plans on its card: never call it ready or draft again meanwhile. Set-up cards: pick there, tap Continue. A question in words on the card: draft_agent again with replaces and the answer.
- Page /agents/<id>; change via change_agent or its chat.${repeats()}`,
} satisfies Feature
