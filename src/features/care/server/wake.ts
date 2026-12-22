// Faster fixes (audit proposal 8, D320): Agents tells Care the moment a run fails, so Watch looks within seconds instead of
// at the next 5-minute tick. Loaded by path by Agents (`careWake` in agents/server/deps.ts), called after a failed run is
// recorded; fire and forget, so nothing here can touch the run. The 5-minute tick stays as the backstop.
import { inWorkspace, ws } from "@/server/workspace"
import { watchAgain } from "./watch"

/** Failures that land within this of each other share one look (an automation's burst, a crew's duties together). */
let wakeAfter = 5_000
const waiting = new Map<string, ReturnType<typeof setTimeout>>()

/** A run just failed in this workspace: one Watch pass in a few seconds. Returns false when one is already coming. */
export function runFailed(_agent: string, _run: number): boolean {
  const w = ws()
  if (waiting.has(w.id)) return false
  const t = setTimeout(() => {
    waiting.delete(w.id)
    inWorkspace(w, undefined, () => watchAgain()).catch(err => console.error("[care] wake", (err as Error)?.stack ?? err))
  }, wakeAfter)
  t.unref?.()
  waiting.set(w.id, t)
  return true
}

/** Tests only: a shorter wait. */
export const wakeAfterForTest = (ms: number) => { wakeAfter = ms }
