// After a restart, a Run now or a try that was waiting for viaSocket's run is finished into the SAME run row (D333, 25 Nov,
// the team: "everything survives a restart"). The run itself lives in viaSocket and does not stop for our restart: the boot
// looks it up in the flow's history (the look Run now does), takes it in once (its hit is claimed, so the 30 s sync never
// records it a second time) and says how it went. A try then gets its chat line and clean-up as onTry would have given.
// After 10 minutes with nothing found it ends honestly, never left "running".
import { receipt } from "@/features/activity/server"
import { amendRun, getAgent, runsOfAgent, type RunResult } from "@/features/agents/server"
import { viasocket, workspaceId } from "@/server/viasocket"
import { flowToken, runHistory, type FlowRun } from "./flows"
import { configOf, dayOf, keepFromSync, LOST_WORDS, RECOVER_GAP_MS, RECOVER_MS, releaseSync, resultOfFound, trackWait } from "./run"
import { afterTry, type Payload } from "./try"
import * as S from "./store"

type Agent = NonNullable<ReturnType<typeof getAgent>>
export type Deps = {
  agent: (id: string) => Agent | null | undefined
  history: (scriptId: string) => Promise<FlowRun[]>
  found: (a: Agent, c: NonNullable<ReturnType<typeof configOf>>, fr: FlowRun, run: { id: number }, o: { sample: boolean; sent: string }) => Promise<RunResult>
  /** Puts the result on the run's row; false when the row could not take it. */
  end: (agent: string, run: number, r: RunResult) => boolean
  after: (row: S.Waiting, a: Agent, r: RunResult) => void
  /** Switches the flow off again when it was switched on only for this run and the automation is not live. */
  switchOff: (a: Agent, scriptId: string) => Promise<void>
  sleep: (ms: number) => Promise<void>
  now: () => number
}

/** Agents' sweep fails a run its server no longer holds, so the row is read once (which sweeps it) and then amended with the
 *  real result. (Without a hook in Agents' sweep the row shows the restart for the seconds before; see the receipt.) */
const endRow: Deps["end"] = (agent, run, r) => {
  runsOfAgent(agent, 1)
  return amendRun(agent, run, { status: r.status, recap: r.recap ?? "", ...(r.item ? { item: r.item } : {}), ...(r.real === undefined ? {} : { real: r.real }) })
}
export const realDeps: Deps = {
  agent: id => getAgent(id),
  history: async id => runHistory(await flowToken(), id, 20),
  found: resultOfFound as Deps["found"],
  end: endRow,
  after: (row, a, r) => {
    if (row.kind === "try") { const plan = configOf(a)?.plan; if (plan) afterTry({ agent: a.id, name: a.name } satisfies Payload, plan, { id: row.run, status: r.status, recap: r.recap }) }
    else receipt({ agent: a.name, what: r.recap ?? "Run finished", ok: r.status !== "failed" })
  },
  switchOff: async (_a, scriptId) => { await viasocket().user(workspaceId()).disableFlow(scriptId) },
  sleep: ms => new Promise(r => setTimeout(r, ms)),
  now: () => Date.now(),
}

/** One wait carried on: found and finished into its own run, or ended honestly. */
export async function recoverOne(row: S.Waiting, d: Deps = realDeps): Promise<"found" | "lost" | "gone"> {
  const a = d.agent(row.agent)
  if (!a) { S.dropWaiting(row.run); return "gone" }
  const release = trackWait(row.kind)
  // the sync leaves this run to us, as it left it to Run now
  keepFromSync(a.id, row.since)
  try {
    const c = configOf(a)
    let result: RunResult, fr: FlowRun | undefined
    // a wait left long ago (a long outage) is looked up once, not waited for
    const once = d.now() - Date.parse(row.since) > 30 * 60_000, deadline = d.now() + RECOVER_MS
    for (;;) {
      const runs = await d.history(row.scriptId).catch(() => [] as FlowRun[])
      fr = row.hit ? runs.find(r => r.flowHitId === row.hit) : runs.find(r => r.createdAt >= row.since && S.claimHit(r.flowHitId, a.id, dayOf(r.createdAt)))
      if (fr || once || d.now() > deadline || !c) break
      await d.sleep(RECOVER_GAP_MS)
    }
    if (fr && c) result = await d.found(a, c, fr, { id: row.run }, row.meta).catch(err => ({ status: "failed" as const, recap: `50agents restarted while this ran, and its result could not be read afterwards (${String((err as Error).message).slice(0, 120)}). Open viaSocket's log to see how it went.` }))
    else result = { status: "failed", recap: LOST_WORDS }
    // the row first, then what follows it (a try's words read the row)
    d.end(a.id, row.run, result)
    d.after(row, a, result)
    if (row.meta.only && d.agent(a.id)?.status !== "live") await d.switchOff(a, row.scriptId).catch(err => console.error("[automations] pausing again after a carried-on run", (err as Error).message))
    return fr ? "found" : "lost"
  } finally {
    release()
    releaseSync(a.id, row.since)
    S.dropWaiting(row.run)
  }
}

/** Every wait this workspace had when the server stopped, each carried on in the background (call inside the workspace). The
 *  promises are returned for tests; the boot does not wait on them. */
export function recoverWaits(d: Deps = realDeps): Promise<unknown>[] {
  // claimed first (review, 26 Nov): a server that overlaps this one in a deploy cannot carry on the same wait
  return S.waitingRows().filter(row => S.claimWaiting(row.run)).map(row => recoverOne(row, d).catch(err => { console.error(`[automations] carrying on run ${row.run}`, (err as Error).message) }))
}
