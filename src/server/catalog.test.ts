import test from "node:test"
import assert from "node:assert/strict"
import { versionsWith, type Versions } from "./catalog"

const copy = (keys: string[], triggers: string[] = []): Versions => ({ service: { name: "Google Sheets" }, actions: keys.map(key => ({ key })), triggers: triggers.map(key => ({ key })) })

test("an action the shared copy has is read once, with no second read", async () => {
  let fresh = 0
  const v = await versionsWith("s", "Add_Row", "action", { versions: async () => copy(["Add_Row"]), fresh: async () => { fresh++; return null } })
  assert.equal(fresh, 0)
  assert.equal(v?.actions.length, 1)
})

test("an action the shared copy lacks is read again past it (P155: Add Chart shipped, the copy still had 23)", async () => {
  const v = await versionsWith("s", "Add_Chart", "action", { versions: async () => copy(["Add_Row"]), fresh: async () => copy(["Add_Row", "Add_Chart"]) })
  assert.ok(v?.actions.some(a => a.key === "Add_Chart"))
})

test("a wrong key falls back to the first copy, and an unreadable second read changes nothing", async () => {
  const first = copy(["Add_Row"])
  assert.equal(await versionsWith("s", "Nope", "action", { versions: async () => first, fresh: async () => copy(["Add_Row"]) }), first)
  assert.equal(await versionsWith("s", "Add_Chart", "action", { versions: async () => first, fresh: async () => null }), first)
})

test("an event is looked for among the triggers, not the actions", async () => {
  const v = await versionsWith("s", "New_Row", "trigger", { versions: async () => copy(["New_Row"]), fresh: async () => copy([], ["New_Row"]) })
  assert.ok(v?.triggers.some(t => t.key === "New_Row"))
})

test("an unknown app (null) stays null", async () => {
  assert.equal(await versionsWith("s", "x", "action", { versions: async () => null, fresh: async () => null }), null)
})
