// A cheaper builder turn (job 2, 27 Nov): the builder's rules go out whole on every turn, and viaSocket's AI charges for
// every token in (a plain ask's first turn: 19,412 characters of rules, 6,916 tokens in, 123 out). Two cuts that change
// no rule: the history notes written for people come out, and the first turn of a new build gets only what choosing the
// apps and the cards needs (`prompt(words, false, ctx)`).

/** A note in brackets that tells people where a rule came from ("(round 2, 18 Nov: an approval question …)", "(live bench
 *  A10: …)"), never one that says what to do: only a bracket with a date, a decision number or the
 *  name of a test round, and no braces (JSON) inside. */
const NOTE = /\s*\((?=[^()]*(?:\b\d{1,2} (?:Oct|Nov|Dec)\b|\bD\d{3}\b|\bround\b|\bbench\b|\brerun\b|\bstandup\b))[^(){}]*\)/g

/** The rules without their history notes. Everything else is kept as it is. */
export function withoutNotes(text: string): string {
  return text.replace(NOTE, "")
}
