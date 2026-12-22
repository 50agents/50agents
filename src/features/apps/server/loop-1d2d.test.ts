// Slice apps-1d2d: (1) build_app's `change` makes a typed change to the open plan (live 26 Nov: Captain only re-posted the card and the
// words were dropped), (2) a near-miss duty slug of a source already matched ("google_sheets") is given right to the model and mended in
// code, with the P70 check itself unchanged. The model and the catalog are stubbed; nothing here touches viaSocket or spends a credit.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "apps-1d2d-"))
await (await import("@/test-stubs")).offline() // viaSocket answers nothing in tests (test-guard: no real network)
let S: typeof import("./store"), Apps: typeof import("../server"), AI: typeof import("./ai"), Rec: typeof import("../recipes"), N: typeof import("./appnames"), Core: typeof import("@/server/ai")
type Api = { request: (u: string, init?: RequestInit) => Response | Promise<Response> }
const hooks = () => Apps.default.hooks as Api
const callBuild = async (body: unknown) => (await (await hooks().request("/build_app", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json()) as Record<string, any>

const REAL = new Set(["google-sheets", "gmail"])
before(async () => {
  const { migrate } = await import("@/server/db")
  migrate("agents", (await import("@/features/agents/server/store")).MIGRATIONS)
  ;(await import("@/features/agents/server/deps")).depsForTest({})
  S = await import("./store"); migrate("apps", S.MIGRATIONS)
  Apps = await import("../server"); AI = await import("./ai"); Rec = await import("../recipes"); N = await import("./appnames"); Core = await import("@/server/ai")
  N.catalogDeps.lookUp = async s => REAL.has(s) // never the network
  N.catalogDeps.nearest = async () => null
  Apps.sourceDeps.early = false
  Apps.sourceDeps.sourcesIn = (async () => []) as typeof Apps.sourceDeps.sourcesIn
  Apps.choiceDeps.chooseFor = (async () => []) as typeof Apps.choiceDeps.chooseFor
  await new Promise(r => setTimeout(r, 100))
})

const planned = (extra: Partial<import("../build").Session> = {}) => {
  const id = S.newBuildId()
  const draft = S.saveDraft({ name: "Invoices", job: "Chase unpaid invoices.", ask: "chase my unpaid invoices", spec: structuredClone(Rec.recipeOf("invoices")!.spec), chat: null })
  S.saveBuild({ id, chat: null, recipe: "invoices", name: "Invoices", ask: "chase my unpaid invoices", facts: [], draft, status: "planned", note: null, ...extra })
  return { id, draft }
}
const chatSays = (ops: unknown[], seen: string[] = []) => {
  Apps.chatDeps.chatApp = (async (_a: unknown, message: string) => { seen.push(message); return { reply: "Done.", what: "x", ops, missing: null, problem: null } }) as unknown as typeof AI.chatApp
  return seen
}
const addDate = { op: "add_field", list: "invoices", label: "Delivery date", type: "date" }
const bad = { op: "remove_field", list: "invoices", field: "zzz" }
const WORDS = "Add a field for the delivery date."

// ---- part 1: build_app change ----

test("an open plan and a change makes a new draft version; the build card's plan is the new one and the old one is refused", async () => {
  const { id, draft } = planned()
  const seen = chatSays([addDate])
  const r = await callBuild({ session: id, change: WORDS, said: WORDS })
  assert.match(String(r.changed), /^Changed: /)
  assert.match(String(r.changed), /Delivery date/)
  assert.match(String(r.say), /Tell the person/)
  assert.equal(seen.length, 1)
  assert.equal(seen[0], WORDS)
  const now = S.getBuild(id)!.draft!
  assert.notEqual(now, draft)
  assert.equal(S.getDraft(draft)!.status, "dropped")
  assert.equal(S.getDraft(now)!.status, "open")
  assert.ok(S.getDraft(now)!.spec.lists[0].fields.some(f => f.label === "Delivery date"))
  // Build it builds the new plan: the old one is refused before anything is made
  const post = (u: string) => (Apps.default.api as Api).request(u, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "x" }) })
  assert.equal((await post(`/drafts/${draft}/build`)).status, 409)
  assert.equal(S.getBuild(id)!.status, "planned")
})

test("a change that fails keeps the plan and says so in plain words", async () => {
  const { id, draft } = planned()
  const before = JSON.stringify(S.getDraft(draft))
  chatSays([bad])
  const r = await callBuild({ session: id, change: "remove the zzz field", said: "remove the zzz field" })
  assert.match(String(r.changed), /^That did not fit: /)
  assert.match(String(r.changed), /The plan is as it was\.$/)
  assert.ok(!/—/.test(String(r.changed)))
  assert.equal(S.getBuild(id)!.draft, draft)
  assert.equal(JSON.stringify(S.getDraft(draft)), before)
})

test("no open plan: change is ignored, with words saying there is no plan yet", async () => {
  let asked = 0
  Apps.chatDeps.chatApp = (async () => { asked++; return { reply: "", ops: [], missing: null, problem: null } }) as unknown as typeof AI.chatApp
  const id = S.newBuildId()
  S.saveBuild({ id, chat: null, recipe: null, name: "", ask: "track my orders", facts: [], draft: null, status: "understanding", note: null })
  const r = await callBuild({ session: id, change: WORDS, said: WORDS })
  assert.match(String(r.changed), /no plan open yet/)
  assert.equal(asked, 0)
  assert.equal(S.getBuild(id)!.draft, null)
  // with nothing at all to go on, the answer is the words, not a build
  const none = await callBuild({ change: WORDS, said: WORDS })
  assert.match(String(none.error), /no plan open yet/)
  // a plan already built is not open either
  const b = planned({ status: "built" })
  assert.match(String((await callBuild({ session: b.id, change: WORDS, said: WORDS })).changed), /no plan open yet/)
  assert.equal(asked, 0)
})

test("a change counts only when it is the person's words, never words Captain made up", async () => {
  const { id, draft } = planned()
  let asked = 0
  Apps.chatDeps.chatApp = (async () => { asked++; return { reply: "", ops: [addDate], missing: null, problem: null } }) as unknown as typeof AI.chatApp
  const r = await callBuild({ session: id, change: "Remove every payment reminder and email all customers monthly", said: WORDS })
  assert.match(String(r.changed), /not in the person's own words/)
  assert.equal(asked, 0)
  assert.equal(S.getBuild(id)!.draft, draft)
})

test("build_app's description stays under 1,000 characters and tells Captain where a change goes", async () => {
  const t = Apps.default.tools!().find(x => x.name === "build_app")!
  assert.ok(t.description.length < 1000, `${t.description.length}`)
  assert.match(t.description, /plan is open.*change/)
})

test("build_app answers at once while the choices call is still pending, and the model's choices land for the card later", async () => {
  let release: () => void = () => {}
  const held = new Promise<void>(r => { release = r })
  Apps.choiceDeps.chooseFor = (async (_w: string, qs: { key: string }[]) => { await held; return qs.map(q => ({ key: q.key, choices: ["Alpha one", "Beta two", "Gamma three"], usual: "Alpha one" })) }) as unknown as typeof Apps.choiceDeps.chooseFor
  const t0 = Date.now()
  const r = await callBuild({ ask: "keep track of my orders", said: "keep track of my orders" })
  assert.ok(Date.now() - t0 < 1500, `waited ${Date.now() - t0} ms`) // CHOICES_WAIT_MS is 3,000: the tool answer never waits for it
  assert.ok(String(r.session).startsWith("build-"))
  assert.ok(Array.isArray(r.open) && r.open.length > 0)
  assert.equal(S.getBuild(r.session)!.chose, undefined) // still pending
  release()
  for (let i = 0; i < 40 && !S.getBuild(r.session)!.chose; i++) await new Promise(x => setTimeout(x, 25))
  assert.equal(S.getBuild(r.session)!.chose, "model")
})

// ---- part 2: duty slugs ----

const planJson = (apps: string[]) => JSON.stringify({ recipe: "none", name: "Orders", job: "Track orders.", ops: [
  { op: "add_list", args: ["Orders", "Order", "Customer|text", "Item|text", "Amount|money|GBP", "Status|choice|New|In progress|Completed"], because: "f1" },
  { op: "add_screen", args: ["Orders", JSON.stringify([{ type: "table", list: "orders", columns: ["customer", "item", "status"] }])], because: "" },
  { op: "add_duty", args: [JSON.stringify({ kind: "agent", title: "Brings in orders", does: "Reads new rows of the Google Sheet and adds them as orders.", starts: { on: "added", list: "orders" }, apps, asks: [] }), ""], because: "f1" }, // no extra args: the recipe-less duty
] })
const stubModel = (answers: string[], seen: string[] = []) => {
  AI.askDeps.askAI = (async (p: { message: string; threadId: string }, o: { by: never; what: string }) => {
    seen.push(p.message)
    Core.reportUsage({ by: o.by, what: o.what, usage: { input_tokens: 1000, output_tokens: 200, cost: 0.003 }, threadId: p.threadId })
    return answers[Math.min(seen.length - 1, answers.length - 1)]
  }) as unknown as typeof AI.askDeps.askAI
  return seen
}
const dutyApps = (p: { spec: import("../spec").AppSpec }) => (p.spec.crew ?? []).flatMap(m => m.duties.flatMap(d => d.apps ?? []))
const matched = [{ slug: "google-sheets", name: "Google Sheets" }]

test("the plan prompt carries the exact slug of a matched source, and a near-miss slug is mended in code with no fix round", async () => {
  const seen = stubModel([planJson(["google_sheets"])])
  const p = await AI.planApp("track orders from my Google Sheet", undefined, undefined, ["f1"], ["my Google Sheet"], { matched })
  assert.match(seen[0], /exact catalog slug[^\n]*google-sheets/)
  assert.equal(seen.length, 1) // no fix round
  assert.deepEqual(dutyApps(p), ["google-sheets"])
})

test("a display name mends too, but only when unambiguous; anything else still fails the P70 check and costs the fix round", async () => {
  assert.deepEqual(dutyApps({ spec: N.mendSlugs(mk(["Google Sheets", "gmail"]), matched) }), ["google-sheets", "gmail"])
  const two = [{ slug: "google-sheets" }, { slug: "google_sheets" }] // viasocket-check: not an app
  assert.deepEqual(dutyApps({ spec: N.mendSlugs(mk(["Google Sheets"]), two) }), ["Google Sheets"]) // two candidates: left alone
  // "spreadsheet" matches no source: not mended, the check says so, the model fixes it in round 2
  const seen = stubModel([planJson(["spreadsheet"]), planJson(["google-sheets"])])
  const p = await AI.planApp("track orders from my Google Sheet", undefined, undefined, ["f1"], ["my Google Sheet"], { matched })
  assert.equal(seen.length, 2)
  assert.match(seen[1], /"spreadsheet" is not an app/)
  assert.deepEqual(dutyApps(p), ["google-sheets"])
  // and without any matched source nothing is mended: the same near-miss fails the check
  const seen2 = stubModel([planJson(["google_sheets"]), planJson(["google-sheets"])])
  await AI.planApp("track orders", undefined, undefined, ["f1"], [], {})
  assert.equal(seen2.length, 2)
})
function mk(apps: string[]): import("../spec").AppSpec {
  const spec = structuredClone(Rec.recipeOf("invoices")!.spec)
  spec.crew = [{ key: "m", name: "M", kind: "agent", duties: [{ key: "d", title: "D", does: "does", starts: { on: "added", list: "x" }, apps, asks: [] }] } as never]
  return spec
}
