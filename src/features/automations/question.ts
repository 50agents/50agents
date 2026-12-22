// The plan card's question in words (screens only, pure, so it can be tested without a browser).
/** Whether the builder's question in words shows: it asks, the plan is open, no cards are coming, and no cards wait
 *  unanswered (live test, 29 Nov: after the cards were answered, a later question never showed). */
export const questionShows = (o: { asking: boolean; open: boolean; cardsComing: boolean; setup: { answers: unknown } | null }) =>
  o.asking && o.open && !o.cardsComing && (!o.setup || !!o.setup.answers)

type Fresh = { state?: string; question?: string | null; setup?: { answers?: unknown } | null } | null | undefined
/** The plan card's reading of a build (P139 again, live 29 Nov): its own fresh state wins over Agents' copy. Cards answered
 *  while the build still reads "asking" count as working only while no new question came: the server clears the question as
 *  it takes the answers (store's `answerSetup`), so "asking" with answers and a question is a real question after the cards.
 *  Before, any "asking" with answers read as working, so that question never showed and the last progress line stayed. */
export function cardState(fresh: Fresh, agents?: string) {
  const state = fresh?.state ?? agents
  const answered = !!fresh?.setup?.answers && state === "asking" && !fresh?.question
  return { state, working: state === "working" || answered, asking: state === "asking" && !answered }
}
/** The question's words: the build's own, fresh, before Agents' copy (which may still hold the set-up line or nothing). */
export const questionText = (fresh: Fresh, agents?: string | null) => fresh?.question ?? agents ?? ""
