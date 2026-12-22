// The working line's steps (P169 e, 1 Dec: "Working on it" showed twice in a row). Pure and client-safe, tested in work-steps.test.ts.
// Between two tools the line says NEXT; when the next real step arrives NEXT leaves. If that step has the same words as the one
// before NEXT (two use_tool calls in a row), it is the same line: the person sees it once.
export const NEXT = "Working out the next step"

/** The steps after a new tool starts: NEXT dropped, and the same words as the last step not added again. */
export function addStep(steps: string[], n: string): string[] {
  const base = steps.at(-1) === NEXT ? steps.slice(0, -1) : steps
  return base.at(-1) === n ? base : [...base, n]
}

/** The steps to show: saved history from before the fix, or any other repeat, collapses to one line per run of the same words. */
export function shownSteps(steps: string[]): string[] {
  return steps.filter((x, i) => x !== steps[i - 1])
}
