// A4 review (10 Dec): an AI agent's own chat (open to every member) changes what it asks before only for an Owner or
// an Admin; a Member's "stop asking me" leaves the rule and says why. The chat model is a stand-in for viaSocket's AI.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "agents-roles-chat-"))
process.env.VIASOCKET_ORG_ID ||= "test-org"; process.env.VIASOCKET_PROJECT_ID ||= "test-project"; process.env.VIASOCKET_EMBED_SECRET ||= "test-secret"
let S: typeof import("./store"), E: typeof import("./engine"), W: typeof import("@/server/workspace")
let answer = ""

before(async () => {
  const { migrate } = await import("@/server/db")
  S = await import("./store"); E = await import("./engine"); W = await import("@/server/workspace")
  migrate("agents", S.MIGRATIONS)
  ;(await import("./deps")).depsForTest({ memory: { setInstructions: async () => {}, instructions: async () => "Flag urgent emails.", context: async () => "", removeOwner: async () => {}, feedback: async () => {} } as never })
  const { viasocket } = await import("@/server/viasocket")
  const fake = { listConnections: async () => [], listFlows: async () => [], ai: {
    rtlayerToken: async () => { throw new Error("no channel") }, send: async () => ({ threadId: "t", messageId: "m1" }),
    history: async () => ({ messages: [{ role: "assistant", content: answer, messageId: "m1" }] }) } }
  ;(viasocket() as unknown as { user: () => unknown }).user = () => fake
})

const reply = JSON.stringify({ reply: "Done, I won't ask before sending to you.", change: { what: "Stops asking before sends", instructions: null, days: null, time: null, name: null, apps: null, ask_before: "none" } })
const ask = (role: "Admin" | "Member") => {
  const a = S.createAgent({ kind: "agent", name: `Chat rules ${role}`, face: "writer", job: "Flag urgent emails.", apps: [], wake: { type: "manual" }, config: { askBefore: ["sends"] }, build: [] })
  answer = reply
  return W.inWorkspace(W.legacy(), { id: `p-${role}`, name: "P", email: "p@example.com", role }, () => E.chat(S.getAgent(a.id)!, "Stop asking me before you send")).then(r => ({ a, r: r as { reply: string } }))
}

test("a Member's chat leaves what it asks before as it is and says only an Owner or an Admin can change it", async () => {
  const { a, r } = await ask("Member")
  assert.deepEqual(S.getAgent(a.id)!.config.askBefore, ["sends"])
  assert.match(r.reply, /only an Owner or an Admin can change it/)
})

test("an Admin's chat changes it, as before", async () => {
  const { a } = await ask("Admin")
  assert.deepEqual(S.getAgent(a.id)!.config.askBefore, [])
})
