// apps-1f-b, the Agents additions (each additive): runWith's optional `recipe`, and the exports appendBrief, dutyRecipe, failedSteps.
// On a throwaway database with stand-in Memory; no model, no network.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "agents-1fb-"))
await (await import("@/test-stubs")).offline()
let A: typeof import("../server"), S: typeof import("./store"), K: typeof import("./kinds"), H: typeof import("./harness/steps")
const seenRuns: { why: string; task?: string; recipe?: string }[] = [], added: [string, string, string][] = []
let appendAnswer = true

before(async () => {
  const { migrate } = await import("@/server/db")
  S = await import("./store"); K = await import("./kinds"); H = await import("./harness/steps")
  migrate("agents", S.MIGRATIONS)
  ;(await import("./deps")).depsForTest({
    activity: { receipt: () => {} },
    memory: { setInstructions: async () => {}, instructions: async () => "", afterRun: async () => {}, removeOwner: async () => {}, feedback: async () => {}, context: async () => "", ownerTools: () => [],
      appendToBrief: async (app: string, heading: string, line: string) => { added.push([app, heading, line]); return appendAnswer } } as never,
  })
  A = await import("../server")
  K.registerKind({ kind: "test-1fb", word: "AI agent", face: "ai", faces: ["writer"], when: "test", async run(_a, r) { seenRuns.push({ why: r.why, ...(r.task ? { task: r.task } : {}), ...(r.recipe ? { recipe: r.recipe } : {}) }); return { status: "done", recap: "ok" } } })
})

const live = () => { const a = S.createAgent({ kind: "test-1fb", name: "R", face: "writer", job: "x", apps: [], wake: { type: "manual" }, config: {}, build: [] }); S.setStatus(a.id, "live"); return a }

test("runWith: `recipe` is optional; given, the run carries it; left out, the run is as before", async () => {
  const a = live()
  await A.runWith(a.id, { why: "w1" })
  await A.runWith(a.id, { why: "w2", task: "t" })
  await A.runWith(a.id, { why: "w3", recipe: "chase" })
  assert.deepEqual(seenRuns.slice(-3), [{ why: "w1" }, { why: "w2", task: "t" }, { why: "w3", recipe: "chase" }])
})

test("the recipe key is the agent alone, or `<agent>:<recipe>`; a duty's recipes go when the agent does", async () => {
  assert.equal(H.recipeKey("agent-a"), "agent-a"); assert.equal(H.recipeKey("agent-a", "chase"), "agent-a:chase")
  const a = live(), run = S.startRun(a.id, "x")
  await H.step(`tasks/a/${a.id}/run_action`, run, {}, JSON.stringify({ app: "gmail", action: "Send_Email", inputs: "{}" }), async () => ({ status: 200, text: '{"ok":true}' }))
  assert.equal(H.keepRecipe(H.recipeKey(a.id, "chase"), run), true)
  assert.equal(H.keepRecipe(a.id, run), true)
  const { db } = await import("@/server/db")
  const count = () => (db.prepare("SELECT COUNT(*) AS c FROM agents_recipe WHERE agent = ? OR agent LIKE ?").get(a.id, `${a.id}:%`) as { c: number }).c
  assert.equal(count(), 2)
  S.deleteAgent(a.id)
  assert.equal(count(), 0)
})

test("dutyRecipe: the app and action names of what a duty kept, never the inputs; empty for none", async () => {
  const a = live(), run = S.startRun(a.id, "x")
  const ok = async () => ({ status: 200, text: '{"ok":true}' })
  await H.step(`tasks/a/${a.id}/run_action`, run, {}, JSON.stringify({ app: "gmail", action: "Search_Email_Messages", inputs: '{"ai_query":"from:ravi@x.co"}' }), ok)
  await H.step(`tasks/a/${a.id}/run_action`, run, {}, JSON.stringify({ app: "slack", action: "Post_Message", inputs: '{"text":"secret words"}' }), ok)
  H.keepRecipe(H.recipeKey(a.id, "weekly"), run)
  assert.deepEqual(A.dutyRecipe(a.id, "weekly"), [{ app: "gmail", action: "Search_Email_Messages" }, { app: "slack", action: "Post_Message" }])
  assert.ok(!JSON.stringify(A.dutyRecipe(a.id, "weekly")).includes("secret"))
  assert.deepEqual(A.dutyRecipe(a.id, "other"), [])
  assert.deepEqual(A.dutyRecipe(a.id, ""), [], "no key is the agent's own recipe slot, which was not kept here")
})

test("dutyRecipe with run: only the run that kept the recipe reads it; a later run that kept none reads nothing", async () => {
  const a = live(), run1 = S.startRun(a.id, "x"), run2 = S.startRun(a.id, "y")
  await H.step(`tasks/a/${a.id}/run_action`, run1, {}, JSON.stringify({ app: "gmail", action: "Send_Email", inputs: "{}" }), async () => ({ status: 200, text: '{"ok":true}' }))
  H.keepRecipe(H.recipeKey(a.id, "chase"), run1)
  assert.deepEqual(A.dutyRecipe(a.id, "chase", run1), [{ app: "gmail", action: "Send_Email" }])
  assert.deepEqual(A.dutyRecipe(a.id, "chase", run2), [], "run 2 kept no recipe: the older one is not its own")
  assert.deepEqual(A.dutyRecipe(a.id, "chase"), [{ app: "gmail", action: "Send_Email" }], "without run, as before")
  assert.deepEqual(A.dutyRecipe(a.id, "other", run1), [])
})

test("failedSteps: the tool names of a run's failed steps, in order, with no error words", async () => {
  const a = live(), run = S.startRun(a.id, "x")
  await H.step(`tasks/a/${a.id}/run_action`, run, {}, JSON.stringify({ app: "gmail", action: "Send_Email", inputs: "{}" }), async () => ({ status: 200, text: '{"error":"Gmail said: bad address ravi@x.co"}' }))
  await H.step(`tasks/a/${a.id}/run_action`, run, {}, JSON.stringify({ app: "gmail", action: "Search", inputs: "{}" }), async () => ({ status: 200, text: '{"ok":true}' }))
  await H.step(`apps/a/${a.id}/records_add`, run, {}, "{}", async () => ({ status: 200, text: '{"error":"no"}' }))
  assert.deepEqual(A.failedSteps(run), ["run_action", "records_add"])
  assert.deepEqual(A.failedSteps(S.startRun(a.id, "y")), [])
})

test("appendBrief: passes to Memory's appendToBrief and answers its true or false; null when Memory has none", async () => {
  appendAnswer = true
  assert.equal(await A.appendBrief("app-1", "What works", "Chase: worked on 2026-11-27 with gmail Send_Email"), true)
  assert.deepEqual(added.at(-1), ["app-1", "What works", "Chase: worked on 2026-11-27 with gmail Send_Email"])
  appendAnswer = false
  assert.equal(await A.appendBrief("app-1", "What to avoid", "x"), false)
  const d = await import("./deps")
  d.depsForTest({ memory: { instructions: async () => "" } as never })
  assert.equal(await A.appendBrief("app-1", "What works", "x"), null)
  d.depsForTest({ memory: null })
  assert.equal(await A.appendBrief("app-1", "What works", "x"), null)
})
