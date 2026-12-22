// A failed run as a structured failure (Care's harness, batch 3a, audit proposal 3, section 10 of care-harness.md): which
// step failed, which app and action, the app's status code and its own words. Care sorts on that first and on the run's
// prose only when no step says more. Before, a regex on the run's reason and recap decided everything, so the agent's
// own summary could hide what the app said. Sources, most exact first:
// 1. the run's app calls (Tasks' `toolCallsOf`, AI agents and browser agents): the first call that failed;
// 2. an automation's step record (`output`, P43): the first step that "got failed: ...";
// 3. the run's reason and recap.
import { causeOf, failText, type Cause } from "./classify"
import type { Deps, Run } from "./deps"

export type Failure = {
  cause: Cause
  /** where the words come from: an app call, an automation step, or only the run's own words */
  from: "call" | "step" | "run"
  app?: string
  action?: string
  /** the app's HTTP status, when its words carry one */
  code?: number
  /** the app's own words for the failing step, else the run's */
  words: string
}

// a status code said as one ("403 Forbidden", "status 404", "HTTP 429", "code 529", "(401)"), never any 3-digit number
const CODE = /(?:^|\b(?:status|code|http|error)\s*:?\s*|\(\s*|said:?\s*)([1-5]\d\d)\b/i
export const codeOf = (text: string): number | undefined => { const m = CODE.exec(text); return m ? Number(m[1]) : undefined }

/** What a status code says by itself, where it is unambiguous; anything else is read from the words. */
function causeOfCode(code: number | undefined): Cause | null {
  if (code === 401) return "signin"
  if (code === 403) return "refused"
  if (code === 429 || (code !== undefined && code >= 500)) return "passing"
  return null
}

/** The failing step of an automation's record: "- <step> (<say>, <app> <action>): asked ... got failed: <words>". */
function failedStep(output: string | undefined) {
  for (const line of (output ?? "").split("\n")) {
    const m = /^- [^(]*\(([^)]*)\):.*?\bgot failed: (.*)$/.exec(line)
    if (!m) continue
    const parts = m[1].split(",").map(s => s.trim()), last = parts.at(-1) ?? ""
    const [app, action] = /^\S+ \S+$/.test(last) && parts.length > 1 ? last.split(" ") : [undefined, undefined]
    return { app, action, words: m[2].trim() }
  }
  return null
}

/** The structured failure of one failed run. Pure apart from reading its app calls through Tasks. */
export function failureOf(d: Deps, r: Run | undefined): Failure {
  const run = failText(r)
  if (!r) return { cause: causeOf(run), from: "run", words: run }
  const calls = d.tasks?.toolCallsOf?.(r.agent, r.startedAt, r.endedAt ?? undefined, 20) ?? []
  const call = calls.find(c => c.status === "failed")
  const step = call ? null : failedStep(r.output)
  const app = call ? call.app ?? undefined : step?.app, action = call ? call.action ?? undefined : step?.action
  const words = (call ? call.result : step?.words ?? "").trim()
  if (!words) return { cause: causeOf(run), from: "run", words: run }
  const code = codeOf(words)
  // the step's own words decide; the run's words only when the step's say nothing Care can sort ("own")
  const fromStep = causeOfCode(code) ?? causeOf(words)
  const cause = fromStep !== "own" ? fromStep : causeOf(run)
  return { cause, from: call ? "call" : "step", app, action, code, words: words.slice(0, 400) }
}

/** One line for an AI or a person: where it failed and what the app said. */
export const sayFailure = (f: Failure) => f.from === "run" ? f.words.slice(0, 400)
  : `${f.app ?? "A step"}${f.action ? ` ${f.action}` : ""} failed${f.code ? ` (${f.code})` : ""}: ${f.words}`
