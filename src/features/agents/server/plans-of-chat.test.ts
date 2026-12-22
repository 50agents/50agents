// Captain step 6 (E4): "This chat so far" says an open plan is still being planned, or waits on its card, so Captain never
// calls it ready while Build it would refuse. On a throwaway database with a stand-in kind.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "agents-plans-"))
let A: typeof import("../server"), S: typeof import("./store"), K: typeof import("./kinds")
let state: "working" | "asking" | "ready" | "failed" = "working"

before(async () => {
  const { migrate } = await import("@/server/db")
  S = await import("./store"); K = await import("./kinds")
  migrate("agents", S.MIGRATIONS)
  A = await import("../server")
  K.registerKind({ kind: "test-plans", word: "automation", face: "flow", faces: ["writer"], when: "test", async run() { return { status: "done", recap: "Ran" } },
    live: () => ({ state, progress: [], question: state === "asking" ? "Which Slack channel?" : undefined, error: state === "failed" ? "no such app" : undefined }) })
})

test("an open plan's line says whether it is ready", () => {
  const spec = { name: "Test plans", job: "x", steps: ["a"], apps: [], wake: { type: "manual" }, instructions: "a", asksFirst: [] } as never
  S.saveDraft("test-plans", spec, "chief-test-plans01")
  const line = () => A.plansOfChat("chief-test-plans01")[0].status
  state = "working"; assert.match(line(), /still being planned/)
  state = "asking"; assert.match(line(), /waits on the person's answer \(Which Slack channel\?\)/)
  state = "failed"; assert.match(line(), /could not be planned \(no such app\)/)
  state = "ready"; assert.equal(line(), "waiting for Build it")
})

// small-fixes-1208: a kind's reason for a failed plan (Automations' circle stop) reaches Captain beside the card's words
test("a failed plan carries the kind's why, and only then", () => {
  let why: string | undefined = "it was told to ask the person and carried on instead"
  let st: "failed" | "working" = "failed"
  K.registerKind({ kind: "test-why", word: "automation", face: "flow", faces: ["writer"], when: "test", async run() { return { status: "done", recap: "Ran" } },
    live: () => ({ state: st, progress: [], error: st === "failed" ? "I went round in circles on this" : undefined, why }) })
  const spec = { name: "Test why", job: "x", steps: ["a"], apps: [], wake: { type: "manual" }, instructions: "a", asksFirst: [] } as never
  S.saveDraft("test-why", spec, "chief-test-why001")
  const p = () => A.plansOfChat("chief-test-why001")[0]
  assert.match(p().status, /could not be planned \(I went round in circles on this\)/)
  assert.equal(p().why, "it was told to ask the person and carried on instead")
  st = "working"; assert.equal(p().why, undefined, "a plan still working has no why")
  st = "failed"; why = undefined; assert.equal("why" in p(), false)
})

// C2 (D341, Captain's "This chat so far"): a built plan carries how its own build check went, read only.
test("a built plan carries its state and its build's check", () => {
  let verdict: { ok: boolean | null; words: string; held?: string[] } | null = { ok: true, words: "Tested on a sample event", held: ["Send Slack message", "b", "c", "d"] }
  K.registerKind({ kind: "test-check", word: "automation", face: "flow", faces: ["writer"], when: "test", liveByPerson: true, async run() { return { status: "done", recap: "Ran" } }, builtCheck: () => verdict })
  const spec = { name: "Test check", job: "x", steps: ["a"], apps: [], wake: { type: "manual" }, instructions: "a", asksFirst: [] } as never
  const build = (kind: string, chat: string) => {
    const id = S.newDraftId(); S.saveDraft(kind, spec, chat, undefined, id)
    const a = S.createAgent({ kind, name: "Built", face: "flow", job: "x", apps: [], wake: { type: "manual" }, draft: id, build: [{ key: "first", label: "First run", state: "todo" }] as never })
    S.claimDraft(id, a.id)
    return a
  }
  // a draft automation: the kind's own check, held cut to 3
  const a = build("test-check", "chief-test-check1"); S.setStatus(a.id, "paused")
  let c = A.plansOfChat("chief-test-check1")[0].check!
  assert.equal(c.state, "draft"); assert.equal(c.ok, true); assert.equal(c.words, "Tested on a sample event"); assert.deepEqual(c.held, ["Send Slack message", "b", "c"])
  verdict = { ok: false, words: "x".repeat(300) }
  c = A.plansOfChat("chief-test-check1")[0].check!
  assert.equal(c.ok, false); assert.equal(c.words.length, 240); assert.equal(c.held, undefined)
  verdict = null; assert.equal(A.plansOfChat("chief-test-check1")[0].check, undefined, "nothing tested, nothing said")
  // a kind that throws is ignored
  K.registerKind({ kind: "test-throws", word: "automation", face: "flow", faces: ["writer"], when: "test", async run() { return { status: "done", recap: "Ran" } }, builtCheck: () => { throw new Error("boom") } })
  build("test-throws", "chief-test-check2"); assert.equal(A.plansOfChat("chief-test-check2")[0].check, undefined)
  // an AI agent: its first run
  const ai = build("agent", "chief-test-check3"); S.setStatus(ai.id, "live")
  const check = () => A.plansOfChat("chief-test-check3")[0].check!
  assert.deepEqual(check(), { state: "live", ok: null, words: "ready, it runs when asked" })
  const r = S.startRun(ai.id, "first")
  assert.deepEqual(check(), { state: "live", ok: null, words: "first run still going" })
  S.endRun(r, { status: "done", recap: "Looked at 4 emails, 1 needs you." })
  assert.deepEqual(check(), { state: "live", ok: true, words: "Looked at 4 emails, 1 needs you." })
  S.setStatus(ai.id, "paused")
  const bad = build("agent", "chief-test-check4"); S.setStatus(bad.id, "broken")
  S.endRun(S.startRun(bad.id, "first"), { status: "failed", recap: "channel_not_found" })
  const f = A.plansOfChat("chief-test-check4")[0].check!
  assert.equal(f.state, "broken"); assert.equal(f.ok, false); assert.match(f.words, /channel_not_found/i)
})
