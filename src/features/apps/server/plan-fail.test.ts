// A failed plan is tried once by itself, not on every poll of the build card (every 2.5 s, an AI call each): after a
// failure only the person's Try again plans again.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "apps-planfail-"))
await (await import("@/test-stubs")).offline() // viaSocket answers nothing in tests (test-guard: no real network)
const { migrate } = await import("@/server/db")
migrate("agents", (await import("@/features/agents/server/store")).MIGRATIONS)
const apps = await import("../server")
const S = await import("./store"); migrate("apps", S.MIGRATIONS)
const { RECIPES } = await import("../recipes")
const { slotsOf } = await import("../build")

const api = apps.default.api as { request: (u: string, init?: RequestInit) => Response | Promise<Response> }
const get = async (id: string) => (await api.request(`/builds/${id}`)).json() as Promise<{ planning: boolean; failed: boolean; note: string | null; draft: string | null }>
const post = async (id: string, body: unknown) => api.request(`/builds/${id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
/** Polls until the background plan has finished (bounded). */
async function settle(id: string) {
  for (let i = 0; i < 100; i++) { const r = await get(id); if (!r.planning) return r; await new Promise(res => setTimeout(res, 20)) }
  throw new Error("the plan never settled")
}

test("a failed plan runs once, then only Try again plans again", async () => {
  const r = RECIPES[0], id = S.newBuildId()
  const base = { id: "x", chat: null, recipe: r.key, name: "", ask: "track my leads from my emails", facts: [], draft: null, status: "understanding" as const, note: null }
  const facts = slotsOf(base).map((sl, i) => ({ id: `f${i + 1}`, text: sl.usual, from: "usual" as const, slot: sl.key, value: sl.usual, asked: true }))
  S.saveBuild({ id, chat: null, recipe: r.key, name: "Test app", ask: "track my leads from my emails", facts, draft: null, status: "understanding", note: null, sources: [] })
  let calls = 0, fail = true
  apps.planDeps.planApp = (async () => {
    calls++
    if (fail) throw new Error("the model is down.")
    return { name: "Test app", job: "Keep leads.", spec: structuredClone(r.spec), notes: [], gaps: [], changes: [] }
  }) as typeof apps.planDeps.planApp

  await get(id); let res = await settle(id)
  for (let i = 0; i < 4; i++) { await get(id); res = await settle(id) }
  assert.equal(calls, 1)
  assert.equal(res.failed, true)
  assert.match(res.note ?? "", /Try again/)

  await post(id, { retry: true }); res = await settle(id)
  for (let i = 0; i < 3; i++) { await get(id); res = await settle(id) }
  assert.equal(calls, 2)
  assert.equal(res.failed, true)

  fail = false
  await post(id, { retry: true })
  for (let i = 0; i < 100 && !S.getBuild(id)!.draft; i++) await new Promise(res => setTimeout(res, 20))
  assert.equal(calls, 3)
  assert.ok(S.getBuild(id)!.draft)
  res = await get(id)
  assert.equal(res.failed, false)
})
