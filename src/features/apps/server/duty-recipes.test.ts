// 1f-b item 4 from Apps' side: two duties of one member keep two recipes under Agents' `<agent>:<recipe>` keys, and the watcher
// and the fix rerun pass the duty's key. Real Agents harness steps; no model, no network.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "apps-recipes-"))

test("two duties of one member keep two recipes; a good run of duty 2 never overwrites duty 1's", async () => {
  const { migrate, db } = await import("@/server/db")
  const AS = await import("@/features/agents/server/store"); migrate("agents", AS.MIGRATIONS)
  const H = await import("@/features/agents/server/harness/steps")
  const A = await import("@/features/agents/server")
  const agent = "agent-duty-recipes"
  const ran = async (action: string) => {
    const run = AS.startRun(agent, "x")
    await H.step(`tasks/a/${agent}/run_action`, run, {}, JSON.stringify({ app: "gmail", action, inputs: "{}" }), async () => ({ status: 200, text: '{"ok":true}' }))
    return run
  }
  const r1 = await ran("Search_Email_Messages"), r2 = await ran("Send_Email")
  assert.equal(H.keepRecipe(H.recipeKey(agent, "chase"), r1), true)
  assert.equal(H.keepRecipe(H.recipeKey(agent, "weekly"), r2), true)
  assert.deepEqual(A.dutyRecipe(agent, "chase"), [{ app: "gmail", action: "Search_Email_Messages" }])
  assert.deepEqual(A.dutyRecipe(agent, "weekly"), [{ app: "gmail", action: "Send_Email" }])
  assert.deepEqual(A.dutyRecipe(agent, "none"), [])
  assert.match(H.recipeWords(H.recipeKey(agent, "chase")), /gmail Search_Email_Messages/); assert.doesNotMatch(H.recipeWords(H.recipeKey(agent, "chase")), /Send_Email/)
  assert.equal((db.prepare("SELECT COUNT(*) AS c FROM agents_recipe WHERE agent LIKE ?").get(`${agent}%`) as { c: number }).c, 2)
})
