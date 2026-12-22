// change_agent hands the kind the Captain chat that asked (automations round, 22 Nov): the kind gets { by, chat } in
// onChange, and that chat can list the versions it asked for. On a throwaway database with stand-ins.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "agents-change-chat-"))
let S: typeof import("./store"), K: typeof import("./kinds")
const seen: unknown[] = []

before(async () => {
  const { migrate } = await import("@/server/db")
  S = await import("./store"); K = await import("./kinds")
  migrate("agents", S.MIGRATIONS)
  ;(await import("./deps")).depsForTest({ memory: { setInstructions: async () => {}, instructions: async () => "", removeOwner: async () => {} } as never })
  K.registerKind({ kind: "test-ctx", word: "automation", face: "flow", faces: ["writer"], when: "test",
    async run() { return { status: "done", recap: "ok" } },
    async onChange(_b, _a, ctx) { seen.push(ctx) },
  })
})

test("a change from a Captain chat reaches the kind with that chat, and the chat lists it; one from elsewhere has no chat", async () => {
  const a = S.createAgent({ kind: "test-ctx", name: "Lead rows", face: "writer", job: "x", apps: [], wake: { type: "manual" }, build: [] })
  const n = await S.change(a.id, { name: "Lead rows to Slack" }, "chief", "Posts to Slack too", { chat: "chief-abc" })
  S.keepChangeChat(a.id, n, "chief-abc")
  assert.deepEqual(seen.at(-1), { by: "chief", chat: "chief-abc", version: n })
  const listed = S.changesOfChat("chief-abc")
  assert.equal(listed.length, 1)
  assert.equal(listed[0].version, n)
  assert.match(listed[0].what, /Posts to Slack too/)
  await S.change(a.id, { name: "Lead rows" }, "you", "Renamed")
  assert.deepEqual(seen.at(-1), { by: "you", chat: null, version: n + 1 })
  assert.equal(S.changesOfChat("chief-abc").length, 1)
  S.deleteAgent(a.id)
  assert.equal(S.changesOfChat("chief-abc").length, 0)
})

test("a kind folds its worked-out steps into the change's version: one version, Undo goes back before both", async () => {
  const a = S.createAgent({ kind: "test-ctx", name: "Rows", face: "writer", job: "x", apps: [], wake: { type: "manual" }, build: [] })
  await S.firstVersion(a, "chief")
  const n = await S.change(a.id, { name: "Rows to Slack" }, "you", "Post rows to Slack too")
  // later, the kind's re-plan lands: its new config goes in, folded into version n
  ;(await import("@/server/db")).db.prepare("UPDATE agents_agent SET config = ? WHERE id = ?").run(JSON.stringify({ steps: ["read", "post"] }), a.id)
  assert.equal(await S.amendVersion(a.id, n, "Steps changed: 2 steps"), n)
  const v = S.versionsOf(a.id)
  assert.equal(v.length, 2, "no second version")
  assert.match(v[0].what, /Post rows to Slack too\. Steps changed: 2 steps/)
  assert.match(String(await S.amendVersion(a.id, 1)), /not the latest/)
  await S.undo(a.id, n)
  assert.equal(S.getAgent(a.id)!.name, "Rows")
})

test("stage 2: an agent hears what changed in the business facts since its last run, never the first time", () => {
  assert.deepEqual(S.factChanges("agent-fc1", [{ path: "facts/ship", text: "Orders ship on Mondays." }]), [], "first run: nothing is new")
  const changes = S.factChanges("agent-fc1", [{ path: "facts/ship", text: "Orders ship on Wednesdays." }, { path: "facts/vip", text: "Ravi is our biggest customer." }])
  assert.deepEqual(changes, ["Changed: Orders ship on Wednesdays. (was: Orders ship on Mondays.)", "New: Ravi is our biggest customer."])
  assert.deepEqual(S.factChanges("agent-fc1", [{ path: "facts/vip", text: "Ravi is our biggest customer." }]), ["No longer true: Orders ship on Wednesdays."])
  assert.deepEqual(S.factChanges("agent-fc1", [{ path: "facts/vip", text: "Ravi is our biggest customer." }]), [], "said once")
})

test("stage 2: Learned lines are read as at most three lasting facts, none for none", async () => {
  const { learnedOf } = await import("./normal")
  assert.deepEqual(learnedOf("Learned: Ravi prefers replies before noon | Invoices go out on the 1st"), ["Ravi prefers replies before noon", "Invoices go out on the 1st"])
  assert.deepEqual(learnedOf("**Learned:** none"), [])
  assert.deepEqual(learnedOf(undefined), [])
  assert.equal(learnedOf("Learned: a fact one here | a fact two here | a fact three here | a fact four here").length, 3)
})

test("amendVersion can carry the kind's new config: saved on the agent and in the version, no second version", async () => {
  const a = S.createAgent({ kind: "test-ctx", name: "Rows2", face: "writer", job: "x", apps: [], wake: { type: "manual" }, build: [] })
  await S.firstVersion(a, "chief")
  const n = await S.change(a.id, { name: "Rows2 to Slack" }, "you", "Post to Slack too")
  assert.equal(await S.amendVersion(a.id, n, "Steps changed: 3 steps", { config: { steps: ["a", "b", "c"] } }), n)
  assert.deepEqual(S.getAgent(a.id)!.config, { steps: ["a", "b", "c"] })
  assert.deepEqual(S.versionsOf(a.id)[0].snapshot.config, { steps: ["a", "b", "c"] })
  assert.equal(S.versionsOf(a.id).length, 2)
})

test("stage 5: a run reports back like an employee, and stays quiet when nothing happened", async () => {
  const { outcomeWords } = await import("./normal")
  const base = { blocked: "", tell: "Drafted 2 replies.", waits: [] as { status: string; title: string }[], real: true, failed: false, recap: "Drafted 2 replies.", listRun: false }
  assert.equal(outcomeWords(base), "Done: Drafted 2 replies.")
  assert.equal(outcomeWords({ ...base, real: false }), "", "nothing done: quiet")
  assert.match(outcomeWords({ ...base, blocked: "connect Slack so I can post the count." }), /^I'm blocked: connect Slack/)
  assert.equal(outcomeWords({ ...base, blocked: "none" }), "Done: Drafted 2 replies.")
  assert.match(outcomeWords({ ...base, waits: [{ status: "needs", title: "Reply to Ravi" }] }), /^Waiting for your yes in Needs you: Reply to Ravi\./)
  assert.equal(outcomeWords({ ...base, listRun: true }), "", "its tasks are said one by one")
  assert.equal(outcomeWords({ ...base, tell: "none" }), "", "it read and found nothing: quiet")
})

test("stage 5 review: a run's chat post that repeats the last one is skipped", async () => {
  const { post } = await import("./normal")
  const a = S.createAgent({ kind: "test-ctx", name: "Poster", face: "writer", job: "x", apps: [], wake: { type: "manual" }, build: [] })
  assert.equal(post(a.id, "I'm blocked: connect Slack."), true)
  assert.equal(post(a.id, "I'm blocked: connect Slack."), false, "same as the last: skipped")
  assert.equal(post(a.id, "Done: posted the count."), true)
  assert.equal(S.messagesOf(a.id).length, 2)
})

test("stage 7: only an open AI agent plan can be tried first", async () => {
  const E = await import("./engine")
  assert.equal(E.tryDraft("draft-none"), "That plan is gone.")
  const auto = S.saveDraft("test-ctx", { name: "Auto", job: "x", steps: ["x"], apps: [], wake: { type: "manual" }, instructions: "x", asksFirst: [] }, null)
  assert.match(String(E.tryDraft(auto)), /Only an AI agent's plan/)
})

test("stage 7 review: one trial per plan every few minutes, a daily cap, and left-over trial agents swept at start", async () => {
  const E = await import("./engine"), { kv } = await import("@/server/db")
  const d1 = S.saveDraft("agent", { name: "Tryme", job: "x", steps: ["x"], apps: [], wake: { type: "manual" }, instructions: "x", asksFirst: [] }, null)
  kv.set("agents:trials", { day: new Date().toISOString().slice(0, 10), n: E.TRIALS_PER_DAY })
  assert.match(String(E.tryDraft(d1)), /trials today is the most/)
  kv.set("agents:trials", { day: "2000-01-01", n: 99 })
  const left = S.createAgent({ kind: "test-ctx", name: "Trial of x", face: "writer", job: "x", apps: [], wake: { type: "manual" }, build: [], app: "trial-draft-old" })
  await E.sweepTrials()
  assert.equal(S.getAgent(left.id), undefined)
})
