// What a restart picks up again (D333, 25 Nov), kept apart from server.ts so it can be tested with stubs.
import * as S from "./store"

/** Every change that was waiting on its build is followed again: its landing (or its failure) and its chat line happen as
 *  if the server had not stopped. One whose result was already kept only says its line; one whose automation is gone is
 *  dropped. `land` waits for the build and lands it; `follow` is what a fresh change does with its work (Care's settled,
 *  the chat line, dropping the record). Returns the agents followed. */
export function resumeChanges<R>(d: {
  pending: S.Pending[]
  following: (agent: string) => boolean
  exists: (agent: string) => boolean
  asking: (build: string) => boolean
  land: (p: S.Pending, told: boolean) => Promise<R>
  follow: (agent: string, work: Promise<R>, by?: string) => void
  drop: (agent: string) => void
  /** The atomic claim on the record (S.claimPending): only one server that boots wins it (review, 26 Nov). */
  claim: (agent: string) => boolean
}): string[] {
  const out: string[] = []
  for (const p of d.pending) {
    if (d.following(p.agent)) continue
    if (!d.exists(p.agent)) { d.drop(p.agent); continue }
    if (!d.claim(p.agent)) continue
    d.follow(p.agent, p.result ? Promise.resolve(p.result as R) : d.land(p, d.asking(p.build)), p.by ?? undefined)
    out.push(p.agent)
  }
  return out
}

/** Everything in flight that a deploy would interrupt, for GET /admin/building. `building` stays the total, which the
 *  ship script reads; the rest says what it is made of. A restart now carries all of it on, so this only makes a restart in
 *  the middle of work rarer. */
export function inFlight(c: { builds: number; changes: number; runs: number; tries: number }) {
  return { building: c.builds + c.changes + c.runs + c.tries, ...c }
}
