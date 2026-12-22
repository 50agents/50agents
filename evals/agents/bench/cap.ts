// The hard cap (BENCH_CAP, credits), checked against Settings' spent ledger between cases. Pure so the tests hold it.
// A case cannot be stopped once its build starts, so it starts only when what the run spent so far plus the case's own cost
// (at least 1.5 times its expected cost, or the dearest case so far) stays within the cap. Null when it may start.
export function capStop(spent: number, cap: number | undefined, cost: number, dearest = 0): string | null {
  if (cap === undefined || !Number.isFinite(cap) || cap <= 0) return "no BENCH_CAP set: a real run needs one (credits, e.g. BENCH_CAP=60)"
  const room = Math.max(dearest, Math.ceil(cost * 1.5))
  return spent + room > cap ? `the cap: ${Math.round(spent)} of ${cap} spent, and this case can cost ${room}` : null
}
export const capOf = (env: Record<string, string | undefined>) => { const n = Number(env.BENCH_CAP); return Number.isFinite(n) && n > 0 ? n : undefined }
