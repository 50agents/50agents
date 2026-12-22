// Watch and Mend: one pass every tick (5 minutes). Watch looks at every connection, every agent's access to its apps and
// every run since its last look, and keeps one issue per broken thing. Mend fixes what it may (the team, 12 Nov, "Yes, start
// Care" on the plan): a run that failed for a passing reason runs again once; a run that failed because of how the agent
// works gets one change to its instructions, saved as a version by Care (Undo), tested with a run, and taken back by Care
// itself when the test fails. What only the person can do (a sign-in, giving access, what to do with an agent that keeps
// failing) is one Needs you item, which Care closes by itself once the thing works again.
import { blocked, asSystem } from "@/server/ai"
import { attempt, replaysEvent, targetOf, WAITS_REAL } from "./fix"
import type { NeedItem } from "@/server/feature"
import { CARE, CREW_IDS } from "../crew"
import { causeOf, emptyResult, notTried, ourRestart, sampleNote, worked } from "./classify"
import { failureOf, sayFailure } from "./failure"
import { deps, failedOf, rulesOf, taskRun, type Agent, type Conn, type Deps, type Run } from "./deps"
import * as S from "./store"
import { inWorkspace, person, ws } from "@/server/workspace"
import { CHIEF } from "@/lib/product"
import { viasocket } from "@/server/viasocket"

/** Whether a slug an agent lists is a real viaSocket app (21 Nov, live: an app's crew member listed "spreadsheet", and
 *  Care asked to connect an app that does not exist). true: in the catalog; false: viaSocket says no app has it; null:
 *  could not tell (viaSocket did not answer), so no card this pass and the next one asks again. */
let inCatalog = async (slug: string): Promise<boolean | null> => {
  try { await viasocket().catalog.serviceIdFor(slug); return true } catch (err) { return /No viaSocket app has the slug/i.test(String((err as Error).message)) ? false : null }
}
export const catalogForTest = (f: typeof inCatalog) => { inCatalog = f }
const notApps = new Set<string>()
/** A "missing" app that is not in the catalog gets no connect card: it is logged once per process instead. */
async function connectable(slug: string, agent: string) {
  const known = await inCatalog(slug)
  if (known === false && !notApps.has(`${agent}:${slug}`)) { notApps.add(`${agent}:${slug}`); console.warn(`[care] ${agent} lists "${slug}", which is not a viaSocket app: no connect card`) }
  return known === true
}

export const BY: NonNullable<NeedItem["by"]> = { name: CARE, kind: "care", crew: CREW_IDS }
// Per workspace (auth): issue ids repeat across workspaces, and one workspace's pass never stands in for another's.
const busy = new Set<string>()
const passing = new Map<string, Promise<void>>()

/** One watch at a time; a second call waits for the one running. Mend's fixes run on after it returns. */
// Care's watch is automatic work even when "Check now" starts it: run as the system, so what it starts counts
export const watch = () => { const id = ws().id; let p = passing.get(id); if (!p) passing.set(id, (p = asSystem(() => pass()).finally(() => passing.delete(id)))); return p }
/** A fresh look: waits for a pass already running (it may have read the runs before the one that just failed), then
 *  starts one. Used by the wake on a failed run (audit proposal 8, `server/wake.ts`). */
export const watchAgain = async () => { const cur = passing.get(ws().id); if (cur) await cur.catch(() => {}); return watch() }

/** An app is broken when it has connections and none of them works. */
export function brokenApps(conns: Conn[]) {
  const by = new Map<string, Conn[]>()
  for (const c of conns) by.set(c.slug, [...(by.get(c.slug) ?? []), c])
  return [...by.entries()].filter(([, cs]) => cs.every(c => c.status !== "works")).map(([slug, cs]) => ({ slug, name: cs[0].name }))
}
const watched = (a: Agent) => a.status === "live" || a.status === "broken"

async function pass() {
  const d = await deps()
  const A = d.agents
  forgetDeleted(d)
  const conns = d.connections ? await d.connections.connected().catch(() => null) : null
  const broken = conns ? brokenApps(conns) : [], brokenSlugs = new Set(broken.map(b => b.slug))
  // 1a. A sign-in card closes first, once its app works again: before the credits gate, recover and everything else that
  // can stop a pass (21 Nov, live: ClickUp signed in again and its card stayed open). Closing asks nothing and costs nothing.
  if (conns) for (const i of S.openIssues().filter(i => i.kind === "signin" && !brokenSlugs.has(i.app!))) await solved(d, i, `${i.appName ?? appName(conns, i.app!)} works again.`, "signin")
  // 1c. A held-back card (P104) closes once every try that held it is over 24 hours old. Closing costs nothing and starts
  // nothing: Care never begins a fix on its own from here (no loops); it looks again on the next failed run or when asked.
  releaseHeld(d)
  // out of credits: nothing to mend and nothing to ask; the person already has Settings' out-of-credits item
  if (blocked({ ai: true })) return // out of credits, or the breaker on automatic spend: Care's work is AI work
  await recover(d)
  if (!A?.allAgents || !d.connections) return
  const agents = A.allAgents().filter(watched)

  // 1b. Sign-ins: one issue per app with no working connection; it closes itself once one works again (1a).
  if (conns) {
    for (const b of broken) {
      const users = agents.filter(a => a.apps.includes(b.slug)).map(a => a.name)
      const i = S.raise({ key: `signin:${b.slug}`, kind: "signin", app: b.slug, appName: b.name, title: `${b.name}'s sign-in expired`,
        detail: users.length ? `${users.join(", ")} cannot use ${b.name} until you sign in again. After that I run what stopped.` : `${CARE} and ${CHIEF} cannot use ${b.name} until you sign in again.` })
      if (!i.needId) ask(d, i, {
        kind: "signin", label: "Sign in again", title: `Sign in to ${b.name} again`, purpose: i.detail ?? undefined, app: { name: b.name },
        choices: [{ id: "signin", label: `Sign in to ${b.name}`, connect: b.slug }], recommend: "It takes one sign-in. Nothing else changes.",
      })
    }
  }

  // 2. Access: an agent that needs an app it may not use. Missing apps that were never connected ask to connect.
  for (const a of agents.filter(a => a.status === "live")) for (const slug of a.apps) {
    const access = d.connections.accessFor(slug, a.id)
    if (access === "works") continue
    if (access === "missing" && conns?.some(c => c.slug === slug)) continue // its sign-in expired: the sign-in issue covers it
    if (access === "missing" && !(await connectable(slug, a.id))) continue // not a real app (or viaSocket did not say): no card
    raiseAccess(d, a, slug, access, conns)
  }
  // an access issue closes once the app works for its agent, listed or not (a failed run may have named an app it does not list, P6)
  for (const i of S.openIssues().filter(i => i.kind === "access" && i.agent && i.app)) {
    const a = A.getAgent?.(i.agent!)
    if (a && d.connections.accessFor(i.app!, a.id) === "works") { await solved(d, i, `${a.name} can use ${i.appName ?? i.app} now.`, "grant"); continue }
    // a connect card for an app viaSocket does not have can never be answered: it goes, with no change and no rerun
    if (a && d.connections.accessFor(i.app!, a.id) === "missing" && (await inCatalog(i.app!)) === false) {
      if (i.needId) d.needs?.closeNeed?.(i.needId, `${i.appName ?? i.app} is not an app ${CARE} can connect`)
      S.addStep(i.id, "done", `${i.appName ?? i.app} is not a viaSocket app, so there is nothing to connect`)
      S.setIssue(i.id, { state: "gone" })
    }
  }

  // 2b. A build that stopped (a failed step, or a step "doing" with nothing moving for 5 minutes): ask, with a link to the agent's page; it closes itself once the build moves on.
  for (const a of A.allAgents()) {
    const key = `stuck:${a.id}`
    // stopped: a step failed (Agents marks it, "Try again."), or nothing moved for 5 minutes
    // a step waiting on the person (connect an app) is the build card's question, not a stopped build (P6)
    const stale = a.status === "building" && (!!a.build?.some(st => st.state === "failed")
      || (!!a.build?.some(st => st.state === "doing") && !!a.updatedAt && Date.now() - new Date(a.updatedAt).getTime() > 5 * 60_000))
    if (!stale) { const i = S.openIssue(key); if (i) await solved(d, i, `${a.name}'s build moved on.`); continue }
    const i = S.raise({ key, kind: "stuck", agent: a.id, title: `${a.name}'s build stopped`, detail: "It has not moved for over 5 minutes." })
    if (!i.needId) ask(d, i, {
      kind: "stuck", label: "A build stopped", title: `${a.name}'s build stopped. Try again?`, purpose: i.detail ?? undefined,
      choices: [{ id: "retry", label: "Try again" }], link: { label: `Open ${a.name}`, path: `/agents/${a.id}` },
    })
  }

  // 3. Runs since the last look. Care's own runs (a run again, a test) are judged where they ran.
  if (A.runsSince) {
    const since = S.seen.get() ?? new Date(Date.now() - 36e5).toISOString(), mine = S.careRuns()
    S.seen.set(new Date().toISOString())
    for (const r of A.runsSince(since)) {
      const a = agents.find(x => x.id === r.agent)
      if (!a || mine.has(r.id) || r.status !== "failed" || outOfCredits(r)) continue
      // the person's one-off tasks: the agent parks each with its reason in its own chat; one undoable task never starts a fix
      if (taskRun(d, r)) continue
      // "nothing found" can be true: never Care's to act on; the person can ask Captain or the agent's chat
      if (emptyResult(`${r.reason ?? ""} ${r.recap ?? ""}`)) continue
      // the run says an app would fix it (P6): ask to connect it, one item, no mending
      const fix = r.fix
      if (fix?.kind === "connect" && conns) {
        const access = d.connections.accessFor(fix.app, a.id)
        if (access !== "works") {
          // an app whose sign-in expired is the sign-in issue's (step 1); anything else is one connect question
          if (!brokenApps(conns).some(b => b.slug === fix.app) && (access === "limited" || (await connectable(fix.app, a.id)))) raiseAccess(d, a, fix.app, access, conns)
          continue
        }
      }
      // steps 1 and 2 hold a sign-in or access failure only when one of its apps really is broken or not allowed; otherwise
      // it goes on as a failing issue, so it is never skipped by everyone (21 Nov audit: a 403 on one sheet was)
      if (heldElsewhere(d, a, failureOf(d, r).cause, conns)) continue
      if (S.openIssues().some(x => x.kind === "access" && x.agent === a.id)) continue // one item per agent: the app question already stands
      const raised = S.raise({ key: `failing:${a.id}`, kind: "failing", agent: a.id, runId: r.id, title: `${a.name}'s run did not work`, detail: r.reason ?? r.recap ?? "It stopped without saying why." })
      // it waited for a real run, and the next real one failed too: Mend takes it on (its one rerun is spent)
      if (raised.waitsAfter !== null && r.id > raised.waitsAfter) { S.stopWaiting(raised.id); S.addStep(raised.id, "found", `Its next real run failed too: ${(r.reason ?? r.recap ?? "no reason given").slice(0, 200)}`) }
    }
  }
  // An agent that worked again on its own needs nothing from Care.
  for (const i of S.openIssues().filter(i => i.kind === "failing" && i.state !== "fixing")) {
    const a = A.getAgent?.(i.agent!)
    if (!a || a.status === "paused") { await gone(d, i); continue }
    const later = A.runsOfAgent?.(a.id, 5).find(r => r.id > (i.runId ?? 0) && worked(r) && !taskRun(d, r))
    if (later) await solved(d, i, `${a.name} worked again on its next run.`)
  }
  // 4. Mend what it may, in the background (a run can take minutes; the timer never waits).
  for (const i of S.openIssues().filter(i => i.kind === "failing" && i.state === "open" && i.waitsAfter === null)) {
    if (!S.claim(i.id)) continue
    if (!S.stepsOf(i.id).length) S.addStep(i.id, "found", `Found the failed run: ${i.detail ?? "it stopped without saying why"}`)
    void mend(i.id) // never throws: every failure inside ends in a state the person sees (P5)
  }
}

/** A run that failed only because the workspace was out of credits: not the agent's problem, so never mended or asked about. */
const outOfCredits = (r: Run) => /out of credits|automatic work is paused/i.test(`${r.reason ?? ""} ${r.recap ?? ""}`) // or stopped by the breaker

const appName = (conns: Conn[], slug: string) => conns.find(c => c.slug === slug)?.name ?? slug

/** One question per agent (P6): an access issue (connect, or give access) for an app, which replaces a failing issue for that agent. */
function raiseAccess(d: Deps, a: Agent, slug: string, access: "limited" | "missing", conns: Conn[] | null) {
  const key = `access:${a.id}:${slug}`, name = conns ? appName(conns, slug) : slug
  const i = S.raise({ key, kind: "access", agent: a.id, app: slug, appName: name, title: access === "limited" ? `${a.name} may not use ${name}` : `${a.name} needs ${name}, which is not connected`,
    detail: access === "limited" ? `${name} is connected for other agents only, so ${a.name} cannot do its work.` : `${a.name} cannot do its work until ${name} is connected.` })
  // a failing issue for the same agent gives way: one item per agent, and only the app can help
  for (const f of S.openIssues().filter(f => f.kind === "failing" && f.agent === a.id && f.state !== "fixing")) {
    if (f.needId) d.needs?.closeNeed?.(f.needId, `Now asking to connect ${name}`)
    S.addStep(f.id, "done", `It needs ${name}, so I asked you to connect it instead`)
    S.setIssue(f.id, { state: "gone" })
  }
  if (!i.needId) ask(d, i, access === "limited"
    ? { kind: "access", label: "Give access", title: `Give ${a.name} access to ${name}?`, purpose: i.detail ?? undefined, app: { name },
        choices: [{ id: "give", label: `Give ${a.name} access` }, { id: "no", label: "Not now" }], recommend: "Only this agent gets it; you can change it in Connections." }
    : { kind: "access", label: "Connect an app", title: `Connect ${name} for ${a.name}`, purpose: i.detail ?? undefined, app: { name },
        choices: [{ id: "connect", label: `Connect ${name}`, connect: slug }], link: { label: `Open ${a.name}`, path: `/agents/${a.id}` } })
  return i
}

/** Once the app works: an agent that does not list it gets it added (else its rerun fails again, P6). */
async function ensureApp(d: Deps, i: S.Issue) {
  const a = i.agent ? d.agents?.getAgent?.(i.agent) : undefined
  if (!a || !i.app || a.apps.includes(i.app) || !d.agents?.changeAgent) return
  await d.agents.changeAgent(a.id, { apps: [...a.apps, i.app] }, `Can use ${i.appName ?? i.app}`).catch(err => console.error("[care] add app", err))
}

/** A Give access tap by someone who may not give it (apps-1k): the reason in Activity and on the issue, and one card for
 *  whoever may. `askFor` null means the workspace's Owners and Admins, so the card is opened with no person (else Needs you
 *  would give it back to the tapper). The tapper's own card stays answered: it never loops back to them. */
function refusedGrant(d: Deps, i: S.Issue, agent: string, no: { say: string; askFor: string | null; byName: string | null }) {
  const name = i.appName ?? i.app ?? "the app", tapper = person()
  const asked = no.byName ? `Asked ${no.byName} on Needs you.` : "Asked on Needs you."
  S.addStep(i.id, "asked", `${no.say} ${asked}`)
  d.activity?.receipt({ agent: CARE, what: `${no.say} ${asked}`, app: i.app ?? undefined, ok: false })
  const open = () => ask(d, i, { kind: "access", label: "Give access", title: `Give ${agent} access to ${name}?`, app: { name },
    purpose: `${tapper?.name ? `${tapper.name} asked for it` : "Someone asked for it"}, but only ${no.byName ? "you" : "the person who connected it"}, an Owner or an Admin can give it.`,
    choices: [{ id: "give", label: `Give ${agent} access` }, { id: "no", label: "Not now" }], recommend: "Only this agent gets it; you can change it in Connections.",
    ...(no.askFor ? { for: no.askFor } : {}) })
  if (no.askFor) open()
  else inWorkspace(ws(), undefined, open)
}

type Ask = Omit<NeedItem, "feature" | "by" | "payload" | "choices"> & { choices: { id: string; label: string; connect?: string }[] }
function ask(d: Deps, i: S.Issue, n: Ask) {
  if (!d.needs) return
  // `connect` makes the card open the sign-in itself (Needs you's contract); a copy without it shows the label only
  const id = d.needs.openNeed({ ...n, feature: "care", by: BY, source: `${CARE} · ${i.kind === "signin" ? "Watch" : "Mend"}`, payload: { issue: i.id } } as NeedItem)
  S.setIssue(i.id, { state: "asks", needId: id })
}

/** It works now: close its question (if any), say so in Activity, and run again what it stopped. */
async function solved(d: Deps, i: S.Issue, what: string, kind?: S.ChangeKind) {
  if (i.needId) d.needs?.closeNeed?.(i.needId, what)
  S.setIssue(i.id, { state: "fixed" })
  if (kind) S.addChange({ issue: i.id, agent: i.agent, kind, what })
  d.activity?.receipt({ agent: CARE, what, app: i.app ?? undefined })
  if (i.kind === "access") await ensureApp(d, i)
  if (i.kind !== "failing") await rerunStopped(d, i)
}
async function gone(d: Deps, i: S.Issue) {
  if (i.needId) d.needs?.closeNeed?.(i.needId, "Nothing to do any more.")
  S.setIssue(i.id, { state: "gone" })
}

/** After a sign-in or access is fixed: each agent that uses the app and whose last run failed runs once more. */
async function rerunStopped(d: Deps, i: S.Issue) {
  const A = d.agents
  if (!A?.runAgain || !A.allAgents) return
  const users = A.allAgents().filter(a => a.status === "live" && (i.agent ? a.id === i.agent : a.apps.includes(i.app ?? "")))
  for (const a of users) {
    const last = A.runsOfAgent?.(a.id, 5).find(r => !taskRun(d, r))
    if (last?.status !== "failed") continue
    void runOnce(d, a, i.id, `${i.appName ?? i.app ?? "Its app"} works again, so it ran what it missed.`, last.why).catch(err => console.error("[care] rerun", err))
  }
}

/** An event automation that had nothing real to run on: the issue ends, and its next real run is watched as usual. */
const noRealYet = (a: Agent) => `${a.name} could not run again yet: no real one has come in. It runs on its own on the next one, and I look again then.`
/** Mend did not replay an event (replaysEvent): the issue stays open, waiting for the next real run. It closes when one
 *  works; a new failure takes it on to the fix path (tries already used), since the failure repeated. */
function waitForReal(i: S.Issue, a: Agent, failed: Run | undefined) {
  const why = `I do not run ${a.name} again on my own: its run again would replay the event kept when it was set up, not the one that failed. I watch its next real run: if it works, this closes; if it fails again, I fix it.`
  S.addStep(i.id, "rerun", why)
  S.setIssue(i.id, { detail: `Waits for its next real run. ${failed?.reason ?? failed?.recap ?? ""}`.trim() })
  S.waitFor(i.id, failed?.id ?? i.runId)
}

/** At most this many of Care's own reruns per agent a day (P104). */
export const RERUNS_A_DAY = 3
const RERUN_CAPPED = `I already ran it again ${RERUNS_A_DAY} times today, so I stopped running it again on my own.`
async function runOnce(d: Deps, a: Agent, issue: number, what: string, failedWhy?: string): Promise<Run | null | "skipped" | "capped"> {
  if (replaysEvent(a, failedWhy)) return "skipped"
  if (S.rerunsToday(a.id) >= RERUNS_A_DAY) { S.addStep(issue, "rerun", RERUN_CAPPED); return "capped" }
  S.noteRerun(a.id)
  S.addStep(issue, "rerun", "Running it again")
  const r = await d.agents!.runAgain!(a.id)
  if (!r) { S.addStep(issue, "rerun", "It was already running, so I waited for that run"); return null }
  if (notTried(r)) { S.addStep(issue, "rerun", "Could not run it again: no real one has come in yet"); return r }
  S.addStep(issue, "rerun", worked(r) ? "Ran it again: it worked" : `Ran it again: still failed${r.recap ? ` ("${r.recap.slice(0, 120)}")` : ""}`)
  S.addChange({ issue, agent: a.id, kind: "rerun", what: worked(r) ? "Ran it again, and it worked" : "Ran it again, and it still did not work", why: what, testRun: r.id, ok: worked(r) })
  return r
}

/** Mend, for an agent whose runs fail: run it again when the cause passes, else one tested change to how it works. */
export async function mend(id: number) {
  const key = `${ws().id}:${id}`
  if (busy.has(key)) return
  busy.add(key)
  const d = await deps()
  try {
    if (blocked({ ai: true })) return void S.park(id)
    const i = S.getIssue(id), A = d.agents
    const a = i?.agent ? A?.getAgent?.(i.agent) : undefined
    if (!i) return
    // nothing to mend with: end it where the person can see it, never left "fixing" (P5)
    if (!a) { S.addStep(id, "done", "The agent is gone, so there is nothing to fix"); return void S.setIssue(id, { state: "gone" }) }
    if (!A) { S.addStep(id, "error", "Agents is not in this copy of the app"); return void S.setIssue(id, { state: "open", detail: "Agents is not in this copy of the app." }) }
    const failedNow = () => failedOf(d, a.id)
    let failed = failedNow()
    const rules = rulesOf(d)
    const stopped = () => S.getIssue(id)?.stop ? askPerson(d, S.getIssue(id)!, a, failed, "You asked to decide yourself.").then(() => true) : Promise.resolve(false)
    // cut off by our own restart (a deploy): run it again once, and never let it count towards a change
    if (ourRestart(failed[0]?.recap)) {
      if (i.tries === 0 && A.runAgain) {
        S.setIssue(i.id, { tries: 1 })
        const r = await runOnce(d, a, i.id, "It was cut off when 50agents restarted, not by how it works", failed[0]?.why)
        if (r === "skipped") return waitForReal(i, a, failed[0])
        if (r === "capped") return askPerson(d, i, a, failed, RERUN_CAPPED)
        if (r && worked(r)) return done(d, i, `Ran ${a.name} again after 50agents restarted; it worked.`)
        if (notTried(r)) return done(d, i, noRealYet(a))
        if (await stopped()) return
      }
      failed = failedNow()
      if (!failed.length || ourRestart(failed[0]?.recap)) return done(d, i, `${a.name} was cut off when 50agents restarted, not by how it works, so nothing was changed. It runs again at its next time.`)
    }
    // sorted on the failing step's own words and status code first (Care's harness, 3a), the run's words after
    const failure = failureOf(d, failed[0]), cause = failure.cause
    // the app said no, and changing how the agent works cannot change that: ask with the app's own words (no rewrite)
    if (cause === "refused" || cause === "signin" || cause === "access") return askPerson(d, i, a, failed, refusedWhy(failure))

    // Settings' Care rules: rerun (the one retry), fix (a tested version), pause ("ask" or "alone")
    if (rules.rerun && cause === "passing" && i.tries === 0 && A.runAgain) {
      S.setIssue(i.id, { tries: 1 })
      const r = await runOnce(d, a, i.id, `It stopped for a passing reason: ${(failed[0]?.recap ?? "no reason given").slice(0, 200)}`, failed[0]?.why)
      if (r === "skipped") return waitForReal(i, a, failed[0])
      if (r === "capped") return askPerson(d, i, a, failed, RERUN_CAPPED)
      if (r && worked(r)) return done(d, i, `Ran ${a.name} again after a passing problem; it worked.`)
      if (notTried(r)) return done(d, i, noRealYet(a))
      if (await stopped()) return
    }
    if (!rules.fix) return askPerson(d, i, a, failed, `You turned off ${CARE} fixing agents on its own, in Settings.`)
    if (!(A.changeAgent || A.changeAgentAs) || !A.runAgain || !A.instructionsOf) return askPerson(d, i, a, failed, "I cannot change agents in this copy of the app yet.")
    // an app's crew member is fixed in its app: the limits below are about what gets changed
    const { target } = targetOf(d, a)
    // its change waited for a real event and the next real one failed too: take it back and ask
    const waited = S.changesOf(i.id).find(c => c.kind === "version" && !c.undone && (c.why ?? "").endsWith(WAITS_REAL))
    if (waited) {
      const back = await A.undoAgent?.(waited.agent ?? target.id, waited.version ?? 0).catch(() => null)
      if (typeof back === "number") S.markUndone(waited.id)
      S.addStep(i.id, "undone", `Its next real event failed too, so I took back my change ("${waited.what}")`)
      return askPerson(d, i, a, failed, `I changed it ("${waited.what}") without a test on a sample, and its next real event still failed, so I took the change back.`)
    }
    const mine = A.versionsOfAgent?.(target.id).find(v => v.what.startsWith("Care:"))
    if (mine?.undone) return askPerson(d, i, a, failed, `You undid my last change to ${target.name}, so I leave how it works to you.`)
    if (S.versionsToday(target.id) >= 1) return askPerson(d, i, a, failed, "I already changed it once today and it still fails.")

    // the one fix path (server/fix.ts), the same one the person's asks use. An event automation's fix is not tested on
    // viaSocket's sample: it waits for its next real event (D296: "No, wait for real")
    const waitReal = replaysEvent(a, failed[0]?.why)
    S.setIssue(i.id, { tries: i.tries + 1 })
    const r = await attempt(d, i.id, a, `Its runs fail. The newest says: ${sayFailure(failure).slice(0, 400) || "no reason given"}`, { by: "care", failedWhy: failed[0]?.why, stopped, waitForReal: waitReal })
    if (r === "stopped") return
    if (r.result === "unfixable") return askPerson(d, i, a, failed, r.plan.cause)
    if (r.result === "kept") { const note = sampleNote(r.test); return done(d, i, `${r.target.name}: ${r.plan.what}. Tested, and it worked. Undo it on Care.${note ? ` ${note}` : ""}`) }
    if (r.result === "untested" && waitReal) {
      S.setIssue(i.id, { detail: `${r.target.name}: ${r.plan.what}. Not tested yet: its next real event tests it.` })
      return void S.waitFor(i.id, failed[0]?.id ?? i.runId)
    }
    if (r.result === "untested") return done(d, i, `${r.target.name}: ${r.plan.what}. ${r.why ?? "Not tested yet: no real one has come in, so its next real run tests it."} Undo it on Care.`)
    return askPerson(d, i, a, failed, `I tried "${r.plan.what}" and tested it; it still did not work, so I took it back.`)
  } catch (err) {
    // a failure is stored where the person and the checks can read it, never only logged (P5, pattern 2)
    const msg = String((err as Error)?.message ?? err).slice(0, 160)
    console.error("[care] mend", err)
    if (blocked({ ai: true })) { S.addStep(id, "stop", `Stopped: ${blocked({ ai: true })} I go on once it clears`); return void S.park(id) }
    try {
      S.addStep(id, "error", `I hit a problem: ${msg}`)
      const i = S.getIssue(id), a = i?.agent ? d.agents?.getAgent?.(i.agent) : undefined
      if (i && a && i.state === "fixing") await askPerson(d, i, a, failedOf(d, a.id), `I hit a problem while fixing it: ${msg}`)
      else if (i?.state === "fixing") S.setIssue(id, { state: "gone" })
    } catch (again) { console.error("[care] mend could not record its failure", again) }
  } finally { busy.delete(key) }
}

/** A "fixing" issue whose mend is gone (a restart, or no step for 15 minutes) is picked up once more, then handed to the
 *  person with the reason. A mend still running in this process is left alone (P5). */
export async function recover(d: Deps) {
  for (const i of S.stalled()) try {
    if (busy.has(`${ws().id}:${i.id}`)) { S.renew(i.id); continue } // alive here: a long run, not a stalled one
    const why = i.owner !== S.BOOT ? "The app restarted while I was fixing it" : "Fixing took longer than 15 minutes"
    const a = i.agent ? d.agents?.getAgent?.(i.agent) : undefined
    if (!a) { S.addStep(i.id, "done", "The agent is gone, so there is nothing to fix"); S.setIssue(i.id, { state: "gone" }); continue }
    if (i.restarts < 1) { S.addStep(i.id, "recovered", `${why}, so I picked it up again`); S.release(i.id); continue }
    S.addStep(i.id, "recovered", `${why}, again`)
    S.release(i.id); S.claim(i.id) // owned here while asking, so the question is the last word
    await askPerson(d, S.getIssue(i.id)!, a, failedOf(d, a.id), "I was cut off twice while fixing it.")
  } catch (err) {
    // one issue's failure never ends the watch of the workspace: stored where the person sees it
    console.error("[care] recover", err)
    S.addStep(i.id, "error", `I hit a problem picking it up again: ${String((err as Error)?.message ?? err).slice(0, 160)}`)
  }
}

/** Try again, watched to the end; never left "fixing" (its lease and recover() cover a restart). */
async function retry(d: Deps, id: number, a: Agent) {
  const key = `${ws().id}:${id}`
  busy.add(key)
  try {
    const r = await d.agents!.runAgain!(a.id, { asked: true }) // the person asked: it runs, on a sample if that is all there is
    const i = S.getIssue(id)
    if (!i || i.state !== "fixing") return
    if (notTried(r)) return done(d, i, noRealYet(a))
    if (r) S.addChange({ issue: id, agent: a.id, kind: "rerun", what: worked(r) ? "Ran it again, and it worked" : "Ran it again, and it still did not work", why: "You asked to try again.", testRun: r.id, ok: worked(r) })
    if (r && worked(r)) return done(d, i, `${a.name} worked when you asked to try again.${sampleNote(r) ? ` ${sampleNote(r)}` : ""}`)
    S.addStep(id, "rerun", `It failed again${r?.reason ?? r?.recap ? `: ${(r?.reason ?? r?.recap)!.slice(0, 120)}` : ""}${sampleNote(r) ? `. ${sampleNote(r)}` : ""}`)
    await askPerson(d, i, a, failedOf(d, a.id), "It failed again when you asked to try again.")
  } catch (err) {
    const msg = String((err as Error)?.message ?? err).slice(0, 160)
    S.addStep(id, "error", `I hit a problem: ${msg}`)
    const i = S.getIssue(id)
    if (i?.state === "fixing") await askPerson(d, i, a, [], `I hit a problem while running it again: ${msg}`).catch(() => S.setIssue(id, { state: "gone" }))
  } finally { busy.delete(key) }
}

/** "Ask me instead": a mend running here stops after the step it is on; one not running asks at once. */
export async function stopFixing(id: number): Promise<boolean> {
  const d = await deps(), i = S.getIssue(id)
  if (!i || (i.state !== "fixing" && i.state !== "open")) return false
  S.askStop(id)
  S.addStep(id, "stop", "You asked to decide. I stop after the step I am on")
  const a = i.agent ? d.agents?.getAgent?.(i.agent) : undefined
  if (!busy.has(`${ws().id}:${id}`) && a) {
    if (i.state === "open") S.claim(id)
    await askPerson(d, S.getIssue(id)!, a, failedOf(d, a.id), "You asked to decide yourself.")
  }
  return true
}

function done(d: Deps, i: S.Issue, what: string) {
  S.addStep(i.id, "done", "Fixed")
  if (i.needId) d.needs?.closeNeed?.(i.needId, what)
  S.setIssue(i.id, { state: "fixed" })
  d.activity?.receipt({ agent: CARE, what })
}

/** Whether steps 1 and 2 already hold this failure: a sign-in cause with one of the agent's apps broken, or an access
 *  cause with one of its apps not working for it. Anything else is a failing issue. */
function heldElsewhere(d: Deps, a: Agent, cause: ReturnType<typeof causeOf>, conns: Conn[] | null) {
  if (cause === "signin") return !!conns && brokenApps(conns).some(b => a.apps.includes(b.slug))
  if (cause === "access") return a.apps.some(slug => d.connections?.accessFor(slug, a.id) !== "works")
  return false
}
/** Why Care asks instead of changing anything when an app refused the run. */
const refusedWhy = (f: ReturnType<typeof failureOf>) =>
  `The app said no: ${sayFailure(f).slice(0, 300) || "no reason given"} Changing how it works cannot fix that. Fix it in the app (share it, use an account that can see it, or change the plan), then tap Try again.`

async function askPerson(d: Deps, i: S.Issue, a: Agent, failed: Run[], why: string) {
  if (blocked()) return void S.park(i.id) // out of credits: ask nothing; it waits for credits
  // Settings may let Care pause a failing agent on its own: it pauses it and says so in Activity, nothing to ask. The step
  // is written only once the pause worked; a pause that is refused (viaSocket did not pause an automation, which throws,
  // 21 Nov) is said, and the person is asked instead, so it never ends Care's check of the workspace.
  if (rulesOf(d).pause === "alone" && d.agents?.pauseAgent) {
    try {
      await d.agents.pauseAgent(a.id)
      S.addStep(i.id, "asked", `Paused it. ${why}`)
      S.setIssue(i.id, { detail: why })
      S.addChange({ issue: i.id, agent: a.id, kind: "pause", what: "Paused it until you change it", why })
      S.setIssue(i.id, { state: "gone" })
      d.activity?.receipt({ agent: CARE, what: `Paused ${a.name}: it kept failing. Resume it on its page once it is changed.`, detail: why })
      return
    } catch (err) {
      const msg = String((err as Error)?.message ?? err).slice(0, 200)
      console.error("[care] pause", err)
      S.addStep(i.id, "error", `I tried to pause it, but it did not pause: ${msg}`)
      why = `${why} I tried to pause it on my own, but it did not pause: ${msg}`
    }
  }
  // the step says what was asked, then why
  S.addStep(i.id, "asked", `Asked you in Needs you: try again or pause it. ${why}`)
  S.setIssue(i.id, { detail: why })
  const fresh = S.getIssue(i.id)!
  ask(d, fresh, {
    kind: "failing", label: "An agent did not work", title: `${a.name} did not work. Try again?`, detail: failed[0]?.reason ?? failed[0]?.recap ?? undefined, purpose: why, link: { label: `Open ${a.name}`, path: `/agents/${a.id}` },
    facts: [{ label: "Failed runs", value: String(failed.length) }], // no server-written time: it had no zone (the card shows when it was asked)
    choices: [{ id: "retry", label: "Try again" }, { id: "pause", label: "Pause it" }],
    recommend: "If it fails again, pause it and change it in its chat.",
  })
}

/** Care held back from a fix someone asked for (P104: two tries today, or the same problem a fix just failed on): one
 *  Needs you card with what it found last, Pause it or Dismiss. Never another fix. */
export async function askHeld(i: S.Issue, a: Agent, why: string) {
  const d = await deps()
  if (blocked()) return void S.park(i.id)
  const found = S.changes(50).find(c => c.agent === a.id && c.why)?.why ?? undefined
  S.addStep(i.id, "asked", `Asked you in Needs you. ${why}`)
  S.setIssue(i.id, { detail: why })
  ask(d, S.getIssue(i.id)!, {
    kind: "failing", label: "Care stopped trying", title: `${a.name}: I have stopped trying to fix it`, detail: found?.slice(0, 300), purpose: why,
    link: { label: `Open ${a.name}`, path: `/agents/${a.id}` },
    choices: [{ id: "pause", label: "Pause it" }],
    recommend: "Tell it what to change in its chat, or pause it until you do.",
  })
}

/** Closes every "I have stopped trying to fix it" card whose hold is over (step 1c). No AI call, no fix, no rerun. */
export function releaseHeld(d: Deps) {
  for (const i of S.openIssues().filter(i => i.kind === "asked" && i.state === "asks" && i.agent)) {
    const a = d.agents?.getAgent?.(i.agent!)
    if (!a) continue // gone: forgetDeleted handles it
    if (S.triesOf(targetOf(d, a).target.id).length > 0) continue
    if (i.needId) d.needs?.closeNeed?.(i.needId, "A day has passed since my last try, so I can try again.")
    S.addStep(i.id, "done", "A day has passed since my last try. Ask me again to fix it, or I look at it on its next failed run.")
    S.setIssue(i.id, { state: "gone" })
  }
}

/** Tests only: a stand-in for the fix's AI call (fix.ts keeps it). */
export { decideForTest } from "./fix"

/** An agent that was deleted (an app's crew goes with its app) needs nothing from Care: its open issues end and every
 *  open Care item about it closes itself, so nothing about it stays on Home. Runs on each watch and on each answer. */
export function forgetDeleted(d: Deps) {
  const all = d.agents?.allAgents?.()
  if (!all) return // without the list, nothing can be told to be gone
  const ids = new Set(all.map(a => a.id)), gone = (agent: string | null) => !!agent && !ids.has(agent)
  for (const i of S.openIssues().filter(i => gone(i.agent))) {
    if (i.needId) d.needs?.closeNeed?.(i.needId, "Its agent was deleted")
    S.setIssue(i.id, { state: "gone" })
  }
  // and any open item of Care's whose issue is about a deleted agent, even one the issue no longer points to
  for (const n of d.needs?.openNeedsOf?.("care") ?? []) {
    const issue = S.getIssue(Number((n.payload as { issue?: unknown } | null)?.issue))
    if (issue && gone(issue.agent)) d.needs?.closeNeed?.(n.id, "Its agent was deleted")
  }
}

/** The person's tap on one of Care's Needs you items (Needs you calls onNeed). "dismissed" never reaches here. */
export async function answer(issueId: number, choice: string) {
  const d = await deps()
  forgetDeleted(d)
  const i = S.getIssue(issueId)
  if (!i || i.state === "fixed" || i.state === "gone") return
  const A = d.agents, C = d.connections
  if (i.kind === "signin" || choice === "connect") {
    const conns = C ? await C.connected() : []
    const name = i.appName ?? appName(conns, i.app!)
    const works = i.kind === "signin" ? !brokenApps(conns).some(b => b.slug === i.app) : C?.accessFor(i.app!, i.agent ?? undefined) === "works"
    if (!works) throw new Error(`${name} still needs a sign-in. Sign in on Connections, then try again.`)
    S.setIssue(i.id, { state: "fixed" })
    S.addChange({ issue: i.id, agent: i.agent, kind: "signin", what: `${name} works again`, why: "You signed in again." })
    if (i.kind === "access") await ensureApp(d, i)
    return rerunStopped(d, i)
  }
  if (i.kind === "access") {
    if (choice !== "give") return void S.setIssue(i.id, { state: "gone" })
    const a = A?.getAgent?.(i.agent!)
    if (!C?.grantAccess(i.app!, i.agent!)) {
      // apps-1k: the tapper may not give it (Connections' mayGrant). Said plainly, never "Try again", and the card does not
      // come back to them: one Give access card goes to whoever may (the connection's person, else Owners and Admins)
      const no = C?.grantRefusal?.(i.app!, i.agent!, { agent: a?.name ?? "this agent", app: i.appName ?? i.app! })
      if (!no) throw new Error("There was nothing to give: check Connections.")
      return refusedGrant(d, i, a?.name ?? "this agent", no)
    }
    const what = `Gave ${a?.name ?? "the agent"} access to ${i.appName ?? i.app}.`
    S.setIssue(i.id, { state: "fixed" })
    S.addChange({ issue: i.id, agent: i.agent, kind: "grant", what: `Can use ${i.appName ?? i.app} now`, why: "You gave it access." })
    await ensureApp(d, i)
    d.activity?.receipt({ agent: CARE, what, app: i.app ?? undefined })
    return rerunStopped(d, i)
  }
  if (i.kind === "stuck") {
    if (!A?.buildAgain) throw new Error("Try again on its page for now.")
    await A.buildAgain(i.agent!) // false: nothing had stopped any more; either way this question is done
    S.setIssue(i.id, { state: "gone" }) // the next watch opens it again if it is still stuck
    return
  }
  if (i.kind === "failing" || i.kind === "asked") {
    if (choice === "retry" && i.kind === "failing") {
      const a = A?.getAgent?.(i.agent!)
      if (!a || !A?.runAgain) throw new Error("This agent cannot run from here. Try Run now on its page.")
      // Care watches the run it started (Haiku test, 13 Nov: a failed retry was marked done): fixed if it works, asked again if not
      S.setIssue(i.id, { state: "open", needId: null }); S.claim(i.id)
      S.addStep(i.id, "rerun", "You asked to try again, so it is running")
      void retry(d, i.id, a)
      return
    }
    if (choice === "pause") {
      if (!A?.pauseAgent) throw new Error("Pausing is not in this copy of the app yet. Pause it on its page.")
      await A.pauseAgent(i.agent!)
      d.activity?.receipt({ agent: CARE, what: `Paused ${A.getAgent?.(i.agent!)?.name ?? "the agent"} until you change it` })
    }
    S.setIssue(i.id, { state: "gone" })
  }
}
