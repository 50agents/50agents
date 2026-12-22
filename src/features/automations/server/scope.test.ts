// Builder v2 S3 (9 Dec, research/builder-v2/harness-2026.md): the job's scope, set by the builder in its first turn, that a
// plan must cover before any test is spent; and the record of every write_plan refusal, so the bench shows what to repair.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { it } from "node:test"
import assert from "node:assert/strict"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "scope-"))
process.env.WORKSPACE_ID ??= "ws-test-scope"
const { migrate } = await import("@/server/db")
const S = await import("./store")
migrate("automations", S.MIGRATIONS)
const { prompt, factsOf, verdictOf, NO_FAULT_NAMED, CHECK_DID_NOT_RUN, countsOf, keepEnd } = await import("./builder")
const { withoutNotes } = await import("./turncost")
const { CHECK_FAULT, CHECK_KEYS, CHECKS_ASK, CHECKS_EXAMPLES, checksVerdict, MAX_REFUSALS, refusalLine, scopeGaps, scopeOf, scopeWords, withRefusal } = await import("./v2")
const { mergeOperator } = await import("../bench")
type Plan = import("./plan").Plan

const step = (o: object) => ({ name: "s", type: "action", say: "x", app: "gmail", action: "Send_Email", fields: {}, ...o })
const plan = (steps: object[], starts = 1) => ({ starts: Array.from({ length: starts }, () => ({ type: "schedule", say: "Every day" })), title: { fixed: "t" }, steps } as unknown as Plan)
const over = { path: "event.amount", op: "greater_than", values: ["10000"] }

it("the scope from a turn is made safe: numbers, lists and a null each", () => {
  assert.deepEqual(scopeOf({ starts: 2, branches: ["over 10,000: ask the manager", " otherwise:  approve "], each: null }), { starts: 2, branches: ["over 10,000: ask the manager", "otherwise: approve"], each: null })
  assert.deepEqual(scopeOf({ starts: "x", branches: "a", each: "none" }), { starts: 1, branches: [], each: null })
  assert.equal(scopeOf({ starts: 9 })?.starts, 4)
  assert.equal(scopeOf({ each: "each overdue invoice" })?.each, "each overdue invoice")
  for (const bad of [null, "scope", [1], 3]) assert.equal(scopeOf(bad), null)
  assert.equal(scopeWords(scopeOf({ starts: 1, branches: ["a", "b"], each: "each row" })!), "1 start; outcomes: a | b; one at a time: each row")
})

it("a plan that covers the scope passes; one plainly short of it is told what is missing", () => {
  const scope = scopeOf({ starts: 1, branches: ["over 10,000: ask the manager", "otherwise: approve it"], each: null })!
  assert.deepEqual(scopeGaps(plan([step({ when: over }), step({ when: { ...over, not: true } })]), scope), [])
  // one condition is enough for two outcomes ("log every request; over 10,000 also ask")
  assert.deepEqual(scopeGaps(plan([step({}), step({ when: over })]), scope), [])
  const gaps = scopeGaps(plan([step({}), step({})]), scope)
  assert.match(gaps[0], /2 different outcomes .* no condition/)
  assert.match(gaps.at(-1)!, /send a corrected "scope"/)
  // a filter counts as a condition
  assert.deepEqual(scopeGaps(plan([{ name: "f", type: "filter", say: "only big", cond: over }, step({})]), scope), [])
})

it("one send per item needs a step with each; a missing start is named", () => {
  const each = scopeOf({ starts: 2, branches: [], each: "each overdue invoice" })!
  const gaps = scopeGaps(plan([step({})], 1), each)
  assert.ok(gaps.some(g => /2 separate ways and the plan has 1 start:/.test(g)), gaps.join("\n"))
  assert.ok(gaps.some(g => /each overdue invoice one at a time, and no step has "each"/.test(g)), gaps.join("\n"))
  assert.deepEqual(scopeGaps(plan([step({ each: { over: "invoices.rows" } })], 2), each), [])
  // a scope with nothing special never refuses
  assert.deepEqual(scopeGaps(plan([step({})]), scopeOf({})!), [])
})

it("the first turn asks for the scope only in v2, and the ask survives the notes filter", () => {
  const words = { name: "Test scope", job: "When an expense comes in, over 10,000 ask the manager, else approve", steps: ["x"], instructions: "x", apps: ["gmail"] }
  const ctx = { owners: ["me@example.com"], tz: "UTC", apps: ["Gmail (gmail)"], facts: [], examples: [], automations: [] }
  const was = process.env.AUTOMATIONS_V2
  try {
    process.env.AUTOMATIONS_V2 = ""
    assert.ok(!prompt(words as never, false, ctx).includes('add "scope"'))
    process.env.AUTOMATIONS_V2 = "all"
    const first = withoutNotes(prompt(words as never, false, ctx))
    assert.match(first, /add "scope" to your JSON answer: \{"starts"/)
    assert.match(first, /each run already brings one item/)
  } finally { if (was === undefined) delete process.env.AUTOMATIONS_V2; else process.env.AUTOMATIONS_V2 = was }
})

it("the full rules send a blank form question to a read of the form, never to the person, and survive the notes filter (D403, 9 Dec)", () => {
  const words = { name: "Test blank", job: "When an expense form entry comes in without a receipt, email the employee", steps: ["x"], instructions: "x", apps: ["google-forms"] }
  const ctx = { owners: ["me@example.com"], tz: "UTC", apps: ["Google Forms (google-forms)"], facts: [], examples: [], automations: [] }
  const full = withoutNotes(prompt(words as never, true, ctx))
  assert.match(full, /A blank form question: a form leaves a question the person did not answer out of its entry/)
  assert.match(full, /Use try_read only to understand an answer write_plan reported as wrong, or to read a form's questions when its entry lacks one the job needs \(the blank form question rule below\)\./, "rule 3 names the exception, so the two rules agree")
  assert.match(full, /never ask the person whether the form has it or what it is called: read the form's questions with try_read/)
  assert.match(full, /call real_event again with the questions the job needs in "fields", named exactly as the form shows them\. The ones the entry lacks are kept as empty/)
  assert.ok(!full.includes("B01 retest"), "the note for people is taken out")
  const lean = withoutNotes(prompt(words as never, false, ctx))
  assert.ok(!lean.includes("A blank form question") && !lean.includes("rule below"), "the first turn's lean rules stay lean and point at no rule they lack")
  assert.match(lean, /Use try_read only to understand an answer write_plan reported as wrong\./)
})

it("in a change, the old job, steps and apps are labelled as before the change, and the change wins (D406, P189)", () => {
  const words = { name: "Test change", job: "Log leads and post to Slack", steps: ["log", "post to Slack"], instructions: "Log leads only, no Slack", apps: ["google-sheets", "slack"],
    from: { plan: { starts: [], title: { fixed: "t" }, steps: [] }, samples: {}, picked: [], change: "Its words were: post to Slack\nNow they are: no Slack" } }
  const ctx = { owners: ["me@example.com"], tz: "UTC", apps: [], facts: [], examples: [], automations: [] }
  const changed = withoutNotes(prompt(words as never, true, ctx))
  assert.match(changed, /In a change, its name, job, steps and apps below are from before the change: where they differ from the change, the change wins/)
  assert.match(changed, /Job \(before the change\): Log leads and post to Slack/)
  assert.match(changed, /Instructions \(now, with the change\): Log leads only, no Slack/)
  assert.match(changed, /Apps named \(before the change\): google-sheets, slack/)
  const fresh = withoutNotes(prompt({ ...words, from: undefined } as never, true, ctx))
  assert.ok(!fresh.includes("before the change"), "a new automation reads as before")
  assert.match(fresh, /\nJob: Log leads and post to Slack\n/)
})

it("the facts block carries the scope every turn", () => {
  const facts = factsOf({ events: {}, fields: {}, scope: scopeOf({ starts: 1, branches: ["a", "b"] })! } as never)
  assert.match(facts, /The job's scope you set .*: 1 start; outcomes: a \| b/)
  assert.ok(!factsOf({ events: {}, fields: {} } as never).includes("scope"))
})

it("every refusal is recorded in a line, up to the cap; passes and other answers are not", () => {
  assert.equal(refusalLine({ ok: false, fix: ["event.Name is not in a real event:  use event.__Name__"] }), "event.Name is not in a real event: use event.__Name__")
  assert.equal(refusalLine({ ok: false, tried: [], problems: ["the send has no recipient"] }), "the send has no recipient")
  assert.match(refusalLine({ ok: false, next: "No more tests." })!, /^No more tests/)
  assert.match(refusalLine({ error: "write_plan took more than 200 s; go on without it" })!, /^error: write_plan took/)
  for (const no of [{ ok: true }, { ok: false }, null, "x", { ok: true, error: "x" }]) assert.equal(refusalLine(no), null)
  assert.equal(refusalLine({ ok: false, fix: ["x".repeat(500)] })!.length, 240)
  let list: string[] | undefined
  for (let i = 0; i < MAX_REFUSALS + 5; i++) list = withRefusal(list, { ok: false, fix: [`refusal ${i}`] })
  assert.equal(list!.length, MAX_REFUSALS)
  assert.equal(list![0], "refusal 0")
  assert.equal(withRefusal(undefined, { ok: true }), undefined)
})

it("the bench puts each case's refusals in its line, in order over its drafts", () => {
  const line = (id: string, draftIds: string[]) => JSON.stringify({ id, group: "C", ask: "x", grade: "wrong", state: "ready", drafts: draftIds.length, draftIds, buildId: null, credits: 40, turns: null, tests: null, seconds: 60, why: null, apps: [] })
  const jsonl = [line("C02", ["draft-a", "draft-b"]), line("C03", ["draft-c"])].join("\n")
  const dump = [
    { draft: "draft-a", builds: [{ draft: "draft-a", turns: 3, tests: 1, refusals: ["no condition"] }] },
    { draft: "draft-b", turns: 2, tests: 0, refusals: ["no each", "no each"] },
    { draft: "draft-c", turns: 1, tests: 1, refusals: null },
  ]
  const out = mergeOperator(jsonl, dump).split("\n").map(l => JSON.parse(l))
  assert.deepEqual(out[0].refusals, ["no condition", "no each", "no each"])
  assert.equal(out[1].refusals, undefined)
  assert.equal(out[0].turns, 5)
})

// The judge's checklist (v2): named checks, a hard bar, worked examples (harness-2026.md finding 1)
const all = (o: Record<string, boolean> = {}) => ({ checks: { ...Object.fromEntries(CHECK_KEYS.map(k => [k, true])), ...o } })
const said = (x: unknown) => async () => JSON.stringify(x)

it("the checklist passes only when no check is false", () => {
  assert.deepEqual(checksVerdict({ ...all(), problems: [] }), { ok: true, problems: [], failed: [] })
  assert.deepEqual(checksVerdict({ ...all({ content: false }), problems: ["The email lists nothing after 'Meetings:'"] }), { ok: false, problems: ["The email lists nothing after 'Meetings:'"], failed: ["content"] })
  // a false check with no problem named says what the check means
  assert.deepEqual(checksVerdict(all({ recipient: false, covers: false })), { ok: false, problems: [CHECK_FAULT.recipient, CHECK_FAULT.covers], failed: ["recipient", "covers"] })
  // a judge that marks every check true but says ok false is not a pass
  assert.equal(checksVerdict({ ...all(), ok: false, problems: ["x"] })?.ok, false)
  // a check left out is not counted (an answer skipping one never stalls every build); no checks at all is not a checklist
  assert.equal(checksVerdict({ checks: { start: true } })?.ok, true)
  for (const no of [{}, { checks: [] }, { checks: "yes" }, { checks: { start: "true" } }]) assert.equal(checksVerdict(no), null)
})

it("verdictOf reads the checklist, and v1's answer exactly as before", async () => {
  assert.deepEqual(await verdictOf(said({ ...all({ reaches: false }), problems: ["It never sends the email."] })), { ok: false, problems: ["It never sends the email."], failed: ["reaches"] })
  assert.deepEqual(await verdictOf(said({ ...all(), problems: [] })), { ok: true, problems: [], failed: [] })
  assert.deepEqual(await verdictOf(said({ ...all(), ok: false })), { ok: false, problems: [NO_FAULT_NAMED], failed: [] })
  assert.deepEqual(await verdictOf(said({ ok: true, problems: [] })), { ok: true, problems: [] })
  assert.deepEqual(await verdictOf(said({ checks: {}, nothing: 1 })), { ok: false, problems: [CHECK_DID_NOT_RUN] })
})

it("the checklist's ask names every check, and its examples show both ways it went wrong", () => {
  for (const k of CHECK_KEYS) assert.ok(CHECKS_ASK.includes(`"${k}": true or false`) && CHECKS_ASK.includes(`- ${k}:`), k)
  assert.match(CHECKS_EXAMPLES, /wording is never a fault/)
  assert.match(CHECKS_EXAMPLES, /content false/)
  assert.ok(withoutNotes(CHECKS_ASK + CHECKS_EXAMPLES) === CHECKS_ASK + CHECKS_EXAMPLES, "nothing in it reads as a note for people")
})

it("a build's counts are kept in its record when it ends; the question and who asked stay, the times do not move", () => {
  // asked a question: askPerson kept the whole memo with the question
  S.newBuild("build-k1", { name: "x" })
  S.setMemo("build-k1", { apps: { gmail: {} }, turnsAll: 2, question: "Which sheet?", by: { id: "draft-1" } })
  const at = S.buildTimes("build-k1")?.updatedAt
  keepEnd("build-k1", { turnsAll: 6, tests: 2, refusals: ["fix: a step reads a path no start has"], testLog: [{ n: 1, ok: false, failed: ["reaches"] }], scope: { starts: 1, branches: [], each: null }, paused: false, apps: { slack: {} } } as never)
  const m = S.memoOf("build-k1") as Record<string, unknown>
  assert.equal(m.question, "Which sheet?")
  assert.deepEqual(m.by, { id: "draft-1" })
  assert.deepEqual(m.apps, { gmail: {} }, "only the counts are written, nothing else of the memo")
  assert.equal(m.turnsAll, 6)
  assert.equal(m.tests, 2)
  assert.deepEqual(m.refusals, ["fix: a step reads a path no start has"])
  assert.deepEqual((m.testLog as { failed: string[] }[])[0].failed, ["reaches"])
  assert.equal(S.buildTimes("build-k1")?.updatedAt, at)
  // a build with no cards and no question had no memo: now it has its counts
  S.newBuild("build-k2", { name: "y" })
  keepEnd("build-k2", { turnsAll: 4, tests: 1, paused: false } as never)
  assert.deepEqual(S.memoOf("build-k2"), { turnsAll: 4, tests: 1 })
  // waiting on its cards: the draft keeps the memo itself, so nothing is written here
  S.newBuild("build-k3", { name: "z" })
  keepEnd("build-k3", { turnsAll: 1, paused: true } as never)
  keepEnd("build-k3", undefined)
  assert.equal(S.memoOf("build-k3"), null)
  assert.deepEqual(countsOf({ turnsAll: 3, tests: undefined, apps: {}, refusals: [] }), { turnsAll: 3, refusals: [] })
  assert.deepEqual(countsOf({ turnsAll: 5, draftUse: "none", drafted: { steps: [] } } as never), { turnsAll: 5, draftUse: "none" }, "what became of the draft is kept, the draft itself is not")
})
