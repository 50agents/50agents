// Step 5 (Captain plan): a chat's app plans and builds, for Captain's "This chat so far", so a whole solution moves on once its app is built.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "apps-ofchat-"))
const { migrate } = await import("@/server/db")
const S = await import("./store")
migrate("apps", S.MIGRATIONS)

test("a chat's apps: asking, waiting for Build it, built; other chats never show", () => {
  const chat = "chief-test-ofchat01"
  assert.deepEqual(S.appsOfChat(chat), [])
  S.saveBuild({ id: "build-of1", chat, recipe: "leads", name: "Enquiries", ask: "track enquiries", facts: [], draft: null, status: "understanding", note: null })
  assert.deepEqual(S.appsOfChat(chat), [{ name: "Enquiries", status: "asking", app: null }])
  const d = S.saveDraft({ name: "Enquiries", job: "Tracks enquiries", ask: "track", spec: { lists: [] } as never, chat })
  S.saveBuild({ id: "build-of1", chat, recipe: "leads", name: "Enquiries", ask: "track enquiries", facts: [], draft: d, status: "planned", note: null })
  assert.deepEqual(S.appsOfChat(chat), [{ name: "Enquiries", status: "waiting", app: null }])
  assert.ok(S.claimDraft(d))
  assert.equal(S.appsOfChat(chat)[0].status, "built")
  assert.deepEqual(S.appsOfChat("chief-test-other0001"), [])
})

// C2: a built app says which crew members failed to build and why, so Captain does not call it ready.
test("a built app lists its crew members whose build failed", async () => {
  const AS = await import("@/features/agents/server/store")
  migrate("agents", AS.MIGRATIONS)
  ;(await import("@/features/agents/server/deps")).depsForTest({})
  const Apps = await import("../server")
  const chat = "chief-test-ofchat02"
  const app = AS.createAgent({ kind: "app", name: "Leads", face: "sorter", job: "Leads", apps: [], wake: { type: "manual" }, build: [] })
  const d = S.saveDraft({ name: "Leads", job: "x", ask: "x", spec: { lists: [] } as never, chat })
  S.claimDraft(d); S.setDraftApp(d, app.id)
  const mk = (name: string, build: never[]) => AS.createAgent({ kind: "agent", name, face: "sorter", job: "x", apps: [], wake: { type: "manual" }, build, app: app.id })
  assert.equal("crew" in Apps.appsOfChat(chat)[0], false, "no members, no crew field")
  const ok = mk("Sorter", [{ key: "first", label: "First run", state: "done" }] as never)
  assert.equal("crew" in Apps.appsOfChat(chat)[0], false)
  mk("Replier", [{ key: "first", label: "First run", state: "failed", note: "channel_not_found" }] as never)
  const broken = mk("Chaser", []); AS.setStatus(broken.id, "broken")
  assert.deepEqual(Apps.appsOfChat(chat)[0].crew, [{ name: "Replier", error: "channel_not_found" }, { name: "Chaser", error: "it is broken" }])
  assert.ok(ok.id)
})
