// One Care (audit proposal 6: "your call"). Apps' weekly Review is Care's Grow for an app: its AI is charged
// as Care and "Add it" saves a version by Care, but Care's rules, Changes list and limits never saw it. Apps loads this
// file by path (Care may be missing) and asks two things:
// - growFor(app): may the timer's weekly Review run now? Only while Settings' Care rule "grow" is on, and at most one
//   Grow idea a day across the workspace (Care's own and apps' reviews together). A yes counts as that day's idea.
//   Review now, which the person taps, does not ask: they asked.
// - noteGrowChange(...): "Add it" was tapped and saved as a version: Care lists it on Changes (kind grow, with Undo) and
//   writes the receipt as Care.
import { CARE } from "../crew"
import { deps, rulesOf } from "./deps"
import * as S from "./store"

const DAY = 86_400_000

export async function growFor(app: string): Promise<{ ok: true } | { ok: false; why: string }> {
  const d = await deps()
  if (!rulesOf(d).grow) return { ok: false, why: `You turned off ${CARE}'s suggestions in Settings.` }
  const last = S.lastSuggestionAt()
  if (last && Date.now() - new Date(last).getTime() < DAY) return { ok: false, why: `${CARE} already had one idea today.` }
  if (S.openIssues().some(i => i.agent === app)) return { ok: false, why: `${CARE} is fixing it.` }
  S.appReviewAt.set(new Date().toISOString())
  return { ok: true }
}

export async function noteGrowChange(c: { agent: string; name: string; version: number; what: string; why?: string }) {
  const d = await deps()
  const what = String(c.what).trim().slice(0, 200), why = String(c.why ?? "").trim().slice(0, 400) || null
  S.addChange({ agent: c.agent, kind: "grow", what, why, version: c.version })
  d.activity?.receipt({ agent: CARE, what: `${c.name}: ${what}. You added it from its Review; undo it on Care.` })
  return true
}
