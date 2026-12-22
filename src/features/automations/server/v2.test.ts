// Builder v2 S2 (8 Dec): the safety system behind AUTOMATIONS_V2. The harness audit's collisions C1, C2, C6, C7 (state kept
// across the person's answer), C5 (the guard refusing its own advice), the circle's silent failure and caps reset by re-plans.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { it } from "node:test"
import assert from "node:assert/strict"
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "builder-v2-"))
process.env.WORKSPACE_ID ??= "ws-test-builder-v2"
const { migrate } = await import("@/server/db")
const S = await import("./store")
migrate("automations", S.MIGRATIONS)
const V = await import("./v2")
const G = await import("./progress")
/** Runs `fn` with `name` unset, whatever .env or the shell set (a test run loads .env), then puts it back. */
const unset = <T>(name: string, fn: () => T): T => { const was = process.env[name]; delete process.env[name]; try { return fn() } finally { if (was !== undefined) process.env[name] = was } }

const refused = (fix: string) => ({ tool: "write_plan", answer: { ok: false, fix: [fix] } })
const FIELD = 'steps[2] (audit): "event.Receipt" is not in a real event; the event has event.responseId, event.__Expense_ID__'

it("the switch: off by default, on for listed workspaces or all", () => {
  unset("AUTOMATIONS_V2", () => assert.equal(V.v2On("w-10001", undefined), false, "unset: off, whatever .env says"))
  assert.equal(V.v2On("w-10001", ""), false)
  assert.equal(V.v2On("w-10001", "w-10001"), true)
  assert.equal(V.v2On("w-86652", "w-10001, w-1"), false)
  assert.equal(V.v2On(undefined, "all"), true)
  assert.equal(V.v2On(undefined, "w-10001"), false)
})

it("the repeat guard: twice a nudge with what to do, four times one question, never a silent failure", () => {
  const r: import("./v2").Repeat = { seen: [] }
  assert.deepEqual(V.repeated(r, [refused(FIELD)]), {})
  const second = V.repeated(r, [refused(FIELD)])
  assert.match(second.nudge ?? "", /refused the same thing again/)
  assert.match(second.nudge ?? "", /Change your approach/)
  assert.match(second.nudge ?? "", /event\.__Expense_ID__/, "the refusal's real options go with the nudge")
  assert.ok(V.repeated(r, [refused(FIELD)]).nudge, "third: nudged again")
  assert.equal(V.repeated(r, [refused(FIELD)]).ask, FIELD.slice(0, 300), "fourth: ask the person")
})

it("the repeat guard counts only write_plan refusals, and each kind apart", () => {
  const r: import("./v2").Repeat = { seen: [] }
  V.repeated(r, [{ tool: "write_plan", answer: { ok: true } }, { tool: "read_action", answer: { error: "x" } }])
  assert.equal(r.seen.length, 0)
  V.repeated(r, [refused(FIELD)])
  assert.deepEqual(V.repeated(r, [refused("Slack has no action Post_Messages; it has Send_Message, Send_Direct_Message")]), {}, "a different refusal starts its own count")
  assert.equal(r.seen.length, 2)
})

it("a fresh round after the person's answer: progress counts reset, one more test, the budget and what was made kept", () => {
  const memo = { circle: { rounds: ["x"], told: true }, repeat: { seen: [{ said: "x", n: 3 }] }, gauge: { seen: ["a"], still: 2, blockers: ["b"] }, hunted: true, limitTurned: true, tests: 3, spentSeen: 400, turnsAll: 12, made: [{ app: "google-sheets" }] }
  const out = V.freshRound(memo)
  for (const k of ["circle", "repeat", "gauge", "hunted", "limitTurned"]) assert.equal(k in out, false, k)
  assert.equal(out.testCap, 4, "three tests used: one more is allowed")
  assert.equal(out.spentSeen, 400)
  assert.equal(out.turnsAll, 12, "the whole build's turn limit is not reset")
  assert.deepEqual(out.made, [{ app: "google-sheets" }])
  assert.equal(memo.tests, 3, "the stored memo is not changed")
  assert.equal(V.freshRound({ tests: 0 }).testCap, 3, "an early answer keeps the usual three")
  assert.equal(V.freshRound(undefined as never), undefined)
})

it("the stuck question uses the builder's plain words, never the check's text", () => {
  const q = G.stuckQuestion(undefined, "Checking the receipt answer on your form")
  assert.doesNotMatch(q.question, /event\.|steps\[/)
  assert.match(q.question, /receipt answer on your form/)
})

it("one budget per ask: re-plans of one ask share their spend, another ask does not", () => {
  S.newBuild("build-ask-1", { name: "a" }); S.setBuildSpend("build-ask-1", "draft-ask000001", 300); S.setAsk("build-ask-1", "draft-ask000001")
  S.newBuild("build-ask-2", { name: "a2" }); S.setBuildSpend("build-ask-2", "draft-ask000002", 250); S.setAsk("build-ask-2", S.askOf("draft-ask000001") ?? "draft-ask000002")
  S.newBuild("build-ask-3", { name: "b" }); S.setBuildSpend("build-ask-3", "draft-other00001", 900); S.setAsk("build-ask-3", "draft-other00001")
  assert.equal(S.askOf("draft-ask000001"), "draft-ask000001")
  assert.equal(S.askOfBuild("build-ask-2"), "draft-ask000001", "the re-plan joined the ask it replaces")
  assert.equal(S.askSpendOthers("draft-ask000001", "draft-ask000002"), 300, "what the replaced draft spent counts for the new one")
  assert.equal(S.dayAskSpend("draft-ask000001", "build-ask-2"), 300)
  assert.equal(S.dayAskSpend("draft-ask000001"), 550)
  assert.equal(S.askSpendOthers("draft-other00001", "draft-other00001"), 0, "another ask is its own")
  assert.equal(S.askOf("draft-none000001"), null)
})

it("write_plan's time covers its bounded parts", () => {
  assert.ok(V.WRITE_PLAN_MS >= 20_000 + 55_000 + 2 * V.JUDGE_MS - 10_000, "reads, the test and two judge calls fit")
})

it("v2 on: the person's tap hands the loop a fresh round; v2 off: as before (circle dropped only)", async () => {
  const B = await import("./builder")
  const QUESTION = `Could you submit a test response?\n- ${G.SENT_ONE}\n- ${G.MADE_UP}\n- ${G.CHANGE}`
  const by = { name: "Asha", kind: "automation", id: "draft-v2round0001" }
  const kept = { apps: {}, made: [], setup: null, question: QUESTION, by, gauge: { seen: ["a"], still: 2, blockers: ["b"] }, hunted: true, tests: 3, spentSeen: 200 }
  const run = async (env: string | undefined, id: string, answer: string) => {
    const was = process.env.AUTOMATIONS_V2
    if (env === undefined) delete process.env.AUTOMATIONS_V2; else process.env.AUTOMATIONS_V2 = env
    try {
      S.newBuild(id, { name: "Expense audit", job: "x", steps: [], instructions: "x", apps: [] })
      S.setMemo(id, kept)
      S.setBuild(id, { state: "asking", question: QUESTION })
      const got: { memo?: Record<string, unknown> } = {}
      assert.equal(await B.answerQuestion(id, answer, (_i, _w, _b, r) => { got.memo = r.memo as unknown as Record<string, unknown> }), null)
      return got.memo!
    } finally { if (was === undefined) delete process.env.AUTOMATIONS_V2; else process.env.AUTOMATIONS_V2 = was }
  }
  const on = await run("all", "build-v2-on", G.SENT_ONE)
  assert.equal("gauge" in on, false); assert.equal("hunted" in on, false)
  assert.equal(on.testCap, 4, "one more test after three"); assert.equal(on.spentSeen, 200)
  const off = await run(undefined, "build-v2-off", G.SENT_ONE)
  assert.deepEqual(off.gauge, kept.gauge, "v1 unchanged"); assert.equal(off.hunted, true); assert.equal(off.testCap, undefined)
})
