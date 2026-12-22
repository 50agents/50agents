// A11 (D419, 10 Dec): an AI agent's run limits, said once for the server and the screens (no imports, so a screen may read it).
/** Steps (tool calls) a run may take; the step proxy refuses past it (`STEP_CAP` in harness/core.ts is this). */
export const RUN_STEPS = 24
/** The longest a run waits for its AI in all: its model, and the next model once when the first fails. Before A11 a run
 *  could wait about 4 times 8 minutes (8 per call, a retry, a fallback and the fallback's retry). */
export const RUN_MINUTES = 10
/** The plan card's line: what a run can take at most, with the credits its trial cost when there was one. */
export const limitsLine = (credits?: number | null) =>
  `At most ${RUN_STEPS} steps and ${RUN_MINUTES} minutes a run${typeof credits === "number" ? `, about ${credits} credits` : ""}.`
