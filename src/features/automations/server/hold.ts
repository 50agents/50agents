// At 0 credits, automations stop (D214: "gotta stop them"). viaSocket runs the flows on its side, so stopping
// means pausing them there. We pause every live automation's flows while the workspace is blocked (Settings' gate,
// `blocked()`), remember which we paused, and resume exactly those once credits are back, never one the person paused.
// `holdPlan` is pure, tested in hold.test.ts; `enforce` applies it.
import { viasocket, workspaceId } from "@/server/viasocket"
import { blocked } from "@/server/ai"
import * as S from "./store"

export const HELD_WORDS = "Paused: out of credits"

type Lite = { id: string; status: string }
/** What to do now: pause the live automations not yet held; resume the held ones once not blocked. A person's own
 *  pause is never touched: they are not "live", and a held one the person paused is released when they pause it. */
export function holdPlan(isBlocked: boolean, autos: Lite[], held: Set<string>): { pause: string[]; resume: string[] } {
  const exists = new Set(autos.map(a => a.id))
  if (isBlocked) return { pause: autos.filter(a => a.status === "live" && !held.has(a.id)).map(a => a.id), resume: [] }
  return { pause: [], resume: [...held].filter(id => exists.has(id)) }
}

/** Pauses (or resumes) every flow of one automation in viaSocket. Throws with viaSocket's reason when any refuses. */
async function setAll(agent: string, on: boolean) {
  const u = viasocket().user(workspaceId()), errors: string[] = []
  for (const f of S.flowsOf(agent)) {
    try {
      await Promise.race([on ? u.enableFlow(f.script_id) : u.disableFlow(f.script_id), new Promise((_, no) => setTimeout(() => no(new Error("viaSocket did not answer in 20 s")), 20_000))])
    } catch (err) { errors.push((err as Error).message) }
  }
  if (errors.length) throw new Error(errors.join("; "))
}

type Store = Pick<typeof S, "heldIds" | "hold" | "release" | "holdFailed">
export type HoldDeps = { isBlocked: () => boolean; setAll: (agent: string, on: boolean) => Promise<void>; store: Store }
const live = (): HoldDeps => ({ isBlocked: () => !!blocked(), setAll, store: S })

/** Applies the plan for this workspace (call inside eachWorkspace or a request). Returns what it did, for the check. */
export async function enforce(autos: Lite[], d: HoldDeps = live()): Promise<{ paused: string[]; resumed: string[]; failed: string[] }> {
  const st = d.store
  for (const id of st.heldIds()) if (!autos.some(a => a.id === id)) st.release(id) // deleted since
  const plan = holdPlan(d.isBlocked(), autos, st.heldIds()), done = { paused: [] as string[], resumed: [] as string[], failed: [] as string[] }
  for (const id of plan.pause) {
    try { await d.setAll(id, false); st.hold(id); done.paused.push(id) } catch (err) { st.holdFailed(id, false, `pause: ${(err as Error).message}`); done.failed.push(id) }
  }
  for (const id of plan.resume) {
    try { await d.setAll(id, true); st.release(id); done.resumed.push(id) } catch (err) { st.holdFailed(id, true, `resume: ${(err as Error).message}`); done.failed.push(id) }
  }
  return done
}

/** The person paused or resumed it themselves. Paused: it is theirs now, not ours to resume. Resumed while out of
 *  credits: its flows stay paused and it is held, so it starts once credits are back. */
export function personSet(agent: string, status: "live" | "paused"): "hold" | "ok" {
  if (status === "paused") { S.release(agent); return "ok" }
  if (blocked()) { S.hold(agent); return "hold" }
  return "ok"
}
