// Slice 1d-2 items 5 and 6: "Change something" before Build it changes the draft (a new version, checked, traced), and a source whose read
// needs a sheet, tab or channel picked first asks it, then reads 5 rows with the pick. The model and the reads are stubbed; nothing here
// touches viaSocket or spends a credit.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "apps-1d2b-"))
let S: typeof import("./store"), Apps: typeof import("../server"), AI: typeof import("./ai"), R: typeof import("./reads"), T: typeof import("./trace")
let B: typeof import("../build"), Rec: typeof import("../recipes"), N: typeof import("./appnames"), Core: typeof import("@/server/ai")
type Api = { request: (u: string, init?: RequestInit) => Response | Promise<Response> }
const api = () => Apps.default.api as Api
const post = (u: string, body: unknown) => api().request(u, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })

before(async () => {
  const { migrate } = await import("@/server/db")
  migrate("agents", (await import("@/features/agents/server/store")).MIGRATIONS)
  ;(await import("@/features/agents/server/deps")).depsForTest({})
  S = await import("./store"); migrate("apps", S.MIGRATIONS)
  Apps = await import("../server"); AI = await import("./ai"); R = await import("./reads"); T = await import("./trace")
  B = await import("../build"); Rec = await import("../recipes"); N = await import("./appnames"); Core = await import("@/server/ai")
  N.catalogDeps.lookUp = async () => true // never the network
  await new Promise(r => setTimeout(r, 100)) // the price list loads
})

const WORDS = "also keep the customer's phone number, Ms Okonkwo-Private"
/** A planned build: its session, and its open plan (the invoices recipe). */
const planned = (extra: Partial<import("../build").Session> = {}) => {
  const id = S.newBuildId()
  const draft = S.saveDraft({ name: "Invoices", job: "Chase unpaid invoices.", ask: "chase my unpaid invoices", spec: structuredClone(Rec.recipeOf("invoices")!.spec), chat: null })
  S.setDraftChanges(draft, [{ what: "Added Fee to Invoices", because: "usual" }])
  S.saveBuild({ id, chat: null, recipe: "invoices", name: "Invoices", ask: "chase my unpaid invoices", facts: [], draft, status: "planned", note: null, ...extra })
  return { id, draft }
}
/** The app's chat, as the model would answer it. */
const chatSays = (out: { ops?: unknown[]; reply?: string }, seen: { message?: string; draft?: boolean }[] = []) => {
  Apps.chatDeps.chatApp = (async (_app: unknown, message: string, _retry: unknown, o: { draft?: boolean; tr?: import("./trace").Tracer }) => {
    seen.push({ message, draft: o.draft })
    o.tr?.turn("Change the plan", 2.5, { usage: { input_tokens: 900, output_tokens: 80, cost: 0.003 } })
    return { reply: out.reply ?? "Done.", what: "Added Phone", ops: out.ops ?? [], missing: null, problem: null }
  }) as unknown as typeof AI.chatApp
  return seen
}
const addPhone = { op: "add_field", list: "invoices", label: "Phone", type: "phone" }
const bad = { op: "remove_field", list: "invoices", field: "zzz" } // no such field: apply() says so in words

// ---- item 5: change something before Build it ----

test("a change before Build it makes a new draft version, the blueprint redraws from it, and Build it builds the latest", async () => {
  const { id, draft } = planned()
  const seen = chatSays({ ops: [addPhone] })
  const r = await Apps.changeDraft(draft, WORDS)
  assert.equal(r.ok, true)
  if (!r.ok) return
  assert.notEqual(r.draft, draft)
  assert.equal(seen[0].draft, true) // the app chat's own path, told it is still a plan
  assert.ok(seen[0].message!.includes("Okonkwo")) // their words reach the model
  assert.ok(S.getDraft(r.draft)!.spec.lists[0].fields.some(f => f.label === "Phone")) // the new version has it
  assert.ok(!S.getDraft(draft)!.spec.lists[0].fields.some(f => f.label === "Phone")) // the old one is untouched, and replaced
  assert.equal(S.getDraft(draft)!.status, "dropped")
  assert.equal(S.getDraft(r.draft)!.status, "open")
  assert.equal(S.getBuild(id)!.draft, r.draft) // the build card draws the plan from this
  assert.deepEqual(S.draftChanges(r.draft).map(c => c.what), ["Added Fee to Invoices", ...r.did]) // what it changed joins the list
  // Build it builds the latest: the card builds the plan its session points at; the older plan is refused (before anything is made)
  assert.equal((await post(`/drafts/${draft}/build`, { name: "Old plan app" })).status, 409)
  const shown = await (await api().request(`/drafts/${r.draft}`)).json() as { status: string; spec: import("../spec").AppSpec }
  assert.equal(shown.status, "open")
  assert.ok(shown.spec.lists[0].fields.some(f => f.label === "Phone"))
  assert.equal(S.getBuild(id)!.draft, r.draft) // what the card's poll reads (the route also asks viaSocket which apps are connected, so it is not called here)
  assert.ok(S.draftChanges(r.draft).some(c => /Phone/.test(c.what)))
  // a second change builds on the latest version, not the first
  chatSays({ ops: [{ op: "add_field", list: "invoices", label: "Notes two", type: "long" }] })
  const r2 = await Apps.changeDraft(r.draft, "and a second notes box")
  assert.equal(r2.ok, true)
  if (r2.ok) { const f = S.getDraft(r2.draft)!.spec.lists[0].fields.map(x => x.label); assert.ok(f.includes("Phone") && f.includes("Notes two")); assert.equal(S.getBuild(id)!.draft, r2.draft) }
})

test("a change that fails a check gets one fix round with the failure said back, traced, and never a second", async () => {
  const { id, draft } = planned()
  const sent: (string | undefined)[] = []
  let n = 0
  Apps.chatDeps.chatApp = (async (_a: unknown, _m: string, retry: string | undefined, o: { tr?: import("./trace").Tracer }) => {
    sent.push(retry); n++
    o.tr?.turn("Change the plan", 1, { usage: { input_tokens: 10, output_tokens: 5, cost: 0.001 } })
    return { reply: "ok", what: "x", ops: n === 1 ? [bad] : [addPhone], missing: null, problem: null }
  }) as unknown as typeof AI.chatApp
  const r = await Apps.changeDraft(draft, "add a phone")
  assert.equal(r.ok, true)
  assert.equal(sent.length, 2)
  assert.equal(sent[0], undefined)
  assert.match(sent[1]!, /No field "zzz"/) // the failure goes back once
  assert.equal(S.traceOf(id).filter(x => x.kind === "turn" && x.what === "Change the plan").length, 2) // each round is a traced turn
  // two bad answers in a row: the third call is never made, and the draft stays
  const two = planned(); n = -10; sent.length = 0
  Apps.chatDeps.chatApp = (async (_a: unknown, _m: string, retry: string | undefined) => { sent.push(retry); return { reply: "ok", what: "x", ops: [bad], missing: null, problem: null } }) as unknown as typeof AI.chatApp
  const f = await Apps.changeDraft(two.draft, "x")
  assert.equal(f.ok, false)
  assert.equal(sent.length, 2)
  assert.equal(S.getBuild(two.id)!.draft, two.draft)
})

test("each change is a traced turn, and the trace holds none of their words", async () => {
  const { id, draft } = planned()
  chatSays({ ops: [addPhone] })
  const r = await Apps.changeDraft(draft, WORDS)
  assert.equal(r.ok, true)
  const rows = S.traceOf(id)
  assert.ok(rows.some(x => x.kind === "turn" && x.what === "Change the plan" && x.tokensOut === 80 && x.seconds === 2.5 && (x.credits ?? 0) > 0))
  assert.ok(rows.some(x => x.kind === "check" && x.what === "Change: parts check" && x.ok))
  assert.ok(rows.some(x => x.kind === "step" && x.what === "Change to the plan"))
  const all = JSON.stringify(rows)
  assert.ok(!all.includes("Okonkwo") && !all.includes("phone number")) // no person's data in the trace
  assert.doesNotMatch(T.planLine(rows)!, /credit/i) // D344: no credit view on the card; the trace keeps them // the plan card's line counts it
})

test("a change that fails the checks says so in plain words and keeps the draft as it was", async () => {
  const { id, draft } = planned()
  const before = JSON.stringify(S.getDraft(draft))
  chatSays({ ops: [bad] })
  const r = await Apps.changeDraft(draft, "remove the zzz field")
  assert.equal(r.ok, false)
  if (r.ok) return
  assert.match(r.said, /does not fit/)
  assert.match(r.said, /No field "zzz"/)
  assert.match(r.said, /The plan is as it was\.$/)
  assert.ok(!/—/.test(r.said))
  assert.equal(JSON.stringify(S.getDraft(draft)), before) // not a byte of the draft moved
  assert.equal(S.getBuild(id)!.draft, draft) // and no new version
  assert.equal(S.getDraft(draft)!.status, "open")
  // a change the app's chat cannot make, and one it only talks about, also leave it
  chatSays({ ops: [], reply: "A map is not something an app can show yet." })
  const none = await Apps.changeDraft(draft, "add a map")
  assert.equal(none.ok, false)
  if (!none.ok) assert.match(none.said, /A map is not something/)
  Apps.chatDeps.chatApp = (async () => { throw new Error("The model is down: secret detail") }) as unknown as typeof AI.chatApp
  const down = await Apps.changeDraft(draft, "x")
  assert.equal(down.ok, false)
  if (!down.ok) { assert.match(down.said, /as it was/); assert.ok(!down.said.includes("secret detail")) }
  assert.equal(JSON.stringify(S.getDraft(draft)), before)
  // over the route, as the card sends it
  chatSays({ ops: [bad] })
  const res = await (await post(`/drafts/${draft}/change`, { words: "remove the zzz field" })).json() as { ok: boolean; said: string }
  assert.equal(res.ok, false)
  assert.match(res.said, /as it was/)
})

test("the question after 3 failed rounds is answered by their words, as a change to the draft", async () => {
  // the plan failed 3 rounds: the recipe as it is, one plain question on the card
  const stub = (async () => JSON.stringify({ recipe: "invoices", name: "Invoices", job: "x", ops: [{ op: "remove_field", args: ["invoices", "zzz"], because: "" }] })) as unknown as typeof AI.askDeps.askAI
  AI.askDeps.askAI = stub
  const p = await AI.planApp("chase my unpaid invoices", "invoices")
  assert.equal(p.asked, true)
  const question = p.notes[0]
  assert.match(question, /build it without that part, or would you say it another way\?/)
  const { id, draft } = planned({ asked: question, note: `${question} Orders: skipped for now.` })
  chatSays({ ops: [addPhone] })
  const r = await Apps.changeDraft(draft, "say it another way: just keep their phone")
  assert.equal(r.ok, true)
  const s = S.getBuild(id)!
  assert.equal(s.asked, undefined)
  assert.equal(s.note, "Orders: skipped for now.") // the question is answered and comes off; the rest of the note stays
  assert.equal(S.getBuild(id)!.draft !== draft, true)
  // a failing answer keeps the question where it was
  const q2 = planned({ asked: question, note: question })
  chatSays({ ops: [bad] })
  assert.equal((await Apps.changeDraft(q2.draft, "again")).ok, false)
  assert.equal(S.getBuild(q2.id)!.note, question)
})

// ---- item 6: which sheet ----

const sheets = { name: "Orders sheet", kind: "app" as const, app: { name: "Google Sheets", slug: "google-sheets", signIn: true }, how: "Comes in from Google Sheets" }
/** Google Sheets: reading rows needs a spreadsheet, then a tab of it, both from the person's account. */
const sheetSide = (log: { inputs?: Record<string, unknown>[] } = {}): import("./reads").Side => ({
  appInfo: async () => ({ slug: "google-sheets", authType: "Auth2.0", serviceId: "svc", name: "Google Sheets", actions: [{ key: "list_rows", name: "Get rows", description: "", actionId: "a1", version: "v1", type: "action" as const }] }),
  fieldsOf: async () => [
    { key: "spreadsheet", label: "Spreadsheet", type: "string", required: true, fromAccount: true },
    { key: "tab", label: "Tab", type: "string", required: true, fromAccount: true, needs: ["spreadsheet"] },
    { key: "limit", type: "number" },
  ] as never,
  runner: () => async (_app, _action, inputs) => {
    log.inputs?.push(structuredClone(inputs))
    return { rows: Array.from({ length: 12 }, (_, i) => ({ name: `Order ${i}`, status: i % 2 ? "Chasing" : "Paid" })) }
  },
  fewer: (inputs, n) => { inputs.limit = n },
  withDefaults: (_k, _s, input) => ({ input, applied: [] }),
  compact: x => x,
  listsThings: k => /^(search|list|get)/.test(k),
  forPerson: () => true,
  dateWords: s => s,
})

test("a source whose read needs a sheet and a tab says it could not read yet and what to pick; nothing is read", async () => {
  const log = { inputs: [] as Record<string, unknown>[] }
  R.readDeps.side = async () => sheetSide(log)
  const id = S.newBuildId(); S.saveBuild({ id, chat: null, recipe: "invoices", name: "", ask: "x", facts: [], draft: null, status: "understanding", note: null })
  const got = await R.readSources([sheets], { connected: ["google-sheets"], tr: T.tracer(id) })
  assert.equal(got[0].ok, false)
  assert.match(got[0].words, /^Could not read Orders sheet: it needs Spreadsheet and Tab first/)
  assert.deepEqual(got[0].ask?.fields.map(f => f.key), ["spreadsheet", "tab"])
  assert.deepEqual(got[0].ask?.fields[1].needs, ["spreadsheet"]) // the tab waits on the spreadsheet
  assert.equal(got[0].ask?.action, "list_rows")
  assert.equal(log.inputs.length, 0)
  const row = S.traceOf(id).find(r => r.kind === "read")!
  assert.equal(row.words, "needs a pick") // 1d-1's error class
})

/** A build with every question answered and its source named, ready to plan; the model is stubbed and records what the plan saw. */
const ready = (sources = [sheets]) => {
  const id = S.newBuildId()
  const base = { id, chat: null, recipe: "invoices", name: "Invoices", ask: "chase my unpaid invoices", facts: [], draft: null, status: "understanding" as const, note: null, sources }
  S.saveBuild(B.merge(base, { usual: true, tapped: true }))
  return id
}
const stubPlan = (seen: { samples?: import("../wiring").Sample[]; calls: number }) => {
  Apps.planDeps.planApp = (async (_w: string, _h: unknown, _f: unknown, _ids: unknown, _src: unknown, ctx: { samples?: import("../wiring").Sample[] }) => {
    seen.calls++; seen.samples = ctx.samples
    return { name: "Invoices", job: "x", spec: structuredClone(Rec.recipeOf("invoices")!.spec), notes: [], gaps: [], changes: [] }
  }) as unknown as typeof Apps.planDeps.planApp
}
const until = async (f: () => boolean) => { for (let i = 0; i < 100 && !f(); i++) await new Promise(r => setTimeout(r, 20)) }

test("a connected source that needs a pick: the plan waits for it, the pick is kept, and the plan sees the real columns (5 rows)", async () => {
  const log = { inputs: [] as Record<string, unknown>[] }
  R.readDeps.side = async () => sheetSide(log)
  Apps.primeConnected(["google-sheets"])
  const seen = { calls: 0 } as { samples?: import("../wiring").Sample[]; calls: number }
  stubPlan(seen)
  const id = ready()
  assert.equal(B.openSlots(S.getBuild(id)!).length, 0)
  await Apps.ensurePlan(id)
  let s = S.getBuild(id)!
  assert.equal(s.draft, null) // waiting for the pick, not planned
  assert.equal(seen.calls, 0)
  assert.deepEqual(s.asks!.map(a => a.source), ["Orders sheet"])
  assert.match(S.traceOf(id).find(r => r.kind === "read")!.words!, /needs a pick/)
  // a pick that is not asked for is refused
  assert.equal((await post(`/builds/${id}/pick`, { source: "Orders sheet", field: "colour", value: "red" })).status, 400)
  assert.equal((await post(`/builds/${id}/pick`, { source: "Nothing", field: "tab", value: "x" })).status, 400)
  // the spreadsheet is picked: the tab is still open, so still no plan and no read
  await post(`/builds/${id}/pick`, { source: "Orders sheet", field: "spreadsheet", value: "sheet-1", label: "Cake orders 2026" })
  assert.equal(S.getBuild(id)!.picks!["google-sheets"].values.spreadsheet.label, "Cake orders 2026") // kept on the session
  await new Promise(r => setTimeout(r, 100))
  assert.equal(seen.calls, 0); assert.equal(log.inputs.length, 0)
  // the last pick starts the plan: the read runs with the picks, 5 rows, then the plan sees them
  await post(`/builds/${id}/pick`, { source: "Orders sheet", field: "tab", value: "Sheet1", label: "Sheet1" })
  await until(() => !!S.getBuild(id)!.draft)
  s = S.getBuild(id)!
  assert.ok(s.draft)
  assert.equal(log.inputs.length, 1)
  assert.equal(log.inputs[0].spreadsheet, "sheet-1"); assert.equal(log.inputs[0].tab, "Sheet1"); assert.equal(log.inputs[0].limit, 5)
  assert.equal(seen.calls, 1)
  assert.equal(seen.samples![0].ok, true); assert.equal(seen.samples![0].rows.length, 5)
  assert.equal(s.asks, undefined)
  assert.ok(s.facts.some(f => f.from === "evidence" && /^Columns in Orders sheet: /.test(f.text)))
  assert.ok(/Read 5 rows from Orders sheet/.test(T.planLine(S.traceOf(id))!))
  assert.ok(!JSON.stringify(S.traceOf(id)).includes("Cake orders 2026") && !JSON.stringify(S.traceOf(id)).includes("sheet-1")) // never a pick or a value in the trace
  // changing the spreadsheet drops the tab picked from it
  S.saveBuild({ ...s, asks: [{ source: "Orders sheet", app: "google-sheets", action: "list_rows", words: "x", fields: [{ key: "spreadsheet", label: "Spreadsheet", needs: [] }, { key: "tab", label: "Tab", needs: ["spreadsheet"] }] }] })
  await post(`/builds/${id}/pick`, { source: "Orders sheet", field: "spreadsheet", value: "sheet-2", label: "Other" })
  assert.equal(S.getBuild(id)!.picks!["google-sheets"].values.tab, undefined)
})

test("Skip for now lets the plan go ahead, and the card says it could not read", async () => {
  R.readDeps.side = async () => sheetSide()
  Apps.primeConnected(["google-sheets"])
  const seen = { calls: 0 } as { samples?: import("../wiring").Sample[]; calls: number }
  stubPlan(seen)
  const id = ready()
  await Apps.ensurePlan(id)
  assert.equal(S.getBuild(id)!.draft, null)
  await post(`/builds/${id}`, { skipPick: ["Orders sheet"] })
  await until(() => !!S.getBuild(id)!.draft)
  const s = S.getBuild(id)!
  assert.ok(s.draft)
  assert.equal(seen.samples![0].ok, false)
  assert.match(s.note!, /Could not read Orders sheet: it needs Spreadsheet and Tab first/)
  assert.equal(s.asks, undefined)
})

test("a pick whose read then fails never blocks the plan: it says it could not read, and nothing from the provider reaches the trace", async () => {
  const side = sheetSide(); side.runner = () => async () => { throw new Error("401 token for ana@example.com expired") }
  R.readDeps.side = async () => side
  Apps.primeConnected(["google-sheets"])
  const seen = { calls: 0 } as { samples?: import("../wiring").Sample[]; calls: number }
  stubPlan(seen)
  const id = ready()
  await Apps.ensurePlan(id)
  S.saveBuild({ ...S.getBuild(id)!, picks: { "google-sheets": { action: "list_rows", values: { spreadsheet: { value: "s", label: "S" } } } } })
  await post(`/builds/${id}/pick`, { source: "Orders sheet", field: "tab", value: "T", label: "T" })
  await until(() => !!S.getBuild(id)!.draft)
  const s = S.getBuild(id)!
  assert.ok(s.draft)
  assert.match(s.note!, /Could not read Orders sheet/)
  assert.ok(!JSON.stringify(S.traceOf(id)).includes("ana@example.com"))
})
