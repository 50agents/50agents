// The free preflight (0 credits): for each case, what the account lacks, read from connections and the set-up card's own option
// lists (the same free calls the automations bench's `missing` makes) and the fixture notes. No Captain, no agent, no AI call.
// A case that lacks anything is skipped before any AI is spent.
import { missing } from "@/features/automations/bench"
import { CASES, type BenchCase } from "./cases"

export type Conn = { app: string; status: string; account?: string }
export type Options = (n: { app: string; key: string; field: string }, field?: string, chosen?: Record<string, unknown>) => Promise<{ options?: { label: string; value?: unknown }[]; error?: string } | null>
export type Pre = { id: string; ready: boolean; lacks: string[] }

/** Pure: what the connections lack for one case. */
export function connectionsLack(c: BenchCase, conns: Conn[]): string[] {
  return c.needs.connections.filter(app => !conns.some(k => k.app.toLowerCase() === app.toLowerCase() && k.status === "ok")).map(app => `no working ${app} connection`)
}
/** Pure: the made-up facts nothing free can read, until BENCH_CONFIRM names the case (`BENCH_CONFIRM=B03,B07`). */
export function confirmLack(c: BenchCase, confirmed: string[]): string[] {
  return c.needs.confirm.length && !confirmed.map(x => x.trim().toUpperCase()).includes(c.id) ? c.needs.confirm.map(w => `not checkable free, set BENCH_CONFIRM=${c.id} once true: ${w}`) : []
}
export async function preflight(conns: Conn[], options: Options, confirmed: string[], only?: string[]): Promise<Pre[]> {
  const out: Pre[] = []
  for (const c of CASES.filter(c => !only || only.includes(c.id))) {
    const lacks = [...connectionsLack(c, conns), ...confirmLack(c, confirmed), ...(c.needs.sheets.length ? await missing({ has: c.needs.sheets, ask: "" }, options as never) : [])]
    out.push({ id: c.id, ready: !lacks.length, lacks })
  }
  return out
}
