// Builder v2 S2 (D397/D398, 8 Dec): the build's safety as one system, behind a per-workspace switch.
// The harness audit found the stops fight each other, mostly right after the person answers (circle, tests, gauge, hunted
// and "told" all survived an answer), and the circle stop killed builds silently (Testing 16, 1 to 8 Dec: 10 of 19 plans
// ended "I went round in circles", 7 before any test). v2: a repeat guard that redirects instead of killing, a fresh round
// after every answer (the budget is not reset), one budget per ask across re-plans. v1 runs unchanged where it is off.
// Pure apart from `v2On`, which reads the environment and the workspace. Tested in v2.test.ts.
import type { Plan } from "./plan"
import { sameBlocker } from "./progress"

/** A per-workspace switch's value: "all" or workspace ids, comma separated; empty or missing is off everywhere. */
const listed = (workspace: string | undefined, env: string | undefined): boolean => {
  const list = String(env ?? "").split(",").map(s => s.trim()).filter(Boolean)
  return list.includes("all") || (!!workspace && list.includes(workspace))
}

/** Builder v2 for this workspace: `AUTOMATIONS_V2` is "all" or workspace ids, comma separated (new space first). */
export function v2On(workspace: string | undefined, env = process.env.AUTOMATIONS_V2): boolean {
  return listed(workspace, env)
}

/** No draft while the set-up cards are up, in this workspace (D410 step 3, 9 Dec): `AUTOMATIONS_DRAFT_SKIP`, read like
 *  `AUTOMATIONS_V2`; off everywhere when unset. On, the builder writes the plan only after the person's choices, so the
 *  bench can show whether the draft's turn pays for itself. Off, today's draft-while-cards runs unchanged. */
export function draftSkipOn(workspace: string | undefined, env = process.env.AUTOMATIONS_DRAFT_SKIP): boolean {
  return listed(workspace, env)
}

/** Every AUTOMATIONS_ switch the code reads. */
export const SWITCHES = ["AUTOMATIONS_V2", "AUTOMATIONS_DRAFT_SKIP", "AUTOMATIONS_SYSTEMS"] as const
/** What each switch is for one workspace, read the way the builder reads it, and the value it was given (P194, 10 Dec:
 *  emptied switches never reached live, and only build records showed it; the operator reads this instead). `systems` is
 *  system.ts's `systemsOn`, passed in so this stays pure. A value of "" is passed on as it is: it never falls back to
 *  process.env, so the answer is about exactly `env`. */
export function switchesFor(workspace: string | undefined, env: Record<string, string | undefined>, systems: (workspace: string | undefined, value: string) => boolean) {
  const value = (k: (typeof SWITCHES)[number]) => env[k] ?? ""
  return {
    workspace: workspace ?? null,
    on: { v2: v2On(workspace, value("AUTOMATIONS_V2")), draftSkip: draftSkipOn(workspace, value("AUTOMATIONS_DRAFT_SKIP")), systems: systems(workspace, value("AUTOMATIONS_SYSTEMS")) },
    set: Object.fromEntries(SWITCHES.map(k => [k, env[k] === undefined ? null : String(env[k]).slice(0, 200)])) as Record<(typeof SWITCHES)[number], string | null>,
  }
}

/** The repeat guard's state, kept in the build's memo: each distinct refusal and how often it came. */
export type Repeat = { seen: { said: string; n: number }[] }
/** The same refusal this many times gets a nudge with what to do instead. */
export const NUDGE_AT = 2
/** ...and this many times ends the build as one question to the person (never a silent failure). */
export const ASK_AT = 4

const textOf = (answer: unknown): string => {
  const a = answer as { fix?: unknown; problems?: unknown; error?: unknown } | null
  const list = (x: unknown) => (Array.isArray(x) ? x.map(String) : typeof x === "string" ? [x] : [])
  return [...list(a?.fix), ...list(a?.problems), ...list(a?.error)].join(" ").replace(/\s+/g, " ").trim().slice(0, 300)
}

/** One turn's verdict: a write_plan refusal seen `NUDGE_AT` times gets `nudge`; `ASK_AT` times, `ask` (the refusal, for the
 *  question). Only write_plan refusals count, the same way v1's circle counted them; updates `r`. */
export function repeated(r: Repeat, answers: { tool?: string; answer: unknown }[]): { nudge?: string; ask?: string } {
  let out: { nudge?: string; ask?: string } = {}
  for (const a of answers) {
    if (a.tool !== "write_plan") continue
    const ans = a.answer as { ok?: unknown } | null
    if (ans?.ok === true || ans?.ok === undefined) continue
    const said = textOf(a.answer)
    if (!said) continue
    const hit = r.seen.find(x => sameBlocker(x.said, said))
    const n = hit ? ++hit.n : (r.seen.push({ said, n: 1 }), 1)
    if (n >= ASK_AT) out = { ask: said }
    else if (n >= NUDGE_AT && !out.ask) out = { nudge: nudgeWords(said) }
  }
  r.seen = r.seen.slice(-10)
  return out
}

/** What the builder is told when write_plan refuses the same thing again (Hermes Agent's "change your approach"). */
export const nudgeWords = (said: string) =>
  `write_plan refused the same thing again: ${said}\nChange your approach instead of trying the same plan: use exactly what the refusal names (the real fields, actions, steps or paths it lists), pick another action, or, when only the person can settle it, call ask_person with one plain question.`

/** A fresh round after the person answers (a question tap, the set-up cards, a typed answer that carries on): the counts that
 *  judge this build's progress start again, and one more test is allowed; the budget, what was made and what was read stay.
 *  Returns a new memo; the stored one is not changed. */
export function freshRound<M extends { circle?: unknown; repeat?: Repeat; gauge?: unknown; hunted?: boolean; limitTurned?: boolean; tests?: number; testCap?: number }>(memo: M): M & { testCap: number } {
  if (!memo) return memo as M & { testCap: number }
  const { circle: _c, repeat: _r, gauge: _g, hunted: _h, limitTurned: _l, ...rest } = memo
  return { ...rest, testCap: Math.max(rest.testCap ?? 3, (rest.tests ?? 0) + 1) } as M & { testCap: number }
}

/** How long write_plan may take in v2: its parts are bounded (reads 20 s, the test 55 s, the judge 60 s with one retry), so
 *  the race never cuts a test off halfway and leaves it running (manager's review, 8 Dec). v1 keeps TOOL_MS (90 s). */
export const WRITE_PLAN_MS = 200_000
/** The judge's limit per call in v2 (v1 90 s): two calls fit in WRITE_PLAN_MS with the reads and the test. */
export const JUDGE_MS = 60_000

/** A write_plan refusal (or a write_plan that threw) in one line, for the build's record: the next bench run counts them,
 *  and the most common get a repair in code (research/builder-v2/harness-2026.md, finding 5: every mechanical refusal our
 *  code fixes itself saves a 20-credit turn). Null when the answer is not a refusal. */
export function refusalLine(answer: unknown): string | null {
  const a = answer as { ok?: unknown; next?: unknown; error?: unknown } | null
  if (!a || typeof a !== "object") return null
  if (a.ok !== false) return typeof a.error === "string" && a.ok === undefined ? `error: ${a.error.replace(/\s+/g, " ").trim().slice(0, 232)}` : null
  const said = textOf(answer) || (typeof a.next === "string" ? a.next.replace(/\s+/g, " ").trim() : "")
  return said ? said.slice(0, 240) : null
}
/** A build's record keeps its first this many refusals (enough to see what it kept getting wrong, small in the memo). */
export const MAX_REFUSALS = 40
/** The record with this answer's refusal added, if it is one and there is room. */
export const withRefusal = (list: string[] | undefined, answer: unknown): string[] | undefined => {
  const line = refusalLine(answer)
  return line && (list?.length ?? 0) < MAX_REFUSALS ? [...(list ?? []), line] : list
}

/** The job's scope (its shape as a job: not an event's data shape, shape.ts), as the builder reads the words in its first turn (S3; harness-2026.md finding 2: Anthropic kept the
 *  planner because "the generator under-scoped without it"; bench C cases with branches and "for each" are where plans
 *  came back short). How many separate starts, the different outcomes, and what it acts on one item at a time. */
export type Scope = { starts: number; branches: string[]; each: string | null }

/** The scope from the builder's turn, made safe (anything unreadable is left out; null when there is no scope). */
export function scopeOf(x: unknown): Scope | null {
  if (!x || typeof x !== "object" || Array.isArray(x)) return null
  const o = x as Record<string, unknown>
  const line = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, 100)
  const n = Number(o.starts)
  const each = typeof o.each === "string" ? line(o.each) : ""
  return {
    starts: Number.isInteger(n) && n >= 1 ? Math.min(n, 4) : 1,
    branches: Array.isArray(o.branches) ? o.branches.map(line).filter(Boolean).slice(0, 6) : [],
    each: each && !/^(null|none|no|n\/a)$/i.test(each) ? each : null,
  }
}

/** The scope in words, for the facts block, the trace and the judge. */
export const scopeWords = (s: Scope) =>
  [`${s.starts} start${s.starts === 1 ? "" : "s"}`, s.branches.length >= 2 ? `outcomes: ${s.branches.join(" | ")}` : "every run does the same", s.each ? `one at a time: ${s.each}` : ""].filter(Boolean).join("; ")

/** What the scope asks for that the plan leaves out, as write_plan fixes (empty when it covers it). Lenient on purpose: it
 *  catches a plan that is plainly short (no condition for two outcomes, no "each" for one send per item, a start missing),
 *  never how the plan does it; the builder may correct the scope when it read the words wrong. */
export function scopeGaps(plan: Plan, scope: Scope): string[] {
  const out: string[] = []
  if (plan.starts.length < scope.starts) out.push(`The job starts ${scope.starts} separate ways and the plan has ${plan.starts.length} start${plan.starts.length === 1 ? "" : "s"}: add a start for each.`)
  const conds = new Set<string>()
  for (const st of plan.steps) {
    if (st.type === "filter") conds.add(JSON.stringify(st.cond))
    else if ("when" in st && st.when) conds.add(JSON.stringify(st.when))
  }
  const n = scope.branches.length
  if (n >= 2 && conds.size < n - 1) out.push(`The job has ${n} different outcomes (${scope.branches.map(b => `"${b}"`).join(", ")}) and the plan has ${conds.size ? `only ${conds.size} condition` : "no condition"}: give each outcome's steps a "when" (or a filter), so each run does only what fits it.`)
  if (scope.each && !plan.steps.some(st => "each" in st && st.each)) out.push(`The job acts on ${scope.each} one at a time, and no step has "each": give the step that sends or writes for each one {"each": {"over": "<the list's path>"}}.`)
  return out.length ? [...out, 'If you read the scope wrong (each run already brings one item, or one send covers them all), send a corrected "scope" with the plan.'] : out
}

/** The judge's checklist (v2, harness-2026.md finding 1: out of the box an evaluator "talked itself into approving" real
 *  faults; what worked was explicit criteria, worked examples and a hard bar: fail when any one criterion fails). The judge
 *  marks each check; our code passes the test only when none is false. Each is a fault the v1 rules already named. */
export const CHECK_KEYS = ["start", "finished", "reaches", "recipient", "content", "covers"] as const
export type CheckKey = (typeof CHECK_KEYS)[number]
/** What a check marked false means, for when the judge names no problem with it. */
export const CHECK_FAULT: Record<CheckKey, string> = {
  start: "it does not start on what the words say",
  finished: "a step failed, or a step's own words say something is still needed, missing or not made",
  reaches: "it never reaches the send, post or change the words ask for, though the data has items for it",
  recipient: "it sends to someone other than the words or the person's set-up choice say",
  content: "what it would send or write is empty, unreadable or misses what was asked",
  covers: "a part of the job has no step",
}
/** The answer the v2 judge gives, in place of v1's {ok, problems}. */
export const CHECKS_ASK = `Answer JSON {"checks": {${CHECK_KEYS.map(k => `"${k}": true or false`).join(", ")}}, "problems": ["<for each check marked false: the fault, plainly, with what to change>"]}. Mark a check false only for a fault you can point to in the test below; the test passes only when every check is true.
- start: it starts on what the words say (the event, schedule or call they name).
- finished: no step failed, and no step's own words say something is still needed, missing, not made or not available.
- reaches: it reaches the send, post or change the words ask for, whenever the data has items for it.
- recipient: it sends to whom the words say (the person, or the set-up choice they made). Sends to others being held back is how the test works.
- content: what it would send or write is readable and holds what was asked: never empty, never "[object Object]", "undefined", "NaN" or raw JSON for a person, never a line ending in ":" with nothing after it; when nothing was found it says so plainly ("No meetings today").
- covers: every part of the job has a step (each outcome, each item one at a time when the words ask for that). An outcome the tested item did not reach still counts when its step is there.`
/** Worked examples for the checklist, the way H1 calibrated its evaluator. Short, and covering both ways it went wrong
 *  here: blocking over wording (22 Nov) and passing a send with nothing in it. */
export const CHECKS_EXAMPLES = `
Examples of marking:
1. Asked "email me today's meetings". The read found none; the held email to the person says "No meetings today". All true.
2. Asked "email me today's meetings". The read found 3; the held email says "Today's meetings:" and nothing after it. content false: "The email lists nothing after 'Today's meetings:'; put each meeting's title and time in it."
3. Asked "post new leads in #sales". The test held a Slack DM to the person. recipient false: "It DMs you; the words say post in #sales."
4. Asked "over 10,000 ask the manager, else approve it". The test item was 2,000: the approve step ran and the manager step was skipped by its condition. All true.
5. Asked "email me a summary of my unread emails". The held email starts "Hi! Here is your summary" and has five summaries, worded more plainly than you would. All true: wording is never a fault.
6. Asked "every monday email me how many emails I got from github last week". The window is the 168 hours before the run (Dec 3 09:00 to Dec 10 09:00) and the held email gives the count and that week. All true: that is how "last week" is read, never Monday 00:00 to Monday 00:00. A window of today only would be content false.`

/** The time windows the builder is told to use (its rules: "Last week" on a Monday run is a window of 168 hours, and the
 *  window kinds), given to the judge as settled (P196, D410, 10 Dec: v2's checklist failed bench A09 three times for not
 *  being Monday 00:00 to Monday 00:00, then the build asked; v1's judge passed the same plan). Both versions read it. */
export const SETTLED_WINDOWS = `Time windows are settled, never a fault: "last week" on a Monday run is the 168 hours before the run (a rolling week that ends at the run, not Monday 00:00 to Monday 00:00), and "this week", "this month" or "the last 30 days" are hours back from the run in the same way; every N hours reads the last N hours; "since the last run" runs from the schedule's run before this one to this one; "today", "yesterday" and "tomorrow" are whole days in the workspace's time. A send that names its window in other words than you would is right. A window is a fault only when it plainly does not cover what the words ask (today only for "last week", a window in the future for something that already happened).`

/** The verdict from a checklist answer: not ok when any check is false (or the judge says ok false), with the judge's
 *  problems or, failing those, what the false checks mean. Null when the answer has no checklist (v1's answer is read as
 *  before). A check left out is not counted, so an answer that skips one never stalls every build; a false one always fails. */
export function checksVerdict(v: { checks?: unknown; problems?: unknown; ok?: unknown }): { ok: boolean; problems: string[]; failed: CheckKey[] } | null {
  const c = v.checks
  if (!c || typeof c !== "object" || Array.isArray(c)) return null
  const marks = c as Record<string, unknown>
  if (!CHECK_KEYS.some(k => typeof marks[k] === "boolean")) return null
  const failed = CHECK_KEYS.filter(k => marks[k] === false)
  const problems = (Array.isArray(v.problems) ? v.problems : []).map(String).map(p => p.trim()).filter(Boolean).slice(0, 6)
  if (!failed.length && v.ok !== false) return { ok: true, problems: [], failed }
  return { ok: false, problems: problems.length ? problems : failed.map(k => CHECK_FAULT[k]), failed }
}
