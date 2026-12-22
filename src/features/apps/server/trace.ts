// The trace of a build (slice 1d-1): where its time and credits go. Each model turn (what for, tokens, credits, seconds), each real
// read (source, items, seconds), each check (name, ok), and a `step` for a wall-clock stretch (the plan, last answer to card).
// Never a person's data: a check keeps its name and pass or fail, a failure only a short class (`Why`), never provider text.
// Written to `apps_build_trace`; credits and seconds are summed onto the session. Never throws: a trace that cannot be written
// is left out, it never stops a build.
import type { AiUsage } from "@/server/ai"
import * as S from "./store"

let creditsForAi: ((usd: number) => number) | null = null
// the price list lives in Settings; if it is not there, credits are simply not known (null)
void import("@/features/settings/pricing").then(m => { creditsForAi = (m as { creditsForAi?: (usd: number) => number }).creditsForAi ?? null }).catch(() => {})

export const secs = (since: number) => Math.round((Date.now() - since) / 100) / 10
const round = (n: number) => Math.round(n * 100) / 100

/** Why something failed, as one short class and never the provider's own text (that can quote a person's data): the trace holds no person's data. */
export type Why = "auth" | "not found" | "timeout" | "needs a pick" | "other"
export function whyOf(err: unknown): Why {
  const e = err as { status?: number; statusCode?: number; code?: string; message?: string; body?: { status?: number; message?: string; errorMsg?: { message?: string } } } | null
  const status = Number(e?.status ?? e?.statusCode ?? e?.body?.status), msg = `${e?.code ?? ""} ${e?.message ?? ""} ${e?.body?.errorMsg?.message ?? e?.body?.message ?? ""}`
  if (status === 401 || status === 403 || /\b(401|403)\b|unauthori[sz]ed|forbidden|sign(ing)? in|expired|not connected|auth/i.test(msg)) return "auth"
  if (status === 404 || /\b404\b|not found/i.test(msg)) return "not found"
  if (status === 408 || status === 504 || /timed? ?out|etimedout|slow|abort/i.test(msg)) return "timeout"
  return "other"
}

/** What one build's trace takes in. `turn` is a model call; `read` one source read; `check` one check; `step` a stretch of the build's own clock. */
export type Tracer = {
  turn(what: string, seconds: number, o?: { usage?: AiUsage; ok?: boolean; why?: Why }): void
  read(source: string, items: number, seconds: number, o?: { ok?: boolean; why?: Why }): void
  check(name: string, ok: boolean, seconds?: number): void
  step(what: string, seconds: number): void
}

/** The credits and seconds of a trace (steps are wall clock and not added: they would count the turns inside them twice). */
export function sumOf(rows: Pick<S.TraceRow, "kind" | "seconds" | "credits">[]) {
  const work = rows.filter(r => r.kind !== "step")
  return { credits: round(work.reduce((n, r) => n + (r.credits ?? 0), 0)), seconds: round(work.reduce((n, r) => n + r.seconds, 0)) }
}

export function tracer(build: string): Tracer {
  const put = (r: S.TraceRow) => {
    try {
      S.addTrace(build, r)
      const s = S.getBuild(build)
      if (s) { const t = sumOf(S.traceOf(build)); S.saveBuild({ ...s, credits: t.credits, seconds: t.seconds }) }
    } catch (err) { console.error("[apps] trace", (err as Error).message) }
  }
  return {
    turn: (what, seconds, o) => put({
      kind: "turn", what, seconds, ok: o?.ok ?? true, words: o?.why ?? null,
      tokensIn: o?.usage?.input_tokens ?? null, tokensOut: o?.usage?.output_tokens ?? null,
      credits: typeof o?.usage?.cost === "number" && creditsForAi ? creditsForAi(o.usage.cost) : null,
    }),
    read: (source, items, seconds, o) => put({ kind: "read", what: source, items, seconds, ok: o?.ok ?? true, words: o?.why ?? null }),
    check: (name, ok, seconds) => put({ kind: "check", what: name, seconds: seconds ?? 0, ok }),
    step: (what, seconds) => put({ kind: "step", what, seconds }),
  }
}

/** The line on the plan card (1d-2, item 7), in plain words and read from the trace alone: what was read, how many checks were fixed
 *  by a fix round (failed before, passing now). No credits: the team parked every credit view (D344, 26 Nov); the trace keeps them. Null when there is no trace. */
export function planLine(rows: Pick<S.TraceRow, "kind" | "what" | "seconds" | "credits" | "items" | "ok">[]): string | null {
  if (!rows.some(r => r.kind === "turn" || r.kind === "read")) return null
  const read = new Map<string, number>()
  for (const r of rows) if (r.kind === "read" && r.ok !== false && (r.items ?? 0) > 0) read.set(r.what, r.items ?? 0)
  const said = [...read].map(([source, n]) => `${n} ${/sheet|table|airtable|excel/i.test(source) ? (n === 1 ? "row" : "rows") : (n === 1 ? "item" : "items")} from ${source}`)
  const state = new Map<string, { failed: boolean; ok: boolean }>()
  for (const r of rows) if (r.kind === "check") { const k = state.get(r.what) ?? { failed: false, ok: true }; state.set(r.what, { failed: k.failed || r.ok === false, ok: r.ok !== false }) }
  const fixed = [...state.values()].filter(k => k.failed && k.ok).length
  return [
    said.length ? `Read ${said.join(" and ")}.` : "",
    fixed ? `${fixed} ${fixed === 1 ? "check" : "checks"} fixed.` : "No checks needed fixing.",
  ].filter(Boolean).join(" ")
}
