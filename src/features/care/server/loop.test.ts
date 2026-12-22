// Close the loop with Captain (Care audit proposal 5): a fix_it that answered "under way" after 50 s says its result in
// the Captain chat that asked, as one later line (Captain's noteInChat). The chat comes only from the call's
// x-50agents-chat header (P78), never the model. Stand-ins, throwaway database.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "care-loop-"))
process.env.CREDITS_OFF = "1"
const { migrate, db } = await import("@/server/db")
const S = await import("./store")
const { depsForTest, chiefNoteForTest } = await import("./deps")
const { decideForTest, laterLine } = await import("./fix")
const care = await import("../server")
migrate("care", S.MIGRATIONS)

const ID = "agent-loop00000000"
const at = () => new Date().toISOString()
function world(testMs: number) {
  const notes: { chat: string; text: string; link?: string }[] = []
  const agent = { id: ID, kind: "agent", name: "Lead logger", face: "clerk", job: "Log leads", status: "live" as const, apps: ["google-sheets"], app: null }
  const run = { id: 71, agent: ID, status: "failed" as const, why: "schedule", recap: "Not done: column Email not found.", startedAt: at(), endedAt: at() }
  depsForTest({
    agents: {
      allAgents: () => [agent], getAgent: () => agent, runsOfAgent: () => [run], versionsOfAgent: () => [], instructionsOf: async () => "Add each lead.",
      changeAgentAs: async () => 2, undoAgent: async () => 3,
      runAgain: async () => (await new Promise(r => setTimeout(r, testMs)), { ...run, id: 72, status: "done", recap: "Done: added 2 rows." }),
    },
  } as never)
  decideForTest(async () => ({ cause: "It asked for Email; the sheet has E-mail.", what: "Uses the E-mail column", instructions: "Add each lead with E-mail.", app_change: "", fixable: true }))
  chiefNoteForTest({ noteInChat: (chat, text, o) => (notes.push({ chat, text, link: o?.link }), true) })
  return notes
}
const reset = () => db.exec("DELETE FROM kv WHERE k = 'care:fixtries'; DELETE FROM care_issue; DELETE FROM care_step; DELETE FROM care_change")
const call = (headers: Record<string, string>, body: object = { name: "Lead logger", problem: "It fails on every lead: the sheet has E-mail" }) =>
  Promise.resolve(care.default.hooks.request("/fix_it", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) })).then((r: Response) => r.json() as Promise<Record<string, unknown>>)
const settle = (ms = 120) => new Promise(r => setTimeout(r, ms))

test("a fix_it past the wait answers under way, then says the result in the chat that asked", async () => {
  reset(); care.toolWaitForTest(10)
  const notes = world(60)
  const r = await call({ "x-50agents-chat": "chief-abc12345" })
  assert.equal(r.done, false); assert.match(String(r.next), /will show in this chat/)
  assert.equal(notes.length, 0, "nothing before the test ends")
  await settle()
  assert.equal(notes.length, 1)
  assert.equal(notes[0].chat, "chief-abc12345")
  assert.equal(notes[0].text, "Care fixed Lead logger: Uses the E-mail column. Tested, and it worked. You can undo it.")
  assert.equal(notes[0].link, `/agents/${ID}`)
})

test("no chat header, or one that is not Captain's: no later line, and Captain is not told one comes", async () => {
  reset(); care.toolWaitForTest(10)
  const notes = world(40)
  const r = await call({}, { name: "Lead logger", problem: "fails", chat: "chief-someoneelse1" })
  assert.doesNotMatch(String(r.next), /this chat/)
  reset()
  await call({ "x-50agents-chat": "agent-chat-1234567" })
  await settle()
  assert.deepEqual(notes, [], "the model's chat field and a non-Captain chat are never used")
})

test("a fix_it that ends inside the wait answers in full and posts no later line", async () => {
  reset(); care.toolWaitForTest(1000)
  const notes = world(5)
  const r = await call({ "x-50agents-chat": "chief-abc12345" })
  assert.equal(r.done, true); assert.equal(r.tested, true)
  await settle()
  assert.deepEqual(notes, [])
})

test("laterLine: not proven, nothing changed, and never past 300 characters", () => {
  const base = { ok: true, changed: true, agent: null, cause: "c", what: "Uses E-mail", say: "", link: "/agents/x", issue: 1 }
  assert.match(laterLine("X", { ...base, tested: false }).text, /^Care changed X: Uses E-mail\. Not proven yet/)
  assert.match(laterLine("X", { ...base, ok: false, changed: false, cause: "The app said no: 403." }).text, /^Care looked at X and changed nothing: The app said no: 403\.$/)
  assert.ok(laterLine("X".repeat(200), { ...base, changed: false, cause: "y ".repeat(400) }).text.length <= 300)
})
