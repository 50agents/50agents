// What the crew uses from Agents (D199, on main 2481baf): members owned by an app, tools lent to their runs, a run with a
// reason and work. One place, so the rest of Apps reads plainly.
import { fenced } from "@/features/agents/server/harness/fence"
import { appendBrief, briefBlock as briefOfApp, buildAgain, buildDraft, dutyRecipe, failedSteps, draftFor, lendTools, runsOfAgent, runWith, tryCrew } from "@/features/agents/server"

/** Outside text fenced as data (Agents' own helper). */
export const fence = fenced
export const crewReady = () => true
/** The app brief fenced as data, for a prompt (D338; "" when none). */
export const briefBlock = briefOfApp
export const agentsApi = {
  draftFor: (kind: string, b: Record<string, unknown>, o: { app: string }) => draftFor(kind, b, o),
  /** `o.pausedBecause`: built but left paused with that reason (a member whose trial failed, apps-1e). */
  buildDraft: (id: string, o?: { pausedBecause?: string }) => buildDraft(id, o),
  /** A build stopped at a step (its apps step at "Give access") goes on (apps-1j: after Build it's grant). */
  buildAgain: (id: string) => { try { return buildAgain(id) } catch { return false } },
  /** A member's duty tried once with the app's records tools lent over samples and every change held (apps-1e; Agents' trial). */
  tryCrew,
  lendTools,
  runWith,
  /** apps-1f-b: one line under a heading of an app's brief (Memory's appendToBrief); null without Memory. */
  appendBrief,
  /** The app and action names a duty's run kept as its recipe (names only). */
  dutyRecipe,
  /** The tool names of a run's failed steps. */
  failedSteps,
  /** True while a run of it is going (the watcher waits rather than lose what it would give). */
  busy: (id: string) => runsOfAgent(id, 1)[0]?.status === "running",
}
