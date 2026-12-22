// P189 (9 Dec, an internal user's AI agent): "Remove Slack" left Slack in its job and its build line, a change landed while
// the build was still writing, and Captain said "automation" while drafting an AI agent. On a throwaway database with
// stand-ins.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "agents-p189-"))
let A: typeof import("../server"), S: typeof import("./store"), K: typeof import("./kinds")

before(async () => {
  const { migrate } = await import("@/server/db")
  S = await import("./store"); K = await import("./kinds")
  migrate("agents", S.MIGRATIONS)
  ;(await import("./deps")).depsForTest({ memory: { setInstructions: async () => {}, instructions: async () => "", removeOwner: async () => {} } as never })
  A = await import("../server")
  K.registerKind({ kind: "test-p189", word: "automation", face: "flow", faces: ["writer"], when: "test", async run() { return { status: "done", recap: "ok" } } })
})

const hook = async (tool: string, body: unknown) => (await (await A.default.hooks!.request(`/${tool}`, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } })).json()) as { ok?: boolean; error?: string }
const JOB = "Reads customers in Google Sheets, emails each one and posts a summary in Slack"

test("app slugs read as words", () => {
  assert.equal(S.appWords(["google-sheets", "gmail", "slack"]), "Google Sheets, Gmail, Slack")
  assert.equal(S.appWords([]), "")
})

test("staleJob names a removed app the job still says, by its words or its slug, as a whole word", () => {
  assert.deepEqual(S.staleJob(JOB, ["google-sheets", "gmail", "slack"], ["google-sheets", "gmail"]), ["Slack"])
  assert.deepEqual(S.staleJob("Copies rows from google-sheets", ["google-sheets"], ["gmail"]), ["Google Sheets"])
  assert.deepEqual(S.staleJob(JOB, ["google-sheets", "gmail", "slack"], ["google-sheets", "gmail", "slack"]), [], "nothing removed")
  assert.deepEqual(S.staleJob("Emails each customer", ["gmail", "slack"], ["gmail"]), [], "the job never named it")
  assert.deepEqual(S.staleJob("Posts to Slackbot users", ["slack"], []), [], "a longer word is not the app")
})

test("jobWithout drops the clauses that name the removed app, and keeps the line when every clause names it", () => {
  assert.equal(S.jobWithout(JOB, ["Slack"]), "Reads customers in Google Sheets, emails each one")
  assert.equal(S.jobWithout("Posts a summary in Slack and reads customers in Google Sheets", ["Slack"]), "Reads customers in Google Sheets")
  assert.equal(S.jobWithout("Posts a daily summary in Slack", ["Slack"]), null, "nothing left: the old line stays")
  assert.equal(S.jobWithout("Emails each customer", ["Slack"]), null, "nothing named: unchanged")
})

test("A7: jobWithout cuts only the removed app's own words when it sits in a list with others", () => {
  assert.equal(S.jobWithout("Posts Slack and Gmail digests", ["Slack"]), "Posts Gmail digests")
  assert.equal(S.jobWithout("Posts Gmail and Slack digests", ["Slack"]), "Posts Gmail digests")
  assert.equal(S.jobWithout("Posts Slack, Gmail and Google Sheets digests", ["Slack"]), "Posts Gmail and Google Sheets digests")
  assert.equal(S.jobWithout("Posts Gmail, Slack and Google Sheets digests", ["Slack"]), "Posts Gmail and Google Sheets digests")
  assert.equal(S.jobWithout("Reads Google Sheets and Slack, then emails each one", ["Slack"]), "Reads Google Sheets, then emails each one")
  assert.equal(S.jobWithout("Posts Slack and posts Gmail digests", ["Slack"]), "Posts Gmail digests", "a lowercase word after and starts a new clause: that clause goes")
  assert.equal(S.jobWithout("Posts digests to Slack and Gmail", ["Slack"]), "Posts digests to Gmail")
  assert.equal(S.jobWithout("Posts Slack and Gmail digests", ["Google Sheets"]), null, "not named: unchanged")
  assert.equal(S.jobWithout("Posts Slack digests", ["Slack"]), null, "nothing left: the old line stays")
})

test("buildBusy: writing is busy; parked on a Connect or a failed step takes changes; live is never busy", () => {
  const step = (state: string) => ({ key: "apps", label: "Checking Slack", state }) as never
  assert.equal(S.buildBusy({ status: "building", build: [step("done"), step("doing")] }), true)
  assert.equal(S.buildBusy({ status: "building", build: [step("done"), step("needs")] }), false)
  assert.equal(S.buildBusy({ status: "building", build: [step("failed")] }), false)
  assert.equal(S.buildBusy({ status: "live", build: [step("done")] }), false)
  assert.equal(S.buildBusy({ status: "building", build: [] }), false, "no build steps: nothing is writing")
  assert.equal(S.buildBusy({ status: "building", build: [step("done"), step("todo")] }), true)
})

test("a change of apps rewrites the build's Checking line, and Undo brings the old line back", async () => {
  const a = S.createAgent({ kind: "test-p189", name: "Customer outreach", face: "writer", job: JOB, apps: ["google-sheets", "gmail", "slack"], wake: { type: "manual" }, config: {},
    build: [{ key: "apps", label: "Checking Google Sheets, Gmail, Slack", state: "done" }] as never })
  await S.firstVersion(a, "chief")
  const n = await S.change(a.id, { apps: ["google-sheets", "gmail"], job: S.jobWithout(JOB, ["Slack"])! }, "chief", "Removed Slack")
  let b = S.getAgent(a.id)!
  assert.equal(b.build.find(s => s.key === "apps")!.label, "Checking Google Sheets, Gmail")
  assert.equal(b.job, "Reads customers in Google Sheets, emails each one")
  await S.undo(a.id, n)
  b = S.getAgent(a.id)!
  assert.equal(b.build.find(s => s.key === "apps")!.label, "Checking Google Sheets, Gmail, Slack")
  assert.equal(b.job, JOB)
})

test("amendVersion carries a kind's new apps and job into the same version", async () => {
  const a = S.createAgent({ kind: "test-p189", name: "Rows to Slack", face: "writer", job: "Copies new rows from Google Sheets and posts each in Slack", apps: ["google-sheets", "slack"], wake: { type: "manual" }, config: {},
    build: [{ key: "apps", label: "Checking Google Sheets, Slack", state: "done" }] as never })
  await S.firstVersion(a, "chief")
  const n = await S.change(a.id, { instructions: "Email me instead of Slack" }, "you", "Email instead of Slack")
  assert.equal(await S.amendVersion(a.id, n, "Steps changed: emails you", { config: { steps: ["read", "email"] }, apps: ["google-sheets", "gmail"], job: "Copies new rows from Google Sheets and emails each to you" }), n)
  const b = S.getAgent(a.id)!
  assert.deepEqual(b.apps, ["google-sheets", "gmail"])
  assert.equal(b.job, "Copies new rows from Google Sheets and emails each to you")
  assert.equal(b.build.find(s => s.key === "apps")!.label, "Checking Google Sheets, Gmail")
  assert.equal(S.versionsOf(a.id).length, 2, "folded into the change's version")
  assert.deepEqual(S.versionsOf(a.id)[0].snapshot.apps, ["google-sheets", "gmail"])
  const c = await S.amendVersion(a.id, n, undefined, { apps: [] })
  assert.equal(c, n)
  assert.deepEqual(S.getAgent(a.id)!.apps, ["google-sheets", "gmail"], "an empty list is no change")
})

test("change_agent refuses while the build is writing, and takes a change while it waits on a Connect", async () => {
  const a = S.createAgent({ kind: "test-p189", name: "Test p189 busy", face: "writer", job: "x", apps: [], wake: { type: "manual" }, config: {},
    build: [{ key: "apps", label: "Checking", state: "doing" }] as never })
  const r = await hook("change_agent", { agent: a.id, name: "Test p189 renamed" })
  assert.match(String(r.error), /still being built/)
  assert.equal(S.getAgent(a.id)!.name, "Test p189 busy")
  S.setBuild(a.id, [{ key: "apps", label: "Checking", state: "needs" }] as never)
  const ok = await hook("change_agent", { agent: a.id, name: "Test p189 renamed" })
  assert.equal(ok.error, undefined)
  assert.equal(S.getAgent(a.id)!.name, "Test p189 renamed")
})

test("draft_agent refuses a kind other than the one Captain told the person", async () => {
  const r = await hook("draft_agent", { kind: "agent", said_kind: "automation", name: "Customer outreach", job: "Reads customers in Google Sheets", apps: ["google-sheets"], steps: ["read"], instructions: "Read the list" })
  assert.equal(r.ok, false)
  assert.match(String(r.error), /You told the person this would be a/)
  assert.match(String(r.error), /said_kind "agent"/)
})
