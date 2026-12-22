// The AI agent: reads, decides and writes in its own apps with AI on every run. Registered like any other kind.
import { askAI, asSystem } from "@/server/ai"
import { fallbackFor, modelOf } from "./models"
import { callLimit, timeForFallback } from "./harness/limits"
import { deps } from "./deps"
import { askBlocked, byOf, CHAT_LINES, capOf, closeBlocked, isStopped, runKeyOf } from "./engine"
import { blockedLine as stuckLine, isBlocked } from "./harness/blocked"
import { checkApps, MemoryUnread, readTwice, UNREAD_RECAP } from "./harness/preflight"
import { CARE_WHY, lentTools, registerKind } from "./kinds"
import type { Agent, Wait } from "./store"
import { zone } from "./wake"
import { addHandled, crewOf, factChanges, finishedRuns, getAgent, handledOf, record, setCovered, stateOf } from "./store"
import { agentLayer, CORE, runLayer } from "./harness/core"
import { didChange, didRealWork, endRun, harnessTools, keepRecipe, recipeKey, recipeWords, recordUsage, setAsks, step, traceOf, unattendedRun, TRIAL_WHY, unrecoveredOf } from "./harness/steps"
import { STEP_CAP } from "./harness/core"
import { drain } from "./harness/inbox"
import { bg } from "./engine"
import { moveOldWatches, notWaking, overDailyCap, WAKES_PER_DAY, watchOff, watchOn, watchPause, watchRenew, type WatchDeps } from "./harness/watch"
import { customToolsFor } from "./harness/custom"
import { addressOff, addressOn, addressPause, liveFlowDeps, watchFlow } from "./harness/webhook"
import { accessFor, authFor, connected, linkFor, onAccountChange, pinAccount, pinnedOf } from "@/features/connections/server"
import { tool } from "@/server/tools"
import { addMessage, messagesOf } from "./store"
import { carryOn, carryOnCap, CONTINUE_WHY, isListWhy, ledgerWords, settleTasks, TASK_WHY, tasksOf } from "./harness/inbox"
import { CHAT_ASK, filesBlock, filesOf } from "./harness/files"
import { askBeforeOf } from "./harness/askbefore"
import { placesBlock, placesOf } from "./harness/places"
import { addSkip, readEmpty, resetSkips, shouldCheck, skipsOf } from "./harness/check"
import { RUN_HEADER } from "@/server/runs"
import { historyLine, historyTool, keepHistory, ONGOING, parseState, trimPush } from "./harness/history"

/** Stage 1: the agent sets its own time to come back to something (Anthropic's always-on agents: follow-up timers). */
const followUp = () => tool("agents", "follow_up", "Sets a time to come back to something: a reply you wait for, a check later. At that time you run again with the note. Up to 30 days ahead.",
  { at: { type: "string", description: "When, ISO 8601 with offset, like 2026-11-28T10:00:00+05:30" }, note: { type: "string", description: "What to do then, in one line" } }, ["at", "note"])
import { workspace } from "@/server/viasocket"

/** When Automations' flows module is not in this copy: nothing to end. */
const NO_FLOWS = { token: async () => "", create: async () => "", webhookStart: async () => null, steps: async () => null, enable: async () => null, disable: async () => null, remove: async () => null, appStart: async () => null, triggerId: async () => null }
/** Watching through a viaSocket flow with the app's start (H2, 21 Nov; the SDK's subscribe() never fired, standup 20). */
const watchDeps: WatchDeps = {
  auth: (app, agent) => authFor(app, agent),
  // P96: the account it is about to watch becomes the agent's own for that app (unless one is already pinned)
  pin: (app, agent) => { const link = linkFor(app, agent); if (link != null && pinnedOf(agent, app) === undefined) pinAccount(agent, app, link) },
  subscribe: async (app, trigger, p) => ({ scriptId: await watchFlow({ title: p.description, app, trigger, authId: p.authId, inputData: p.inputData, code: p.code }, await liveFlowDeps()) }),
  pause: script => workspace().disableFlow(script),
  resume: script => workspace().enableFlow(script),
  remove: script => workspace().deleteFlow(script),
}
// P96: when an agent's account for an app moves (re-pinned, reconnected, re-scoped, granted), its watch on that app
// starts again on the account it now uses, so it never watches one account and replies from another
onAccountChange((agents, slug) => { for (const id of agents) { const a = getAgent(id); if (a?.kind === "agent") bg(`watch of ${id} on its new account`, watchRenew(a, slug, watchDeps)) } })

/** Old subscribe() watches in the current workspace moved to flows (start-up, server.ts). */
export const moveOldWatchesNow = () => moveOldWatches(id => getAgent(id), watchDeps)

const at = (d = new Date()) => d.toLocaleString("en-GB", { timeZone: zone(), weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })

recordUsage() // every run's tokens, cached share and cost, from askAI's usage (harness H1)

registerKind({
  kind: "agent",
  word: "AI agent",
  // a flood of email used up today's wakes (WAKES_PER_DAY): the person sees why it is quiet, not only a skipped count
  held: a => notWaking(a) ?? (a.status === "live" && a.wake.type === "watch" && overDailyCap(a.id) ? `Held for today: ${WAKES_PER_DAY} new ${a.wake.type === "watch" && a.wake.app !== "gmail" ? "items" : "emails"} reached it; it wakes on them again tomorrow.` : null),
  face: "ai",
  faces: ["writer", "closer", "sorter", "sprout", "rosa"],
  // places (agents v2 Slice B): a plan whose set-up card is not answered yet waits on it; Try it first and Build it wait too
  live(spec) {
    const setup = spec.config?.setup as { cards?: unknown[]; answers?: unknown } | undefined
    if (!setup?.cards?.length || setup.answers) return null
    return { state: "asking", progress: [], question: String(spec.config?.placeQuestion ?? "Pick where it works on the card.") }
  },
  when: "Needs reading, deciding or writing on every run: summarise, reply, sort, draft. Use it when the work needs judgment.",
  // H2: an AI agent that wakes on something new in an app is watched by viaSocket while it is live
  async onStatus(a, status) {
    // D284: its own webhook address follows it (a viaSocket flow)
    if (a.config.webhook) { if (status === "live") await addressOn(a, await liveFlowDeps()); else await addressPause(a.id, await liveFlowDeps()) }
    if (a.wake.type !== "watch") return
    if (status === "live") await watchOn(a, watchDeps)
    else await watchPause(a, watchDeps)
  },
  async onDelete(a) { await watchOff(a.id, watchDeps); await addressOff(a.id, await liveFlowDeps().catch(() => null) ?? NO_FLOWS) },
  async onChange(before, after) {
    if (!before.config.webhook && after.config.webhook && after.status === "live") await addressOn(after, await liveFlowDeps())
    if (before.config.webhook && !after.config.webhook) await addressOff(before.id, await liveFlowDeps())
    // a new app or a new start (stage 6) is a new watch
    const sameWatch = (x: typeof before.wake, y: typeof after.wake) => x.type === "watch" && y.type === "watch" && x.app === y.app && x.event === y.event && JSON.stringify(x.fields ?? {}) === JSON.stringify(y.fields ?? {})
    if (before.wake.type === "watch" && !sameWatch(before.wake, after.wake)) await watchOff(before.id, watchDeps)
    if (after.wake.type === "watch" && after.status === "live" && !sameWatch(before.wake, after.wake)) await watchOn(after, watchDeps)
  },
  async run(a, run) {
    const d = await deps()
    // A1: our own check before any AI call. Every app it has must still have a connection it may use; if not, the run
    // ends Blocked (one Needs you card, Connect or Give access), costs nothing and never wakes Care. A trial leaves nothing behind, so it only says why.
    if (run.why !== TRIAL_WHY && a.apps.length) {
      const names = a.apps.some(s => { try { return accessFor(s, a.id) !== "works" } catch { return false } }) ? await connected().catch(() => []) : []
      const pre = checkApps(a.apps, s => accessFor(s, a.id), s => names.find(c => c.slug === s)?.name ?? s.replace(/[-_]+/g, " ").replace(/\b\w/g, c => c.toUpperCase()))
      if (!pre.ok) {
        const asked = await askBlocked(a, run.id, pre.text, Date.now(), run.why).catch(err => { console.error("[agents] askBlocked", (err as Error).message); return null })
        if (asked && "wait" in asked) {
          if (asked.fresh) addMessage(a.id, "agent", stuckLine(pre.text), null, asked.wait.needId)
          return { status: "waits", recap: `Did not run. ${pre.text}`.slice(0, 200), waits: [asked.wait], real: false, item: { title: "Did not run", summary: pre.text, body: "It checked its apps before starting and made no AI call, so nothing was spent." } }
        }
        if (!asked) post(a.id, `I'm blocked: ${pre.text} Fix it in Connections, then run me again.`)
        // quiet (the person answered a moment ago) or no Needs you in this copy: stopped, never failed, so Care is not woken
        return { status: "stopped", recap: `Did not run. ${pre.text}`.slice(0, 200), real: false }
      }
    }
    setAsks(d.tasks?.asks ?? null) // stage 7: a trial holds what Tasks itself treats as a change
    // the harness (H1): a fixed tool set for the run, each tool through our step proxy (budget, trace, footer), plus todo
    const tools = harnessTools([
      ...(d.memory?.ownerTools(a.id) ?? []),
      ...(d.tasks?.actionTools?.(a.id, { by: byOf(a), apps: a.apps, askBefore: askBeforeOf(a), unattended: unattendedRun(run.why), run: runKeyOf(run.id) }) ?? []), // D300: the person's asks first; A8: what a run the person did not start never does alone
      ...lentTools(a), // other features' tools for it (an app's records tools for its crew member)
      ...customToolsFor(a.id), // the person's own APIs Captain made into tools and gave it (H5)
      followUp(),
      historyTool(), // D387: its own earlier runs, notes, tasks and state, looked up when it needs them
    ])
    if (a.apps.length && !d.tasks?.actionTools) return { status: "failed", recap: "Could not reach its apps: acting in apps is not in this copy of the app yet." }
    // P115: never silent. A1: a failed read is tried once more; if it still fails the run ends before any AI call, never with an empty context (no instructions)
    let harness = ""
    try {
      harness = d.memory ? await readTwice(() => d.memory!.context(a.id, a.job, { ...(crewOf(a) ?? {}), ...(trimPush() ? { lean: true } : {}) }), what => console.error(`[agents] ${a.id} run ${run.id}: its memory could not be read: ${what}`)) : ""
    } catch (err) {
      if (!(err instanceof MemoryUnread)) throw err
      endRun(run.id)
      return { status: "failed", recap: UNREAD_RECAP }
    }
    // A12: a scheduled wake of an agent with a quick check reads it first, with no AI call. Empty ends the run quietly;
    // anything else, a slow or failed read, or every FULL_EVERY-th wake runs the model as before (fail open).
    const plan = shouldCheck(run.why, a.config, skipsOf(a.id))
    if (plan.do === "full") resetSkips(a.id)
    if (plan.do === "check") {
      const readTool = tools.find(t => t.name === "run_action")
      const empty = readTool ? await readEmpty(plan.check, placesOf(a.config), body => step(`tasks/a/${a.id}/run_action`, run.id, { "content-type": "application/json", ...(readTool.headers ?? {}), [RUN_HEADER]: runKeyOf(run.id) }, body)) : false
      if (empty) {
        addSkip(a.id)
        endRun(run.id)
        return { status: "done", recap: `Nothing new to do (checked ${plan.check.name} first)`, real: false }
      }
      resetSkips(a.id)
    }
    // L3, this run, in the message; L1 (the core, the same for every agent) and L2 (this agent) are the prompt
    // stage 2: what changed in the business facts since its last run (said once, then remembered)
    // a failed read says nothing (manager's check, 22 Nov: an empty list would read as every fact "No longer true" and wipe what it saw)
    const now = d.memory?.businessFacts ? await d.memory.businessFacts().catch(() => null) : null
    const changed = now ? factChanges(a.id, now) : []
    // a trial is the person's ask (live check, 22 Nov: an AI agent that works only when asked did nothing on a trial without one)
    const message = runLayer({ changed, now: at(), task: run.task, handled: handledOf(a.id, 200), record: trimPush() ? "" : record(a.id), history: run.why === TRIAL_WHY ? "" : historyLine(finishedRuns(a.id), !!a.config.ongoing && !!stateOf(a.id)?.body), open: isListWhy(run.why) ? "" : ledgerWords(a.id),
      why: run.why === "first"
        ? "You were just built. Do your job once now, so the person sees you work."
        : run.why === "now" ? "The person asked you to run now. Do your job."
        : run.why === CARE_WHY ? "Care, which looks after you, asked you to run now to check your work. Do your job."
        : run.why === "schedule" ? "It is your scheduled time. Do your job."
        : isListWhy(run.why) ? "The person gave you tasks, or a follow-up you set came due. Do what is below."
        : run.why === CONTINUE_WHY ? "You are carrying on a job your last run ran out of steps for. Do what is below."
        : run.why === TRIAL_WHY ? "The person asks you now to do your job once, as your instructions say: this message is that ask, so do not look for one anywhere else. It is a trial on their real data before they build you. Every change and send is held and answers that it was held; list what you would do in Items." : `${run.why}. Do your job for this.` })
    // stage 9: a task list run sees the files of the chat messages its open tasks came from, fenced as data
    // and a run the person asked for in the chat sees the chat's recent files, as the chat answer does (stage 10 live check)
    const given = run.why === TASK_WHY ? filesBlock(filesOf(a.id, tasksOf(a.id, ["open", "working"]).flatMap(t => (t.message ? [t.message] : []))))
      : run.why === "now" && run.task?.startsWith(CHAT_ASK) ? filesBlock(filesOf(a.id, messagesOf(a.id, CHAT_LINES).filter(m => m.role === "you").map(m => m.id)))
      : { text: "", attachments: [] }
    const prompt = CORE + agentLayer(a, [harness, a.config.ongoing ? ONGOING : "", placesBlock(placesOf(a.config)), recipeWords(recipeKey(a.id, run.recipe))].filter(Boolean).join("\n\n"))
    let text: string, cap: string | null = null
    // its credit limits, looked at before the step and on every look while it works (each tool round)
    const capped = () => (cap ??= capOf(d, a, run.startedAt))
    if (capped()) {
      // a carried-on run stopped by a spending limit says so in its chat, so a long job does not end silently (stage 4 review)
      if (run.why === CONTINUE_WHY) post(a.id, `I stopped carrying on with the rest of my job: ${cap}. Run me again once that allows it.`)
      return { status: "stopped", recap: cap! }
    }
    try {
      // the shared AI call (src/server/ai.ts): not held to the one-minute sync window, tried once more on a 502 or no
      // answer, its cost charged as credits; from history an answer counts once it says "Recap:"
      // A11: the run waits RUN_WAIT_MS in all for its AI. Every call waits half of the time left, since askAI may try it twice
      // (its same-model retry, or Captain's own model fallback inside askAI, which ignores retry: false); with a next model
      // to try, the first call gets no same-model retry (the next model, with the time left, is the retry)
      const since = Date.now(), fbModel = fallbackFor(modelOf(a).id)
      const send = (m: { service: string; id: string }, threadId: string, next: boolean) => askAI({ threadId, message: given.text ? `${message}\n\n${given.text}` : message, prompt, service: m.service, model: m.id, ...(tools.length ? { tools } : {}), ...(given.attachments.length ? { attachments: given.attachments } : {}) },
        { by: byOf(a), what: "Run", stop: () => isStopped(a.id) || !!capped(), done: t => /^\s*\**recap:?/im.test(t), limit: Math.round(callLimit(since) / 2), ...(next || fbModel ? { retry: false } : {}) })
      try { text = await send(modelOf(a), `run-${a.id}-${run.id}`, false) } catch (first) {
        // one provider's outage does not cost the run: once more on the next model, on its own thread (harness, 21 Nov),
        // while there is time left (A11)
        const fb = fbModel
        if (cap || isStopped(a.id) || !fb || !timeForFallback(since) || (first as { status?: number }).status === 429 || /stopped/i.test(String((first as Error).message))) throw first
        console.warn(`[agents] ${a.id} run ${run.id}: ${modelOf(a).id} failed (${String((first as Error).message).slice(0, 80)}); once more on ${fb.id}`)
        text = await send(fb, `run-${a.id}-${run.id}-fb`, true)
      }
    } catch (err) {
      endRun(run.id)
      if (run.why === TASK_WHY) settleTasks(a.id, run.id, "") // the tasks stay open for one more try, then are parked
      if (cap) { if (run.why === CONTINUE_WHY) post(a.id, `I stopped carrying on with the rest of my job: ${cap}. Run me again once that allows it.`); return { status: "stopped", recap: cap } }
      const e = err as { status?: number; message?: string }
      return { status: "failed", recap: e.status === 429 ? "Too many requests at once; it will try at its next time." : `The AI could not finish: ${String(e.message || err).slice(0, 160)}` }
    }
    endRun(run.id)
    const line = text.split("\n").reverse().find(l => /^\s*\**recap:?\**/i.test(l))
    const recap = (line ? line.replace(/^\s*\**recap:?\**\s*/i, "") : text.replace(/\s+/g, " ")).trim().slice(0, 200) || "Ran."
    const waits: Wait[] = (d.tasks?.tasksBy?.(a.id, run.startedAt) ?? []).map(t => ({ taskId: t.id, title: t.title, needId: t.needId, status: t.status }))
    const doneLine = text.split("\n").reverse().find(l => /^\s*\**done:?\**/i.test(l))
    // D387: an ongoing agent's State: block is cut out of the answer first (it is kept apart, never part of its work item)
    const st = parseState(text), plain = st ? st.rest : text
    const coveredLine = lineOf(text, "covered"), handledLine = lineOf(text, "handled"), learnedLine = lineOf(text, "learned"), leftLine = lineOf(text, "left"), blockedLine = lineOf(text, "blocked"), tellLine = lineOf(text, "tell"), outcomesLine = lineOf(text, "outcomes")
    // stage 2: only its own "Learned:" lines go to its memory, never the whole answer
    const learned = learnedOf(learnedLine)
    if (coveredLine) setCovered(run.id, valueOf(coveredLine, "covered"))
    const trial = run.why === TRIAL_WHY // stage 7: a trial leaves nothing behind (no handled ids, no carrying on, no chat posts)
    if (!trial && handledLine && !/^none\b/i.test(valueOf(handledLine, "handled"))) addHandled(a.id, valueOf(handledLine, "handled").split(/[,\s]+/))
    // its work item from its answer; what it wrote is kept without the "Title:" and "Summary:" markers (live, 13 Nov)
    const item = itemOf(plain.split("\n").filter(l => l !== line && l !== outcomesLine && l !== doneLine && l !== coveredLine && l !== handledLine && l !== learnedLine && l !== leftLine && l !== blockedLine && l !== tellLine).join("\n").trim(), recap)
    // H4: steps that failed show on the work item, from our own record (no AI judging); a good run becomes its recipe
    const broke = unrecoveredOf(run.id) // a failure the run later made good is not shown (P174)
    if (broke.length) item.body = [item.body, `Didn't work this run: ${broke.map(f => `${f.tool}${f.note ? ` (${f.note.slice(0, 120)})` : ""}`).join("; ")}`].filter(Boolean).join("\n\n")
    const output = [item.summary, item.body].filter(Boolean).join("\n\n")
    // Slice C: a blocker waits on one Needs you card (the run keeps a wait on it), instead of ending done with a chat line only
    const blocked = blockedLine ? valueOf(blockedLine, "blocked") : ""
    const asked = !trial && isBlocked(blocked) ? await askBlocked(a, run.id, blocked, Date.now(), run.why).catch(err => { console.error("[agents] askBlocked", (err as Error).message); return null }) : null
    // quiet: the person answered a card a moment ago, so a run it started itself says nothing new about being stuck
    const quiet = !!asked && "quiet" in asked, stuck = asked && "wait" in asked ? asked : null
    if (stuck) waits.push(stuck.wait)
    // a quiet blocker is the one the person just answered: never a failure (that would wake Care and push), said on its item
    const failed = quiet ? null : outcomeOf(doneLine, { apps: a.apps.length, waits })
    if (quiet) item.body = [item.body, `Stuck again: ${blocked.slice(0, 300)}. You answered this a moment ago, so no new card.`].filter(Boolean).join("\n\n")
    if (!failed && !trial) keepRecipe(recipeKey(a.id, run.recipe), run.id)
    // D387: what it changed, in its words, and (ongoing agents) its state; only from a run that did its job, never a trial. A bad state is ignored: the last good one stays.
    if (!failed && !trial) {
      keepHistory(a, run.id, text)
    }
    // stage 1: its task list settles from its own "Tasks:" lines, and the outcome is said in its chat (the outbox)
    if (run.why === TASK_WHY) { const said = settleTasks(a.id, run.id, text); if (said) addMessage(a.id, "agent", said) }
    // stage 4: a run that ran out of steps carries on in a next run with what it said is left (at most CONTINUE_MAX in a row)
    const left = leftLine ? valueOf(leftLine, "left") : ""
    if (!trial && left && !/^none\b/i.test(left) && traceOf(run.id).length >= STEP_CAP) {
      const capped = carryOnCap(a.id)
      if (!capped && carryOn(a.id, run.id, left)) bg(`carry on ${a.id}`, Promise.resolve().then(() => asSystem(() => drain(a.id)))) // D323: a carry-on is automatic, even after a person's Run now
      else {
        const why = capped ?? "it could not carry on"
        item.body = [item.body, `Still to do (${why}; run it again or narrow its job): ${left.slice(0, 300)}`].filter(Boolean).join("\n\n")
        post(a.id, `I stopped before finishing: ${why}. Run me again, or narrow my job, for the rest.`)
      }
    }
    const real = didRealWork(run.id) // analytics' first run counts only a run that did something (RunResult.real)
    // stage 5: it says in its chat what came of the run (the outbox: outcomes, not steps), and stays quiet when nothing did
    if (stuck) { if (stuck.fresh) addMessage(a.id, "agent", stuckLine(blocked), null, stuck.wait.needId) } // the same blocker again says nothing new
    else {
      const said = outcomeWords({ blocked: quiet ? "" : blocked, tell: tellLine ? valueOf(tellLine, "tell") : "", waits, real: didChange(run.id), failed: !!failed, recap, listRun: isListWhy(run.why) })
      if (said && !trial) post(a.id, said)
      if (!trial && !failed && !isBlocked(blocked)) void closeBlocked(a).catch(err => console.error("[agents] closeBlocked", (err as Error).message))
    }
    if (failed) return { status: "failed", recap: failed, output, text, waits, item, real, learned }
    return { status: waits.some(w => w.status === "needs") ? "waits" : "done", recap, output, text, waits, item, real, learned }
  },
})

/** Reads the work item out of the answer: "Title:" and "Summary:" lines (bold or not), the rest is its body. */
/** Whether a run did its job, from its own "Done:" line: null when it did, else the why shown on the run.
 *  A "Done: no" with a write waiting in Needs you is not a failure (P39). No line at all: it did only if it needed no apps or one of its app calls went through (a read done, a send
 *  waiting or approved); otherwise "No result reported". */
export function outcomeOf(doneLine: string | undefined, r: { apps: number; waits: { status: string }[] }): string | null {
  if (doneLine) {
    if (!/^\s*\**done:?\**\s*no\b/i.test(doneLine)) return null
    // a write waiting in Needs you is the rule working, not a failure, whatever the model wrote (P39)
    if (r.waits.some(w => w.status === "needs")) return null
    return doneLine.replace(/^\s*\**done:?\**\s*no[\s,.:;-]*/i, "").trim().replace(/^./, c => c.toUpperCase()).slice(0, 200) || "It could not do its job."
  }
  if (!r.apps || r.waits.some(w => w.status !== "failed" && w.status !== "declined" && w.status !== "cancelled")) return null
  return "No result reported."
}

export function itemOf(output: string, recap: string) {
  const lines = output.split("\n")
  const take = (k: string) => {
    const re = new RegExp(`^\\s*\\**${k}(?::\\**|\\**:)\\s*`, "i"), i = lines.findIndex(l => re.test(l))
    if (i < 0) return ""
    const v = lines[i].replace(re, "").trim()
    lines.splice(i, 1)
    return v
  }
  const title = take("title"), summary = take("summary")
  return { title: title || recap, summary, body: lines.join("\n").trim() }
}

/** The last line of an answer that starts with a marker ("Covered:", bold or not). The colon is required, so a sentence that starts with the word is no marker (D387 review). */
export const lineOf = (text: string, k: string) => text.split("\n").reverse().find(l => new RegExp(`^\\s*\\**${k}(?::\\**|\\**\\s*:)`, "i").test(l))
/** That line without its marker. */
export const valueOf = (l: string, k: string) => l.replace(new RegExp(`^\\s*\\**${k}:?\\**\\s*`, "i"), "").trim()

/** The facts in a "Learned:" line ("a | b", or "none"): at most 3, each a sentence of its own. */
export function learnedOf(line: string | undefined): string[] {
  if (!line) return []
  const v = valueOf(line, "learned")
  if (!v || /^none\b/i.test(v)) return []
  return v.split(/\s*\|\s*/).map(x => x.trim().replace(/^[-*]\s*/, "")).filter(x => x.length >= 8 && x.length <= 300).slice(0, 3)
}

/** Stage 5: what a run says in its chat afterwards, like an employee reporting back. A blocker first (with what it needs),
 *  then what waits for the person, then what it did; nothing when the run did nothing (start quiet: Anthropic's always-on
 *  agents), and nothing for a task-list run (its tasks are said one by one). */
export function outcomeWords(r: { blocked: string; tell?: string; waits: { status: string; title: string }[]; real: boolean; failed: boolean; recap: string; listRun: boolean }): string {
  if (r.blocked && !/^none\b/i.test(r.blocked)) return `I'm blocked: ${r.blocked.slice(0, 300)} Tell me here, or fix it, and I'll carry on.`
  if (r.listRun) return ""
  const waiting = r.waits.filter(w => w.status === "needs").map(w => w.title)
  const tell = r.tell && !/^none\b/i.test(r.tell) ? r.tell.slice(0, 300) : ""
  if (waiting.length) return `Waiting for your yes in Needs you: ${waiting.slice(0, 5).join("; ")}.${tell ? ` ${tell}` : ""}`
  // what it did, in its own words, only when it changed or sent something (our trace says so, not the model); quiet otherwise
  if (r.failed || !r.real || !tell) return ""
  return `Done: ${tell}`
}

/** A line in its own chat from a run, skipped when it is the same as its last message there (stage 5 review: a standing
 *  blocker on a 5-minute schedule must not post every 5 minutes). Answers whether it posted. */
export function post(agent: string, text: string): boolean {
  const last = messagesOf(agent, 1).at(-1)
  if (last?.role === "agent" && last.text.trim() === text.trim()) return false
  addMessage(agent, "agent", text)
  return true
}