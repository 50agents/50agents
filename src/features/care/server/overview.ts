// What Care knows right now, in one shape: its line ("Every agent live and running" or the issue), every agent's health,
// every connection, open issues and its changes. The screen, Home, Chief's prompt, the care_status tool and Care's chat read it.
import { blocked } from "@/server/ai"
import { CARE } from "../crew"
import { deps, missing } from "./deps"
import * as S from "./store"
import { brokenApps } from "./watch"

export type Health = "running" | "fixing" | "needs" | "failed" | "paused" | "building" | "waits"
export type AgentHealth = { id: string; name: string; kind: string; word: string; /** the app it is part of, for an app's crew member */ app: string | null; face: string; crew: string; health: Health; note: string; lastAt: string | null; issue: number | null }

const ORDER: Record<Health, number> = { needs: 0, fixing: 1, failed: 2, waits: 3, building: 4, running: 5, paused: 6 }

/** One quiet line for an agent's own page (Agents' Overview reads GET /api/care/agents/:id): Care is fixing it, it waits
 *  on the person, or Care fixed it in the last 7 days. Null when Care has nothing to say about it. */
export function careNote(agent: string): { note: string; state: "fixing" | "fixed" | "waits"; at: string; link: string } | null {
  const i = S.openIssues().find(x => x.agent === agent)
  if (i) return i.state === "asks" ? { note: `${CARE}: ${i.title}. It waits on you in Needs you.`, state: "waits", at: i.updatedAt, link: `/care/issue/${i.id}` }
    : { note: `${CARE} is fixing it: ${i.detail ?? i.title}`, state: "fixing", at: i.updatedAt, link: `/care/issue/${i.id}` }
  const g = S.openSuggestions().find(x => x.agent === agent)
  if (g) return { note: `${CARE} suggests: ${g.title}`, state: "waits", at: g.at, link: "/needs" }
  const c = S.lastChangeOf(agent)
  if (c?.kind === "pause" && Date.now() - new Date(c.at).getTime() < 7 * 864e5) return { note: `${CARE} paused it: it kept failing. Resume it once it is changed.`, state: "waits", at: c.at, link: "/care" }
  if (c?.kind === "grow" && !c.undone && Date.now() - new Date(c.at).getTime() < 7 * 864e5) return { note: `${CARE}: ${c.what}, your yes to a suggestion.`, state: "fixed", at: c.at, link: "/care" }
  if (c && c.ok && c.kind !== "pause" && c.kind !== "grow" && !c.undone && Date.now() - new Date(c.at).getTime() < 7 * 864e5) return { note: `${CARE} fixed it: ${c.what}.`, state: "fixed", at: c.at, link: "/care" }
  return null
}

/** What Care does next on an issue, in one plain line, from its state and its last step (the panel's Next, P5). */
export function nextOf(i: S.Issue, steps: S.Step[], undone = false): string {
  const last = steps.at(-1)?.kind
  if (i.state === "asks") return "It waits on you in Needs you."
  // after the fact: say what happened to the fix (manager, live check of P5)
  if (undone) return "Nothing. You undid my change, so it works as before."
  if (i.state === "fixed" || i.state === "gone") return "Nothing. It is done."
  if (i.state === "open" && i.waitsAfter !== null) return "It waits for its next real run: if that works, this closes; if it fails, I fix it."
  if (i.state === "open") return i.stop ? "It asks you at the next check, within 5 minutes." : "It starts at the next check, within 5 minutes."
  if (i.stop) return "It stops after this step, then asks you."
  if (last === "testing") return "It keeps the change if the test works, else takes it back and asks you. Usually a few minutes."
  if (last === "rerun") return "It waits for that run to finish. Usually a few minutes."
  if (last === "thinking") return "It picks one change and tests it."
  return "It works on it now."
}

export async function overview() {
  const d = await deps(), A = d.agents
  const agents = A?.allAgents?.() ?? []
  const conns = (await d.connections?.connected().catch(() => [])) ?? []
  const issues = S.openIssues()
  const byAgent = new Map(issues.filter(i => i.agent).map(i => [i.agent!, i]))
  const broken = new Set(brokenApps(conns).map(b => b.slug))

  const names = new Map(agents.map(a => [a.id, a.name]))
  const health: AgentHealth[] = agents.map(a => {
    const last = A?.runsOfAgent?.(a.id, 1)[0], k = A?.kindOf?.(a.kind)
    const issue = byAgent.get(a.id) ?? issues.find(i => i.kind === "signin" && a.apps.includes(i.app ?? ""))
    const brokenApp = a.apps.find(s => broken.has(s))
    let h: Health = "running", note = last?.recap ?? "No runs yet."
    if (a.status === "building") { h = "building"; note = "Being built." }
    else if (a.status === "paused") { h = "paused"; note = "It does not run until you resume it on its page." }
    else if (issue?.state === "fixing") { h = "fixing"; note = issue.detail ?? "It stopped." }
    else if (issue?.state === "asks" || brokenApp) { h = "needs"; note = issue?.title ?? `${conns.find(c => c.slug === brokenApp)?.name}'s sign-in expired.` }
    else if (last?.status === "failed" || a.status === "broken") { h = "failed"; note = last?.recap ?? "Its last run did not work." }
    else if (last?.status === "waits") { h = "waits"; note = "A send waits on you." }
    // an app's crew member says which app it is part of, since Agents' own list leaves crew members out
    return { id: a.id, name: a.name, kind: a.kind, word: k?.word ?? a.kind, app: a.app ? names.get(a.app) ?? null : null, face: k?.face ?? "ai", crew: a.face, health: h, note: note.slice(0, 200), lastAt: last ? last.endedAt ?? last.startedAt : null, issue: issue?.id ?? null }
  })

  const asks = issues.filter(i => i.state === "asks").length
  // an issue waiting for a real run is not being fixed (21 Nov): it shows on its agent, not as "Fixing"
  // only an issue Mend is on says "Fixing" (audit contradiction 8): one only found, or parked, says "Found"
  const fixing = issues.filter(i => i.state === "fixing").length
  const found = issues.filter(i => i.state === "open" && i.waitsAfter === null)
  const paused = health.filter(h => h.health === "paused").length
  const live = health.filter(h => h.health === "running" || h.health === "waits").length
  const watching = agents.filter(a => a.status === "live" || a.status === "broken").length
  // never "Every agent live and running" with none running (manager, live test 13 Nov)
  // out of credits: everything waits, and Care says so plainly with a sad face (tone warning)
  // asked as automatic work, so a person's look still shows the breaker's pause
  const held = blocked({ person: false, ai: true })
  const credits = held ? (/out of credits/i.test(held) ? "Everything is paused: out of credits" : "Automatic work is paused: over 300 credits in the last hour") : null
  const quiet = credits ? null : !agents.length ? "No agents yet" : !watching && !issues.length ? (paused === agents.length ? "Every agent paused by you" : "No agents running yet") : null
  const line = credits ? credits : quiet ? quiet
    : asks ? (asks === 1 ? issues.find(i => i.state === "asks")!.title : `${asks} things need you`)
    : fixing ? (fixing === 1 ? `Fixing: ${issues.find(i => i.state === "fixing")!.title}` : `Fixing ${fixing} things`)
    : found.length ? (found.length === 1 ? `Found: ${found[0].title}` : `Found ${found.length} things`)
    : health.some(h => h.health === "failed") ? `${health.filter(h => h.health === "failed").length} agent${health.filter(h => h.health === "failed").length === 1 ? "" : "s"} did not work last time`
    : paused ? `${watching} running · ${paused} paused by you`
    : `Every agent live and running`
  const tone = credits ? "warning" : quiet ? "muted" : asks ? "warning" : fixing || found.length || health.some(h => h.health === "failed") ? "info" : "success"

  // Undo state is the agent's own (its versions), so an Undo made on the agent's page shows here too
  const versions = new Map<string, { n: number; undone: boolean }[]>()
  const vs = (agent: string) => { if (!versions.has(agent)) versions.set(agent, A?.versionsOfAgent?.(agent) ?? []); return versions.get(agent)! }
  const shown = (c: S.Change) => {
    // state, for the screen: kept (Undo while it is the agent's latest), undone (by the person), taken back (its test failed, Care undid it), or a run's outcome
    if ((c.kind !== "version" && c.kind !== "grow") || !c.agent || c.version == null) return { ...c, state: c.ok ? "done" : "failed", canUndo: false }
    const v = vs(c.agent), undone = c.undone || !!v.find(x => x.n === c.version)?.undone
    const state = !c.ok ? "taken back" : undone ? "undone" : "kept"
    return { ...c, undone, state, canUndo: state === "kept" && !!A?.undoAgent && v.find(x => !x.undone)?.n === c.version }
  }
  return {
    line, tone, live, paused, total: agents.length,
    // problems first: what needs the person, what Care is fixing, what failed; then the rest
    agents: [...health].sort((x, y) => ORDER[x.health] - ORDER[y.health]),
    connections: conns.map(c => ({ slug: c.slug, name: c.name, label: c.label, works: c.status === "works", usedBy: agents.filter(a => a.apps.includes(c.slug)).map(a => a.name) })),
    // only what the screen shows: no keys, run ids or tries
    issues: issues.map(i => ({ id: i.id, kind: i.kind, agent: i.agent, agentName: i.agent ? names.get(i.agent) ?? null : null, app: i.app, appName: i.appName, title: i.title, detail: i.detail, state: i.waitsAfter !== null && i.state === "open" ? "waits" as const : i.state, needId: i.needId, createdAt: i.createdAt })),
    checkedAt: S.seen.get(),
    changes: S.changes(30).map(c => { const x = shown(c); return { id: x.id, issue: x.issue, agent: x.agent, agentName: x.agent ? names.get(x.agent) ?? null : null, kind: x.kind, what: x.what, why: x.why, state: x.state, canUndo: x.canUndo, at: x.at } }),
    missing: await missing(),
  }
}
