// D410 step 3 (9 Dec): the draft written while the set-up cards are up, behind a per-workspace switch
// (AUTOMATIONS_DRAFT_SKIP, off everywhere by default). On, no draft is written while the person chooses, the plan is written
// after their choices, and the build record says "skipped", so the bench can compare the two on the same cases.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { it } from "node:test"
import assert from "node:assert/strict"
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "draft-skip-"))
process.env.WORKSPACE_ID ??= "ws-test-draft-skip"
const { migrate } = await import("@/server/db")
const S = await import("./store")
migrate("automations", S.MIGRATIONS)
const B = await import("./builder")
const V = await import("./v2")
/** Runs `fn` with `name` unset, whatever .env or the shell set (a test run loads .env), then puts it back. */
const unset = <T>(name: string, fn: () => T): T => { const was = process.env[name]; delete process.env[name]; try { return fn() } finally { if (was !== undefined) process.env[name] = was } }

const by = { name: "Asha", kind: "automation", id: "draft-skip00000001" }
const cards = { cards: [{ step: "s1", app: "google-sheets", key: "Add", kind: "action", fields: [] }] }
const base: Record<string, unknown> & { draftUse?: "direct" | "fitted" | "none" | "skipped" } = { apps: {}, events: {}, fields: {}, made: [], plan: null, ok: false, tried: [], tries: 0, tests: 0, test: [], choices: {}, words: { name: "Rows" } }

it("the switch: off by default and when empty, on for listed workspaces or all, read like AUTOMATIONS_V2", () => {
  // unset in this process, whatever .env says (an env argument of undefined falls back to process.env, like no argument)
  unset("AUTOMATIONS_DRAFT_SKIP", () => {
    assert.equal(V.draftSkipOn("w-10001"), false, "unset: today's draft runs everywhere")
    assert.equal(V.draftSkipOn("w-10001", undefined), false)
  })
  assert.equal(V.draftSkipOn("w-10001", ""), false)
  assert.equal(V.draftSkipOn("w-10001", "w-10001"), true)
  assert.equal(V.draftSkipOn("w-86652", "w-10001, w-1"), false, "another workspace keeps the draft")
  assert.equal(V.draftSkipOn(undefined, "all"), true)
  assert.equal(V.draftSkipOn(undefined, "w-10001"), false, "outside a workspace: off unless all")
  // the two switches are separate: v2 on does not skip the draft
  assert.equal(V.v2On("w-10001", "w-10001"), true)
  assert.equal(V.draftSkipOn("w-10001", " "), false)
})

it("the memo kept on the cards: skipped marks this round, off leaves no mark, an earlier round's value is dropped", () => {
  const m = { ...base, draftUse: "direct" as const, turnsAll: 4 }
  const on = B.waitsOnCards(m, "Go on.", by as never, true)
  assert.equal(on.draftUse, "skipped")
  assert.equal(on.pending, "Go on."); assert.equal(on.by, by as never); assert.equal(on.turnsAll, 4)
  const off = B.waitsOnCards(m, "Go on.", by as never, false)
  assert.equal("draftUse" in off, false, "off: afterAnswers decides it as before")
  assert.equal(m.draftUse, "direct", "the stored memo is not changed in place")
  assert.equal(B.waitsOnCards({ ...base, draftUse: "skipped" as const }, "", by as never, false).draftUse, undefined, "a skipped round before does not mark this one")
})

async function answer(id: string, kept: Record<string, unknown>) {
  S.newBuild(id, { name: "Rows", job: "x", steps: [], instructions: "x", apps: [] })
  assert.ok(S.askSetup(id, cards, kept, "Set up one step on the card"))
  const answered = { ...cards, answers: { 0: {} } }
  assert.ok(S.answerSetup(id, answered))
  const got: { memo?: Record<string, unknown>; message?: string; direct?: unknown } = {}
  await B.afterAnswers(id, { name: "Rows" } as never, by as never, answered as never, 0,
    (async (_i: string, _w: unknown, _b: unknown, r?: { memo: unknown; message: string; direct?: unknown }) => { got.memo = r!.memo as Record<string, unknown>; got.message = r!.message; got.direct = r!.direct }) as never)
  assert.ok(got.memo, "the loop was handed the build")
  return got
}

it("switch on: their answers go to the builder with no draft, as one AI turn that writes the plan, recorded as skipped", async () => {
  const got = await answer("build-skip-on", B.waitsOnCards(base, "Go on.", by as never, true))
  assert.equal(got.memo!.draftUse, "skipped", "the build record shows the draft was skipped, not refused")
  assert.equal(got.direct, undefined, "nothing to test straight away: no draft was written")
  assert.match(String(got.message), /These are their choices/)
  assert.doesNotMatch(String(got.message), /drafted while they chose/)
  assert.ok(B.COUNTS.includes("draftUse"), "kept in the build record for the bench")
})

it("switch off: today's behaviour, a draft that matches their choices is tested as it is; none kept reads none", async () => {
  const draft = { starts: [{ type: "schedule", every: "day", at: "09:00" }], steps: [] }
  const withDraft = await answer("build-skip-off", { ...B.waitsOnCards(base, "Go on.", by as never, false), draft })
  assert.equal(withDraft.memo!.draftUse, "direct")
  assert.ok(withDraft.direct, "the draft goes straight to write_plan's checks and test")
  const none = await answer("build-skip-none", B.waitsOnCards(base, "Go on.", by as never, false))
  assert.equal(none.memo!.draftUse, "none")
})
