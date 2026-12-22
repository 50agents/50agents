// P99 (24 Nov): a chat change whose instructions name an app the agent lacks is not saved: it becomes a hand-off to
// Captain. The chat model is a stand-in for viaSocket's AI (answers through the thread's history); nothing is sent out.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "agents-p99-"))
process.env.VIASOCKET_ORG_ID ||= "test-org"; process.env.VIASOCKET_PROJECT_ID ||= "test-project"; process.env.VIASOCKET_EMBED_SECRET ||= "test-secret"
let S: typeof import("./store"), E: typeof import("./engine")
let answer = "", sent = 0

before(async () => {
  const { db, migrate } = await import("@/server/db")
  S = await import("./store"); E = await import("./engine")
  const conn = await import("@/features/connections/server")
  migrate("agents", S.MIGRATIONS); migrate("connections", conn.default.migrations!)
  const add = (slug: string, app: string) => db.prepare("INSERT INTO connections_link (auth_id, slug, service_id, app, script_id, status, connected_at) VALUES (?, ?, ?, ?, ?, 'ok', ?)").run(`NoAuth:${slug}`, slug, `svc-${slug}`, app, `script-${slug}`, new Date().toISOString())
  add("gmail", "Gmail"); add("slack", "Slack")
  ;(await import("./deps")).depsForTest({ memory: { setInstructions: async () => {}, instructions: async () => "Flag urgent emails.", context: async () => "", removeOwner: async () => {}, feedback: async () => {} } as never })
  // viaSocket stand-in: no connections listed (NoAuth rows stay ok), no live channel, the answer found in the thread's history
  const { viasocket } = await import("@/server/viasocket")
  const fake = { listConnections: async () => [], listFlows: async () => [], ai: {
    rtlayerToken: async () => { throw new Error("no channel") }, send: async () => { sent++; return { threadId: "t", messageId: "m1" } },
    history: async () => ({ messages: [{ role: "assistant", content: answer, messageId: "m1" }] }) } }
  ;(viasocket() as unknown as { user: () => unknown }).user = () => fake
})

const agent = () => S.createAgent({ kind: "agent", name: "Mail triage", face: "writer", job: "Flag urgent emails.", apps: ["gmail"], wake: { type: "manual" }, config: {}, build: [] })
const reply = (change: object, extra: object = {}) => JSON.stringify({ reply: "Done. I will DM you on Slack too.", change: { what: "Also DM on Slack", instructions: null, days: null, time: null, name: null, apps: null, ...change }, ...extra })
const ask = async (a: ReturnType<typeof agent>, text: string, json: string) => { answer = json; return E.chat(S.getAgent(a.id)!, text) }

test("P99: Slack in the new instructions, Gmail only: no version, it says what it lacks, and the hand-off is set", async () => {
  const a = agent(), msg = "Also DM me on Slack when an email looks urgent"
  const r = await ask(a, msg, reply({ instructions: "Flag urgent emails. DM the person on Slack when one looks urgent." })) as { reply: string; version: number | null; handoff?: string }
  assert.equal(r.version, null)
  assert.equal(S.versionsOf(a.id).length, 0, "no new version")
  assert.equal(S.getAgent(a.id)!.apps.join(), "gmail")
  assert.match(r.reply, /needs Slack, which I don't have/); assert.match(r.reply, /Asking Captain/); assert.doesNotMatch(r.reply, /Done/)
  assert.equal(r.handoff, `Give Mail triage Slack so it can: ${msg}`)
  const said = S.messagesOf(a.id).filter(m => m.role === "agent").at(-1)!
  assert.equal(said.handoff, r.handoff)
})

test("P99: the same change adding Slack to its apps (connected) is saved as before", async () => {
  const a = agent()
  const r = await ask(a, "Also DM me on Slack when an email looks urgent", reply({ instructions: "Flag urgent emails. DM the person on Slack when one looks urgent.", apps: ["gmail", "slack"] }, { reply: "Done." })) as { version: number | null; handoff?: string }
  assert.ok(r.version, "a version")
  assert.equal(r.handoff, undefined)
  assert.deepEqual(S.getAgent(a.id)!.apps, ["gmail", "slack"])
})
