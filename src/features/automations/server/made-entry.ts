// A test on viaSocket's own sample of an event proves nothing when the plan reads the entry's answers (P164, rerun 4, 1 Dec): a
// Typeform form with no submissions gave "This is the sample response of original data." with an empty `Answers`, the details step
// answered "not set" for every value, the sheet row and the Slack DM were skipped, and the verdict failed 185 credits in. The
// guard against a hollow sample did not see it (the sample holds the form's own words). So before the test, an event that is not
// real gets made-up answers for what the plan's AI steps read out of it, put where the entry's fields live (`withNamed`).
// They are plainly test values ("Test Employee"), and the test still says it ran on a made-up entry. Pure, tested.
import type { Plan } from "./plan"
import { withNamed } from "./progress"

/** What a made-up answer looks like for a value called `key`. */
export function fakeValue(key: string): string {
  const k = key.toLowerCase().replace(/[_\-]+/g, " ")
  if (/e ?mail/.test(k)) return "test.employee@example.com"
  if (/phone|mobile|whatsapp/.test(k)) return "+91 90000 00000"
  if (/(end|to|until|return)\b.*date|date.*\b(end|to|until)\b|\bend\b/.test(k)) return "2026-12-16"
  if (/date|day|when|start|from|begin/.test(k)) return "2026-12-15"
  if (/name/.test(k)) return "Test Employee"
  if (/amount|total|price|cost|sum|quantity|qty/.test(k)) return "100"
  if (/reason|message|note|request|comment|description|detail|body|text/.test(k)) return "Test request, made up for the test"
  return `Test ${k.trim()}`
}

/** The values the plan's AI steps read out of the event: their output keys, minus the ones that mean "everything". */
export function wantedKeys(plan: Pick<Plan, "steps">): string[] {
  const keys: string[] = []
  for (const s of plan.steps) {
    if (s.type !== "ai" || !s.from.some(p => /^event\b/i.test(String(p)))) continue
    for (const o of s.out) if (o?.key && !/^(all|every|whole|raw|summary|details?)([_\s-]|$)|_(all|raw)$/i.test(o.key) && !keys.includes(o.key)) keys.push(o.key)
  }
  return keys.slice(0, 20)
}

/** The event to test on, with made-up answers for what the plan reads from it. Unchanged when nothing is read (no AI step reads
 *  it) or when it is not an object. Keys the event already has stay as they are (`withNamed`). */
export function withAnswers(plan: Pick<Plan, "steps">, event: unknown): unknown {
  if (!event || typeof event !== "object" || Array.isArray(event)) return event
  const keys = wantedKeys(plan)
  if (!keys.length) return event
  return withNamed(event as Record<string, unknown>, keys, Object.fromEntries(keys.map(k => [k, fakeValue(k)])))
}
