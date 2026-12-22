// What Care uses from other features, in one place, only through helpers they export on purpose (never their tables):
// Agents (agents, runs, a run again, a change as a version, Undo), Needs you (open, close, list its own items),
// Connections (status, access) and Activity (receipts). Loaded by path, so Care runs (with less) when one is missing,
// and one of them failing never breaks Care. A helper a feature has not exported yet reads as missing.
import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"
import type { NeedItem } from "@/server/feature"

export type Agent = { id: string; kind: string; name: string; face: string; job: string; status: "building" | "live" | "paused" | "broken"; apps: string[]; /** an app's crew member: its app's agent id */ app?: string | null; updatedAt?: string; /** its build, step by step; a stopped step is state "failed" */ build?: { state: string; app?: string }[] }
/** What would fix a failed run (Agents, P6), worked out when read: connect an app (add: the agent does not list it yet), retry, or open the agent. */
export type RunFix = { kind: "connect"; app: string; add?: boolean } | { kind: "retry" } | { kind: "open" }
export type Run = { id: number; agent: string; status: "running" | "done" | "waits" | "failed"; why: string; recap: string | null; startedAt: string; endedAt: string | null; /** a failed run's why, plain words (P6) */ reason?: string | null; fix?: RunFix | null; /** what its steps got and gave (automations, P43) */ output?: string }
export type Version = { n: number; what: string; by: string; undone: boolean; at: string }
type Agents = {
  allAgents?: () => Agent[]
  getAgent?: (id: string) => Agent | undefined
  kindOf?: (kind: string) => { word?: string; face?: string } | undefined
  /** Runs that started or ended after `iso`, oldest first. */
  runsSince?: (iso: string) => Run[]
  runsOfAgent?: (id: string, limit?: number) => Run[]
  /** `asked: true` only for the person's own retry (it runs like Run now); without it, Care's own re-run is automatic (Agents' A2). */
  runAgain?: (id: string, o?: { asked?: boolean }) => Promise<Run | null>
  changeAgent?: (id: string, patch: { instructions?: string; apps?: string[] }, what: string) => Promise<number>
  undoAgent?: (id: string, n: number) => Promise<number | string>
  versionsOfAgent?: (id: string) => Version[]
  instructionsOf?: (id: string) => Promise<string>
  pauseAgent?: (id: string) => Promise<void>
  /** Waits for a change the agent's kind works out after it is saved (an automation's new steps): null once it landed. */
  changeSettled?: (id: string) => Promise<string | null>
  /** Goes on with a build that stopped (Agents' continueBuild), as its own Try again does. */
  /** True when it started again, false when nothing had stopped; returns at once, the build goes on in the background. */
  buildAgain?: (id: string) => boolean | Promise<boolean>
  /** A version as anyone (Care's own fixes are "care", the fixes Captain makes when asked are "chief"). */
  changeAgentAs?: (id: string, patch: { instructions?: string; apps?: string[] }, by: "care" | "chief", what: string) => Promise<number>
  /** A line in an agent's own chat, with a version card or a Needs you card under it. */
  sayInChat?: (id: string, text: string, o?: { version?: number | null; need?: string | null }) => boolean
}
/** Apps: an app seen whole, a change to its shape in words as a version, a crew duty run again as a fix's test. */
type Apps = {
  appText?: (id: string) => string | null | Promise<string | null>
  changeAppAs?: (id: string, request: string, by: "care" | "chief") => Promise<{ version: number; did: string[]; what: string } | string>
  retryDuty?: (member: string, why?: string) => Promise<Run | null>
  sayInAppChat?: (id: string, text: string, version?: number | null) => boolean
}
type Needs = {
  openNeed: (item: NeedItem) => string
  closeNeed?: (id: string, note?: string) => boolean
  openNeedsOf?: (feature: string) => { id: string; kind: string; payload: unknown }[]
}
export type Conn = { slug: string; name: string; label: string; status: "works" | "needs reconnecting" }
type Connections = {
  connected: () => Promise<Conn[]>
  accessFor: (slug: string, agent?: string) => "works" | "limited" | "missing"
  grantAccess: (slug: string, agent: string) => boolean
  /** apps-1k: why the tapper may not give it and who may (the connection's person, else Owners and Admins); null when they may. Optional: an older Connections has none. */
  grantRefusal?: (slug: string, agent: string, names: { agent: string; app: string }) => { say: string; askFor: string | null; byName: string | null } | null
}
/** Settings' Care rules (manager, 13 Nov): what Care may do alone. Defaults are how Care works with no Settings. */
export type CareRules = { rerun: boolean; fix: boolean; pause: "ask" | "alone"; grow: boolean }
export const CARE_DEFAULT: CareRules = { rerun: true, fix: true, pause: "ask", grow: true }
type Settings = { careRules?: () => Partial<CareRules> }
type Tasks = {
  tasksBy?: (owner: string, sinceIso: string) => { id: number; title: string; status: string }[]
  /** A run's tool calls: the app calls one agent made in a span of time, with what it asked and what came back. */
  toolCallsOf?: (owner: string, fromIso: string, toIso?: string, limit?: number) => { at: string; app: string | null; action: string | null; input: string; status: string; result: string }[]
}
type Activity = { receipt: (r: { agent: string; what: string; app?: string; ok?: boolean; detail?: string; link?: string }) => void }
export type Deps = { agents: Agents | null; needs: Needs | null; connections: Connections | null; activity: Activity | null; settings?: Settings | null; tasks?: Tasks | null; apps?: Apps | null
  /** Agents' `TASK_WHY` (harness/inbox.ts): a run doing the person's one-off tasks, whose outcome is said in the agent's own chat. Never Care's. */
  taskWhy?: string | null
  /** What 50agents knows about an app (Care's harness, 3a): the automation builder's reviewed lessons and Tasks' tips, for Fix. */
  knowledge?: ((app: string) => string[]) | null
  /** Automations' `settledTest` (3b): waits for a change's new steps like `changeSettled`, and says what its sandbox test ran on. */
  settledTest?: ((id: string) => Promise<{ ok: true; test: ChangeTest | null } | { ok: false; why: string }>) | null }
/** What Automations' builder tested a change on, in our sandbox: `real` false is made-up items in the event's real shape. */
export type ChangeTest = { real: boolean; ran: string[]; held: string[] }

const here = import.meta.dirname
async function load<T>(rel: string): Promise<T | null> {
  const file = path.join(here, "../..", rel)
  if (!fs.existsSync(file)) return null
  try { return (await import(pathToFileURL(file).href)) as T } catch (err) { console.error(`[care] ${rel} did not load`, err); return null }
}
let cache: Promise<Deps> | undefined
export const deps = () => (cache ??= Promise.all([
  load<Agents>("agents/server.ts"), load<Needs>("needs/server.ts"), load<Connections>("connections/server.ts"), load<Activity>("activity/server.ts"),
  load<Settings>("settings/server.ts"), load<Tasks>("tasks/server.ts"), load<Apps>("apps/server.ts"), load<{ TASK_WHY?: string }>("agents/server/harness/inbox.ts"),
  load<{ lessonsFor?: (app: string) => string[] }>("automations/server/lessons.ts"), load<{ tipsFor?: (app: string) => string[] }>("tasks/tips.ts"),
  load<{ settledTest?: Deps["settledTest"] }>("automations/server.ts"),
]).then(([agents, needs, connections, activity, settings, tasks, apps, inbox, lessons, tips, automations]) => ({ agents, needs, connections, activity, settings, tasks, apps, taskWhy: inbox?.TASK_WHY ?? null,
  settledTest: automations?.settledTest ?? null,
  knowledge: lessons?.lessonsFor || tips?.tipsFor ? (app: string) => [...new Set([...(lessons?.lessonsFor?.(app) ?? []), ...(tips?.tipsFor?.(app) ?? [])])] : null })))

/** A run from the agent's task list (the person's one-off asks): its outcome is the agent's to say in its chat, so Care never
 *  counts it, reruns it or fixes the agent over it. Follow-up runs (`FOLLOWUP_WHY`) are the agent's own work and stay watched. */
export const taskRun = (d: Deps, r: { why: string } | undefined) => !!r && !!d.taskWhy && r.why === d.taskWhy
/** An agent's last runs that failed, without its task-list runs. */
export const failedOf = (d: Deps, id: string, limit = 10) => (d.agents?.runsOfAgent?.(id, limit) ?? []).filter(r => r.status === "failed" && !taskRun(d, r))

/** Captain's later line in a chat (`noteInChat`, chief/CLAUDE.md), loaded at call time so Care runs without Captain
 *  (proposal 5). The chat id is only ever one a tool call's `x-50agents-chat` header gave, never the model's. */
export type ChiefNote = { noteInChat?: (chat: string, text: string, opts?: { link?: string }) => boolean }
let noteForTest: ChiefNote | undefined
export const chiefNote = () => noteForTest ? Promise.resolve(noteForTest) : load<ChiefNote>("chief/server.ts")
/** Tests only: a stand-in for Captain's noteInChat. */
export const chiefNoteForTest = (n: ChiefNote | undefined) => { noteForTest = n }

/** The Care rules now: Settings' when it is there (read fresh each time), else the defaults. A broken Settings never stops Care. */
export function rulesOf(d: Deps): CareRules {
  try { return { ...CARE_DEFAULT, ...(d.settings?.careRules?.() ?? {}) } } catch { return CARE_DEFAULT }
}

/** What Care cannot do in this copy, in plain words, for its screen and its notes. */
export async function missing(): Promise<string[]> {
  const d = await deps(), a = d.agents
  return [
    !a?.runsSince && "see every run (Agents' runsSince)",
    !a?.runAgain && "run an agent again (Agents' runAgain)",
    !a?.changeAgent && "fix an agent as a version (Agents' changeAgent)",
    !d.needs?.closeNeed && "clear a question once it is solved (Needs you's closeNeed)",
    !a?.pauseAgent && "pause an agent that keeps failing (Agents' pauseAgent)",
  ].filter(Boolean) as string[]
}

/** Tests only. */
export const depsForTest = (d: Partial<Deps>) => { cache = Promise.resolve({ agents: null, needs: null, connections: null, activity: null, ...d }) }

/** The longest instructions an agent keeps (Agents' own cut on a change, 6,000 characters). Fix and Grow read them whole
 *  up to this and never rewrite longer ones, since a rewrite of a cut copy loses the end (audit contradiction 9). */
export const MAX_INSTRUCTIONS = 6000
