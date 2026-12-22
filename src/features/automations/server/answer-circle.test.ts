// small-fixes-1208 (8 Dec, Testing 16): a build that asked the person died on its first turn back. build-e22c21023b22 asked at
// 115 s, the person tapped "Use a made-up entry", and the next turn failed "circling (spend)" quoting the refusal from before
// the question: memo.circle (from, told, rounds) was carried through the answer. A person's answer starts a fresh count.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { it } from "node:test"
import assert from "node:assert/strict"
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "answer-circle-"))
process.env.WORKSPACE_ID ??= "ws-test-answer-circle"
const { migrate } = await import("@/server/db")
const S = await import("./store")
migrate("automations", S.MIGRATIONS)
const B = await import("./builder")
const G = await import("./progress")
const C = await import("./circle")
/** Runs `fn` (sync or async) with `name` unset, whatever .env or the shell set (a test run loads .env), then puts it back. */
const unset = <T>(name: string, fn: () => T): T => {
  const was = process.env[name], back = () => { if (was !== undefined) process.env[name] = was }
  delete process.env[name]
  try { const r = fn(); if (r instanceof Promise) return r.finally(back) as T; back(); return r } catch (e) { back(); throw e }
}

const QUESTION = `Could you submit a test response so I can check the summary?\n- ${G.SENT_ONE}\n- ${G.MADE_UP}\n- ${G.CHANGE}`
const by = { name: "Asha", kind: "automation", id: "draft-circle000001" }
// as the log had it: refusals counted from 40 credits, told to ask, and by the answer about 200 credits spent
const before = { rounds: ['"record" is not in a real event; use a path the real event has'], from: 40, told: true }

it("the log case: an answer to the builder's question carries the build on with no old circle, so its next turn is not a circle", async () => {
  S.newBuild("build-e22c-replay", { name: "Typeform request summaries", job: "x", steps: [], instructions: "x", apps: [] })
  S.setMemo("build-e22c-replay", { apps: {}, made: [], setup: null, question: QUESTION, by, circle: before, spentSeen: 200 })
  S.setBuild("build-e22c-replay", { state: "asking", question: QUESTION })
  // without the fix, the carried circle trips at once: told, and 160 credits since the first refusal
  assert.equal(C.circled(structuredClone(before), [], 200)?.why, "told")
  const got: { memo?: Record<string, unknown> } = {}
  assert.equal(await B.answerQuestion("build-e22c-replay", G.MADE_UP, (_i, _w, _b, r) => { got.memo = r.memo as unknown as Record<string, unknown> }), null)
  const memo = got.memo
  assert.ok(memo, "carried on")
  assert.equal("circle" in memo, false, "a fresh count after the person's answer")
  assert.equal(memo.spentSeen, 200, "the build-wide spend is kept (its caps are not reset)")
  // the first turn back: a write_plan that was refused once more is round one of a new count, not a stop
  const c = ((memo as { circle?: import("./circle").Circle }).circle ??= { rounds: [] })
  assert.equal(C.circled(c, [{ tool: "write_plan", answer: { ok: false, fix: ['"record" is not in a real event'] } }], 210), null)
  assert.equal(c.from, 210, "spend counts from the first refusal after the answer")
  assert.equal(C.circled(c, [], 210 + C.CIRCLE_CREDITS - 1), null)
  assert.equal(C.circled(c, [], 210 + C.CIRCLE_CREDITS)?.why, "spend", "and still stops if it goes round again")
})

it("afterAnswer drops only the circle (the set-up cards path uses it too)", () => {
  const m = { apps: {}, made: [{ app: "google-sheets", name: "Requests" }], circle: before, turnsAll: 9, spentAt0: 0 }
  const out = C.afterAnswer(m)
  assert.equal("circle" in out, false)
  assert.deepEqual(out, { apps: {}, made: [{ app: "google-sheets", name: "Requests" }], turnsAll: 9, spentAt0: 0 })
  assert.deepEqual(m.circle, before, "the stored memo is not changed in place")
  assert.equal(C.afterAnswer(undefined as unknown as { circle?: never }), undefined, "no kept memo: nothing to drop, never a throw")
})

it("a circle stop keeps why on the build for Captain; the card's words stay plain", () => {
  S.newBuild("build-circle-why", { name: "x" })
  const x = { why: "same" as const, about: '"record" is not in a real event; use a path the real event has' }
  assert.ok(S.setBuild("build-circle-why", { state: "failed", error: C.circleWords(x), why: C.circleWhy(x) }))
  const v = B.buildView("build-circle-why")!
  assert.equal(v.error, C.circleWords(x))
  assert.match(String(v.why), /refused the same thing 3 times; the last refusal: "record" is not in a real event/)
  assert.match(C.circleWhy({ why: "told", about: "" }), /told to ask the person and carried on/)
  assert.match(C.circleWhy({ why: "spend", about: "x" }), new RegExp(`spent ${C.CIRCLE_CREDITS} credits`))
  // any other end keeps no why
  S.newBuild("build-other-fail", { name: "x" }); S.setBuild("build-other-fail", { state: "failed", error: "Planning took too long" })
  assert.equal(B.buildView("build-other-fail")!.why, undefined)
})

// builder v1 (AUTOMATIONS_V2 unset here, whatever .env says); v2's fresh round after the cards is tested in v2.test.ts
it("the set-up cards path: the memo askSetup kept (circle with told) reaches the loop with no circle, other state kept", () => unset("AUTOMATIONS_V2", async () => {
  const cards = { cards: [{ step: "s1", app: "google-sheets", key: "Add", kind: "action", fields: [] }] }
  S.newBuild("build-cards-circle", { name: "Leave requests", job: "x", steps: [], instructions: "x", apps: [] })
  // as askSetup keeps it (builder.ts: { ...memo, pending, by }) after a "setup" asked again with why, mid-circle
  const kept = { apps: {}, events: {}, fields: {}, made: [], plan: null, ok: false, tried: [], tries: 0, tests: 2, test: [], choices: {}, words: { name: "Leave requests" },
    circle: before, turnsAll: 11, spentSeen: 180, gauge: { seen: ["a"], still: 1, blockers: [] }, pending: "Go on.", by }
  assert.ok(S.askSetup("build-cards-circle", cards, kept, "Set up one step on the card"))
  const answered = { ...cards, answers: { 0: {} } }
  assert.ok(S.answerSetup("build-cards-circle", answered))
  const got: { memo?: Record<string, unknown>; message?: string } = {}
  await B.afterAnswers("build-cards-circle", { name: "Leave requests" } as never, by as never, answered as never, 0,
    (async (_i: string, _w: unknown, _b: unknown, r?: { memo: unknown; message: string }) => { got.memo = r!.memo as Record<string, unknown>; got.message = r!.message }) as never)
  assert.ok(got.memo, "the loop was handed the build")
  assert.equal("circle" in got.memo, false, "no circle: the first turn after the cards is not a told or spend stop")
  // left as they are on purpose (the audit's C2/C6/C7, for the safety redesign)
  assert.equal(got.memo.tests, 2); assert.equal(got.memo.turnsAll, 11); assert.equal(got.memo.spentSeen, 180)
  assert.deepEqual(got.memo.gauge, { seen: ["a"], still: 1, blockers: [] })
  assert.match(String(got.message), /These are their choices/)
}))
