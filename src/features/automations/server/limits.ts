// The build's own limits are never the person's to settle (P164, 1 Dec: after three tests the builder asked a person "Could you ask
// Captain to reset the test limit so I can verify the automation?"). A question about them is turned back once, then replaced by one
// plain question about the job. Pure, tested in limits.test.ts.
const OURS = /\b(test|tests|testing|retest|try|tries|turn|turns|credit|credits|budget|cap)\b.{0,40}\b(limit|limits|cap|capped|reset|quota|left|remaining|blocking|exhausted|used up)\b|\b(limit|reset|raise|lift|increase)\b.{0,40}\b(test|tests|testing|credit|credits|cap)\b/i
// asking the person to get one of our own checks fixed (P170, rerun 6: "Could you ask Captain to fix the row-number validation, then tell
// me when it's fixed?"): a check is ours, never theirs to mend
const FIXES = /\b(?:ask|tell|have)\s+captain\s+to\s+(?:fix|change|reset|update|repair)\b|\b(?:fix|repair|reset)\b[^.?]{0,40}\b(?:validation|check|checks|test|bug|error|limit)\b|\btell me when (?:it|that|this)(?:\'?s| is| has been)? (?:fixed|done|reset|ready)\b|\bwhen (?:it|that)(?:\'?s| is) fixed\b/i
export const asksAboutOurLimits = (question: unknown): boolean => typeof question === "string" && (OURS.test(question) || FIXES.test(question))
/** What the builder is told when it asks about them. */
export const NOT_YOURS = "That is one of our own checks or limits, never the person's to fix or settle: do not mention tests, checks, validation, limits or credits to them. If a check fails only on a made-up or sample entry, write the plan again with a value that passes, or finish and say plainly in the step's words what could not be tested. Ask only the one thing in the problems that only they can settle, in the job's words (a missing column, a value they have not said)."
/** The one question that goes to the person when it asks about the limits a second time. */
export const STUCK = { question: "I could not get a test of this to pass. What should be different about it?" }
