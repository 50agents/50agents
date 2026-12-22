// A real run (Run now, Care's test run) never pushes viaSocket's sample event through real steps (live tests, 21 Nov:
// a sample HubSpot contact went into a real sheet). The flow is started only with a real event kept from planning.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { describe, it } from "node:test"
import assert from "node:assert/strict"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "samples-"))
process.env.WORKSPACE_ID ??= "ws-test-samples"
const { runBodyFor } = await import("./run")
const { isSampleEvent } = await import("./shape")

const start = { type: "event", app: "hubspot", event: "New_Contact", inputs: {}, say: "When a new contact is created" } as const
const sample = { properties: { firstname: "Brian Halligan (Sample Contact)", email: "bh@hubspot.com" } }
const marked = { viasocketHelp: "This data is only sample of an original data", payload: { name: "x" } }
const real = { properties: { firstname: "Asha", email: "asha@shop.in" } }

describe("a real run never starts on a sample event", () => {
  it("nothing kept: nothing is started, it waits for a real one", () => {
    const got = runBodyFor(start, {})
    assert.ok("wait" in got)
    if ("wait" in got) { assert.equal(got.wait.status, "done"); assert.match(got.wait.recap, /No real one has come in yet/); assert.equal(got.wait.real, false, "no real work: never a first run") }
  })
  it("a sample (marked, or saying sample) runs, marked as a sample (tell the person it was a test entry)", () => {
    for (const kept of [sample, marked]) assert.deepEqual(runBodyFor(start, { "hubspot:New_Contact": kept }), { body: kept, sample: true })
  })
  it("a run on a sample says so, and where it may have left a test entry to delete (asking first)", async () => {
    const { sampleSaid } = await import("./run")
    const plan = { starts: [start], title: { fixed: "x" }, steps: [{ name: "row", type: "action", say: "Add a row to your sheet", app: "google-sheets", action: "Add_Row", fields: {} }, { name: "mail", type: "action", say: "Email Raj", app: "gmail", action: "Send_Email", fields: {}, asks: true }] } as never
    const r = sampleSaid({ status: "done", recap: "Done: added the row." }, plan)
    assert.match(r.recap, /^Tried with a sample from viaSocket.*Add a row to your sheet.*test entry you can delete, or ask Captain to delete it \(it asks you first\)\. Done: added the row\.$/)
    assert.ok(!r.recap.includes("Email Raj"), "a send that asks first left nothing")
    assert.equal(r.real, false, "a run on a sample is no real work")
    // an address in a step's words keeps its dots (round, 21 Nov: "sam@acmecom")
    const mail = { ...(plan as object), steps: [{ name: "m", type: "action", say: "Email sam@acme.com the summary.", app: "gmail", action: "Send_Email", fields: {} }] } as never
    assert.match(sampleSaid({ status: "done", recap: "Done." }, mail).recap, /Email sam@acme\.com the summary\)/)
    // an email to the person is a test it sent, never "a test entry you can delete" (round rerun, 22 Nov)
    assert.match(sampleSaid({ status: "done", recap: "Done." }, mail).recap, /^Tried with a sample from viaSocket, since no real one has come in yet: what it sent you \(Email sam@acme\.com the summary\) is a test\. Done\.$/)
  })
  it("a real event kept from planning is what the run starts on", () => {
    assert.deepEqual(runBodyFor(start, { "hubspot:New_Contact": real }), { body: real })
  })
  it("a schedule or a call starts as before", () => {
    assert.deepEqual(runBodyFor({ type: "schedule", say: "Every Monday" }, {}), { body: {} })
  })
  it("samples are recognised for any app, real events are not", () => {
    assert.equal(isSampleEvent({ note: "This is a sample payload" }), true)
    assert.equal(isSampleEvent(real), false)
  })
})

describe("the operator's list of automations that ran on a sample (P71)", async () => {
  const { migrate, db } = await import("@/server/db")
  const { MIGRATIONS } = await import("./store")
  migrate("automations", MIGRATIONS)
  const S = await import("./store")
  it("lists each automation with its count and dates, never the content", () => {
    const put = (hit: string, agent: string, at: string, steps: string) => db.prepare("INSERT INTO automations_runlog (hit, run, agent, at, steps, credits) VALUES (?, 1, ?, ?, ?, 0)").run(hit, agent, at, steps)
    put("h1", "agent-a", "2026-11-21T06:00:00Z", JSON.stringify([{ got: { firstname: "Brian Halligan (Sample Contact)" } }]))
    put("h2", "agent-a", "2026-11-21T07:00:00Z", JSON.stringify([{ got: { viasocketHelp: "only sample" } }]))
    put("h3", "agent-b", "2026-11-21T08:00:00Z", JSON.stringify([{ got: { subject: "Invoice 42" } }]))
    const rows = S.sampleRuns().map(r => ({ ...r }))
    assert.deepEqual(rows, [{ agent: "agent-a", runs: 2, first: "2026-11-21T06:00:00Z", last: "2026-11-21T07:00:00Z" }])
    assert.ok(!JSON.stringify(rows).includes("Brian"), "no content")
  })
  it("sees a run that started on a sample even when its log holds no values (an event straight into a write)", () => {
    S.saveRunLog("h9", 2, "agent-c", "2026-11-21T09:00:00Z", [{ key: "row", did: "ran", ms: 1, credits: 0 }], 0, true)
    assert.ok(S.sampleRuns().some(r => r.agent === "agent-c" && r.runs === 1))
  })

})

describe("Make it live never says live while viaSocket refused (task 6)", async () => {
  const { setFlows } = await import("./run")
  const S = await import("./store")
  const a = { id: "agent-live", name: "x", job: "x", face: "flow", apps: [], createdAt: "", wake: { type: "event" }, config: {} }
  S.setFlow(a.id, 0, "scriLIVE")
  it("one refusal is tried again; two are answered in viaSocket's words", async () => {
    let n = 0
    let off = 0
    const flaky = { enableFlow: async () => { if (++n === 1) throw new Error("busy"); return { id: "x", status: "1" } }, disableFlow: async () => { off++; return { id: "x", status: "2" } } } as never
    assert.deepEqual(await setFlows(a, "live", flaky), [])
    assert.equal(off, 0)
    const no = { enableFlow: async () => { throw new Error("Trigger Subscribe Failed") }, disableFlow: async () => { off++; return { id: "x", status: "2" } } } as never
    assert.deepEqual(await setFlows(a, "live", no), ["Trigger Subscribe Failed"])
    assert.equal(off, 1, "a refusal leaves no flow of it on")
  })
})

describe("the plan shows only what a person reads (task 5)", async () => {
  const { forPerson, words } = await import("./track")
  it("never ids, yes or no settings, an app's own switches or placeholders", () => {
    for (const [k, v] of [["user", "U0CJSABDQR4"], ["custom_icon", "false"], ["isScheduledMessage", "no"], ["column_key", "true"], ["channel", "PICK"], ["bot_name", "Trello alerts"], ["hs_object_id", "314230072026"]] as const) assert.equal(forPerson(k, v), false, `${k}: ${v}`)
    for (const [k, v] of [["subject", "New deal: Acme"], ["amount", "₹1,450"], ["message", "Hi Raj, your order shipped"]] as const) assert.equal(forPerson(k, v), true, `${k}: ${v}`)
    assert.equal(words("body_plain"), "text")
  })
})
