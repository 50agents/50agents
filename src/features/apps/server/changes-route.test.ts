// GET /:id/changes: `lists` and `max` filter on the server before the limit; no params is the last 30 as before.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "apps-changes-"))
let AS: typeof import("@/features/agents/server/store"), Apps: typeof import("../server"), S: typeof import("./store"), R: typeof import("../recipes")

before(async () => {
  const { migrate } = await import("@/server/db")
  AS = await import("@/features/agents/server/store"); migrate("agents", AS.MIGRATIONS)
  ;(await import("@/features/agents/server/deps")).depsForTest({})
  S = await import("./store"); migrate("apps", S.MIGRATIONS)
  Apps = await import("../server"); R = await import("../recipes")
})

const api = () => Apps.default.api as { request: (u: string) => Response | Promise<Response> }
const YOU = { kind: "you", name: "You" } as const
const get = async (u: string) => (await (await api().request(u)).json()) as { id: number; record: number }[]

test("changes: lists and max filter before the limit; removed records still count; no params is as before", async () => {
  const spec = structuredClone(R.recipeOf("leads")!.spec), [a, b] = [spec.lists[0].key, spec.lists[1]?.key ?? "other"]
  const app = AS.createAgent({ kind: "app", name: "Leads", face: "sorter", job: "Leads", apps: [], wake: { type: "manual" }, config: spec as unknown as Record<string, unknown>, build: [] })
  const one = S.addRecord(app.id, a, { [spec.lists[0].title]: "One" }, YOU)
  const gone = S.addRecord(app.id, a, { [spec.lists[0].title]: "Gone" }, YOU)
  S.removeRecord(app.id, gone.id, YOU)
  // 35 newer changes on the other list push the first list's out of the last 30
  const o = S.addRecord(app.id, b, { [spec.lists[1]?.title ?? "name"]: "O" }, YOU)
  for (let i = 0; i < 35; i++) S.changeRecord(app.id, o.id, { [spec.lists[1]?.title ?? "name"]: `O${i}` }, YOU)

  const all = await get(`/${app.id}/changes`)
  assert.equal(all.length, 30)
  assert.ok(all.every(c => c.record === o.id), "the old default window holds only the other list")

  const mine = await get(`/${app.id}/changes?lists=${a}`)
  assert.equal(mine.length, 3, "added x2 and removed: the removed record still counts")
  assert.ok(mine.some(c => c.record === gone.id) && mine.some(c => c.record === one.id) && mine.every(c => c.record !== o.id))
  assert.equal((await get(`/${app.id}/changes?lists=${a}&max=2`)).length, 2)
  assert.equal((await get(`/${app.id}/changes?lists=${b}&max=5`)).length, 5)
  assert.equal((await get(`/${app.id}/changes?lists=${b}&max=999`)).length, 20)
  assert.equal((await get(`/${app.id}/changes?lists=nope`)).length, 0)
})
