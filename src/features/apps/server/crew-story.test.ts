// A crew member's records_add, records_change and records_note, called through the hooks router the way its tools are,
// each leave a story row by that member (kind agent, its name): the record's "What happened" must never hide what an AI
// agent did (26 Nov, apps-story). On a throwaway database.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "apps-story-test-"))
let AS: typeof import("@/features/agents/server/store")
let Apps: typeof import("../server"), S: typeof import("./store"), R: typeof import("../recipes")

before(async () => {
  const { migrate } = await import("@/server/db")
  AS = await import("@/features/agents/server/store")
  migrate("agents", AS.MIGRATIONS)
  ;(await import("@/features/agents/server/deps")).depsForTest({})
  S = await import("./store"); migrate("apps", S.MIGRATIONS)
  Apps = await import("../server")
  R = await import("../recipes")
})

test("a member's add, change and note through the hook are story rows by that member", async () => {
  const spec = structuredClone(R.recipeOf("leads")!.spec)
  const app = AS.createAgent({ kind: "app", name: "Leads", face: "sorter", job: "Leads", apps: [], wake: { type: "manual" }, config: spec as unknown as Record<string, unknown>, build: [] })
  const member = AS.createAgent({ kind: "agent", name: "Closer", face: "closer", job: "x", apps: [], wake: { type: "manual" }, build: [], app: app.id })
  S.setMember(app.id, "closer", { agent: member.id })
  const list = spec.lists[0], title = list.title!
  const call = async (tool: string, body: unknown) => {
    const res = await Apps.default.hooks.request(`/a/${member.id}/${tool}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
    return (await res.json()) as { ok?: boolean; id?: number; error?: string }
  }

  const added = await call("records_add", { list: list.key, data: JSON.stringify({ [title]: "Acme" }) })
  assert.equal(added.ok, true, `${added.error}`)
  const id = added.id!
  const other = list.fields.find(f => f.key !== title && (f.type === "text" || f.type === "long"))
  assert.ok(other, "the recipe's first list has a text field to change")
  const changed = await call("records_change", { id, set: JSON.stringify({ [other.key]: "hello" }) })
  assert.equal(changed.ok, true, `${changed.error}`)
  const noted = await call("records_note", { id, note: "Looked at it." })
  assert.equal(noted.ok, true, `${noted.error}`)

  const rows = S.storyOf(app.id, id)
  const mine = rows.filter(c => c.by.kind === "agent" && c.by.name === "Closer")
  assert.deepEqual(mine.map(c => c.what).sort(), ["added", "changed", "note"])
  assert.equal(rows.length, 3)
})
