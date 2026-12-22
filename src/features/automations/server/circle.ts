// A build going round in circles stops and says so (P172, systems rerun 7, 2 Dec). Part 2 of a system spent 240 credits in about
// two and a half minutes probing how Google Sheets' Update row finds its row, one new probe after another. The seasoned
// builder's guard (progress.ts) trips only when an answer or a blocker comes back word for word, and a probe with new
// arguments is a new answer, so it never tripped; the other limits (16 turns, 4 minutes, 1,000 credits) are far above
// what a part costs (about 80 to 130). This adds three stops, each on what the build did, never on a person's choice:
//  1. the same failure again: a plan the check or the test refused for the same reason a third time;
//  2. told to ask and carried on: after "no more tests, ask", any turn that is not the question;
//  3. spend with nothing to show: CIRCLE_CREDITS spent since the first refusal, and still no plan that passed.
// Pure, tested in circle.test.ts.
import { sameBlocker } from "./progress"

export const SAME_FAILURES = 3
export const CIRCLE_CREDITS = 150

export type Circle = {
  /** what each refused write_plan said, short */
  rounds: string[]
  /** credits spent when the first refusal came */
  from?: number
  /** the builder was told to ask the person (no more tests) */
  told?: boolean
}
export type Circled = { why: "same" | "told" | "spend"; about: string }

const textOf = (answer: unknown): string => {
  const a = answer as { fix?: unknown; problems?: unknown; error?: unknown } | null
  const list = (x: unknown) => (Array.isArray(x) ? x.map(String) : typeof x === "string" ? [x] : [])
  return [...list(a?.fix), ...list(a?.problems), ...list(a?.error)].join(" ").replace(/\s+/g, " ").trim().slice(0, 300)
}
const TOLD = /no more tests|do not test again|was the last one/i

/** One turn's verdict. `answers` are the turn's tool answers, `spent` the build's credits so far (null: unknown), `asking` is
 *  true when the turn is already the builder's question (that never counts as carrying on). Updates `c`. */
export function circled(c: Circle, answers: { tool?: string; answer: unknown }[], spent: number | null, asking = false): Circled | null {
  // 2: told to ask last turn, and this turn is not the question
  if (c.told && !asking) return { why: "told", about: c.rounds.at(-1) ?? "" }
  for (const a of answers) {
    if (a.tool !== "write_plan") continue
    const r = a.answer as { ok?: unknown; next?: unknown } | null
    if (r?.ok === true || r?.ok === undefined) continue
    const said = textOf(a.answer)
    if (typeof r?.next === "string" && TOLD.test(r.next)) c.told = true
    if (!said) continue
    c.from ??= spent ?? undefined
    c.rounds = [...c.rounds, said].slice(-10)
    // 1: the same refusal a third time
    if (c.rounds.filter(x => sameBlocker(x, said)).length >= SAME_FAILURES) return { why: "same", about: said }
  }
  // 3: spend since the first refusal with nothing passing
  if (c.from !== undefined && spent !== null && spent - c.from >= CIRCLE_CREDITS) return { why: "spend", about: c.rounds.at(-1) ?? "" }
  return null
}

/** A person's answer (a question tap or the set-up cards) starts a fresh count (small-fixes-1208, 8 Dec): the build had
 *  asked them, so what went round before the answer is not this build going round. build-e22c21023b22 asked at 115 s,
 *  the person tapped "Use a made-up entry", and the next turn failed "circling (spend)" on the old refusal. The build-wide
 *  caps (turns, credits, time) are not touched. */
export function afterAnswer<M extends { circle?: Circle }>(memo: M): M {
  if (!memo) return memo // no kept memo (spread as nothing before this fix); never throw on the resume path
  const { circle: _old, ...rest } = memo
  return rest as M
}

/** Why it stopped, for Captain only (never the card, never quoted): it explains it in its own plain words. */
export function circleWhy(x: Circled): string {
  const what = x.why === "same" ? `the plan check refused the same thing ${SAME_FAILURES} times`
    : x.why === "told" ? "it was told to ask the person and carried on instead"
    : `it spent ${CIRCLE_CREDITS} credits after the first refusal with no plan passing`
  return `${what}${x.about ? `; the last refusal: ${x.about}` : ""}`.slice(0, 400)
}

/** Plain words for the person: no field names, no checks, no credits (P172b: the first words quoted our own check). The reason stays in the trace log. */
export function circleWords(_x?: Circled): string {
  return "I went round in circles on this, so I stopped rather than keep spending. Nothing was built. You can ask again with a little more detail, or ask Care."
}
