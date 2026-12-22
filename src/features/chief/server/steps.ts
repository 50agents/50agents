// Captain's own step loop (plan step 5): a whole solution (an app, an automation, an AI agent) or a long build goes on
// without the person typing "next". A step is a quiet "[carry on] …" message through the same path as the person's
// (/send: the prompt, the toolbox, Stop, billing, the ledger), sent when a plan's build finishes (the screen) or when
// viaSocket cut an answer off (the server). Our server lets a step through only when the chat's ledger still has work
// that does not wait on the person, and at most MAX_STEPS times after each message of the person's.
import type { Ledger } from "./ledger"

export const CARRY_ON = "[carry on]"
/** Steps allowed after each message the person sends (a tap or a typed message resets it). */
export const MAX_STEPS = 6

export const isStep = (message: string) => message.trimStart().startsWith(CARRY_ON)

/** Why a step runs: a plan's build finished (the screen), or viaSocket cut an answer off (the server). */
export type StepCause = "built" | "cut"

/**
 * Whether the ledger leaves Captain something to do on its own. After a cut-off: an ask open, in progress or parked, and
 * none waiting on the person. After a build: any ask not done or dropped, waiting ones too, since the build is what they
 * waited on (eval B3, 24 Nov: the app piece waited on its card answers, and the build that ended the wait never went on).
 */
export function stepWanted(l: Ledger, cause: StepCause = "cut"): { go: true; next: string } | { go: false; why: string } {
  if (cause === "built") {
    const left = l.asks.filter(a => a.status !== "done" && a.status !== "dropped")
    const next = left.find(a => a.status !== "waiting") ?? left[0]
    return next ? { go: true, next: next.title } : { go: false, why: "nothing left" }
  }
  if (l.asks.some(a => a.status === "waiting")) return { go: false, why: "waits on the person" }
  const next = l.asks.find(a => a.id === l.focus && (a.status === "open" || a.status === "working"))
    ?? l.asks.find(a => a.status === "working") ?? l.asks.find(a => a.status === "open") ?? l.asks.find(a => a.status === "parked")
  return next ? { go: true, next: next.title } : { go: false, why: "nothing left" }
}

/** A chain of steps ends this long after the person's last message (security review, 24 Nov). */
export const STEPS_FOR = 10 * 60_000
const count = new Map<string, { n: number; since: number }>()
/** A message from the person: the chat may take MAX_STEPS steps again, for STEPS_FOR. */
export const personSpoke = (threadId: string, now = Date.now()) => void count.set(threadId, { n: 0, since: now })
/** Stop on a step: no more steps until the person speaks again. */
export const endSteps = (threadId: string) => void count.set(threadId, { n: MAX_STEPS, since: 0 })
/** Whether a step may go now; counts it when it may. A chat with no message from the person since this server started takes none. */
export function takeStep(threadId: string, l: Ledger, cause: StepCause = "cut", now = Date.now()): { go: true; next: string } | { go: false; why: string } {
  const c = count.get(threadId)
  if (!c || now - c.since > STEPS_FOR) return { go: false, why: "too long since the person's last message" }
  if (c.n >= MAX_STEPS) return { go: false, why: `${MAX_STEPS} steps since the person's last message` }
  if (running.has(threadId)) return { go: false, why: "a step is already running" }
  const w = stepWanted(l, cause)
  if (w.go) count.set(threadId, { ...c, n: c.n + 1 })
  return w
}
export const stepsTaken = (threadId: string) => count.get(threadId)?.n ?? 0

/** The step running on each chat (its run id), one at a time: Stop and the person's next message end it. */
const running = new Map<string, string>()
export const stepStarted = (threadId: string, runId: string) => void running.set(threadId, runId)
export const stepEnded = (threadId: string, runId?: string) => { if (!runId || running.get(threadId) === runId) running.delete(threadId) }
export const runningStep = (threadId: string) => running.get(threadId) ?? null

/** Whether a plan in this chat turned built since the last look: then a step is "built", else "cut" (the stricter rule).
 *  The server decides from its own records, never from what the screen says (security review, 24 Nov). */
const builtSeen = new Map<string, number>()
export function causeOf(threadId: string, builtNow: number): StepCause {
  const before = builtSeen.get(threadId)
  builtSeen.set(threadId, builtNow)
  return before !== undefined && builtNow > before ? "built" : "cut"
}
/** The person's message sets the baseline: only builds after it count. */
export const noteBuilt = (threadId: string, builtNow: number) => void builtSeen.set(threadId, builtNow)

/** A plan or app of this chat that is built: its name, whether its own check failed (or its crew was not made),
 *  whether it is a draft (off until Make it live), its check in its own record's words, and its screen. */
export type BuiltPiece = { key: string; name: string; failed: boolean; draft: boolean; words?: string; held?: string; screen?: string }

/**
 * D348 (27 Nov: yes to cost step B): after a build, our server says it is built itself, with no Captain turn (about 17
 * credits), when Captain has nothing else to do: something new was built, no check failed, and the ledger holds no more
 * unfinished asks than the pieces just built (no next piece of a whole solution, nothing else waiting). A failed check
 * (fix_it) or anything left still goes to Captain as a step.
 */
export function quietBuilt(l: Ledger, fresh: BuiltPiece[]): { quiet: true } | { quiet: false; why: string } {
  if (!fresh.length) return { quiet: false, why: "no new build seen" }
  if (fresh.some(p => p.failed)) return { quiet: false, why: "a check failed" }
  const left = l.asks.filter(a => a.status !== "done" && a.status !== "dropped")
  if (left.length > fresh.length) return { quiet: false, why: "more left to do" }
  return { quiet: true }
}

/** Whether a built plan's agent is still a draft (off until Make it live). P175 (2 Dec): read from its own `state`; the check
 *  is only a fallback, since a system's later part can have no check and then said "is built" with no "as a draft". */
export const draftPlan = (p: { state?: string; check?: { state?: string } }) => (p.state ?? p.check?.state) === "draft"

/** The line our server writes for a quiet build: from records only, one line, at most 300 characters. */
export function builtLine(p: BuiltPiece): string {
  const name = p.name.replace(/[\s"`[\]{}<>]+/g, " ").trim().slice(0, 60) || "It"
  const line = `${name} is built${p.draft ? " as a draft: it stays off until you tap Make it live on its screen" : ""}.${p.words ? ` Its check: ${p.words.replace(/\.$/, "")}.` : ""}${p.held ? ` Would have sent: ${p.held.replace(/\.$/, "")}.` : ""}`
  return line.slice(0, 300)
}

/** The words of a step: our own fixed words only, never an ask's title or a plan's name (they can quote an email; the
 *  ledger and "This chat so far" carry them, fenced). */
export const STEP_WORDS = {
  built: `${CARRY_ON} A plan was built. First, in one line, say what was built and, only when its line in This chat so far has a check, how it went (a draft is not live; a failed check goes to fix_it); never mention a check its line does not have. Then carry on with the focus ask in the ledger: draft the next piece. If everything left waits on the person, say so in one line and stop.`,
  cut: `${CARRY_ON} Your last answer was cut off before it finished. Carry on with the focus ask in the ledger. If everything left waits on the person, say so in one line and stop.`,
} as const
