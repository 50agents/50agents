// "Did not work", counted once (live proofs, 25 Nov: Home's tile said 2 while the page header said 4). Both read Agents'
// own run records, the same list the chat's failure cards come from, so the number a person sees is the number of cards.
// The tile used to count flow-log runs with a failed step, which misses a run whose log is missing or whose failure Agents
// recorded another way (a stopped build, a start that never ran).

/** Runs that did not work on the day `today` names (a run's `startedAt`, compared by `sameDay`). */
export const failedToday = (runs: { status: string; startedAt: string }[], sameDay: (iso: string) => boolean): number =>
  runs.filter(r => r.status === "failed" && sameDay(r.startedAt)).length
