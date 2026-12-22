// P54 (slice 1h): a record change that belongs to a send waits for that send. Code only, no AI. The signal is the send's task in
// Tasks (`sendOfNeed(needId)`: its status), not the yes alone: a send that was approved and then failed never makes the change.
// Tasks' export is loaded by path and may not exist yet: then `need` is refused with a plain reason and nothing is applied.
import path from "node:path"
import { pathToFileURL } from "node:url"
import * as S from "./store"

export type SendOf = (needId: string) => { status: string; runAt?: string | null; owner?: string | null } | null
/** `sendOfNeed` as loaded (undefined: not tried yet, null: Tasks has no such export). `load` is the seam tests swap. */
export const pendingDeps: { sendOfNeed: SendOf | null | undefined; load: () => Promise<{ sendOfNeed?: SendOf } | null> } = {
  sendOfNeed: undefined,
  load: () => import(pathToFileURL(path.join(import.meta.dirname, "../../tasks/server.ts")).href).catch(() => null) as Promise<{ sendOfNeed?: SendOf } | null>,
}
/** Tries the loader until it has found the export (a missing one is looked for again each tick: cheap, the import is cached). */
export async function loadSend() {
  if (typeof pendingDeps.sendOfNeed === "function") return
  try { const m = await pendingDeps.load(); pendingDeps.sendOfNeed = typeof m?.sendOfNeed === "function" ? m.sendOfNeed : null } catch { pendingDeps.sendOfNeed = null }
}
export const canHold = () => typeof pendingDeps.sendOfNeed === "function"
export const CANT_HOLD = "Can't hold this change for the send's yes right now; leave the field as it is and note what waits."
export const HELD = "Waits for the person's yes on that send; it is made once they approve."
export const DAYS = 7, DAY = 86_400_000 // unknown send: 7 days; held or long-overdue scheduled send: 1 day

/** P70 (manager's seam check): a need id is written by the model, so at records_change it must be a send that exists, is still
 *  waiting (needs or held), and was asked for by this crew member's own run. Otherwise a plain reason, nothing held. */
export function checkNeed(need: string, crew: string | undefined): string | null {
  const look = pendingDeps.sendOfNeed
  if (typeof look !== "function") return CANT_HOLD
  let send: ReturnType<SendOf>
  try { send = look(need) } catch { return CANT_HOLD }
  if (!send) return "No send of yours waits with that need id. Nothing changed."
  if (!crew || send.owner !== crew) return "That send is not one of yours. Nothing changed."
  if (send.status !== "needs" && send.status !== "held") return `That send is no longer waiting (${send.status}). Nothing changed: change the field only for a send that waits on the person.`
  return null
}
const DROP: Record<string, string> = { failed: "Not made: the send failed", declined: "Not made: you declined the send", cancelled: "Not made: the send was cancelled" }

/** Settles every pending change (of one app, or all): done applies as the member who asked; failed, declined and cancelled drop; needs
 *  (not answered yet), running and a send scheduled for later keep; a record never waits forever: a send held over a day, or scheduled
 *  and over a day past its time, drops ("the send never went"); a send Tasks does not know drops after 7 days. One story row and one
 *  note each. Never throws. */
export function settlePending(app?: string, at = Date.now()) {
  const look = pendingDeps.sendOfNeed
  if (typeof look !== "function") return
  let rows: S.Pending[] = []
  try { rows = S.pendingOf(app) } catch { return }
  for (const p of rows) {
    try {
      let send: ReturnType<SendOf>
      try { send = look(p.need) } catch { continue } // Tasks hiccuped: keep, try again
      const status = send?.status, age = at - new Date(p.at).getTime()
      const overdue = status === "scheduled" && !!send?.runAt && at - new Date(send.runAt).getTime() > DAY
      if (status === "done") {
        S.dropPending(p.id)
        try { S.changeRecord(p.app, p.record, p.set, p.by); S.noteOn(p.app, p.record, p.by, "Made after your yes, once the email went.") }
        catch { S.noteOn(p.app, p.record, p.by, "Not made: the record changed or is gone.") }
      } else if (status && DROP[status]) {
        S.dropPending(p.id); S.noteOn(p.app, p.record, p.by, `${DROP[status]}.`)
      } else if ((status === "held" && age > DAY) || overdue) {
        S.dropPending(p.id); S.noteOn(p.app, p.record, p.by, "Not made: the send never went.")
      } else if (!send && age > DAYS * DAY) {
        S.dropPending(p.id); S.noteOn(p.app, p.record, p.by, `Not made: the send is gone and no answer came in ${DAYS} days.`)
      } // else still waiting: kept
    } catch (err) { console.error("[apps] pending", (err as Error).message) }
  }
}
