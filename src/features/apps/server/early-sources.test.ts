// Slice apps-early: the sources call ("Read where items come from") starts when the session has its ask and the plan reuses it when
// the answers add no new way in. The model is stubbed (`sourceDeps.sourcesIn`); nothing here touches viaSocket or spends a credit.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "apps-early-"))
await (await import("@/test-stubs")).offline() // viaSocket answers nothing in tests (test-guard: no real network)
let S: typeof import("./store"), Apps: typeof import("../server"), B: typeof import("../build"), Rec: typeof import("../recipes"), N: typeof import("./appnames")

before(async () => {
  const { migrate } = await import("@/server/db")
  migrate("agents", (await import("@/features/agents/server/store")).MIGRATIONS)
  ;(await import("@/features/agents/server/deps")).depsForTest({})
  S = await import("./store"); migrate("apps", S.MIGRATIONS)
  Apps = await import("../server"); B = await import("../build"); Rec = await import("../recipes"); N = await import("./appnames")
  N.catalogDeps.lookUp = async () => true // never the network
  Apps.sourceDeps.early = true
  Apps.choiceDeps.chooseFor = (async () => []) as typeof Apps.choiceDeps.chooseFor // the choices call is a model call too: stood in
  Apps.planDeps.planApp = (async () => ({ name: "Cakes", job: "x", spec: structuredClone(Rec.recipeOf("invoices")!.spec), notes: [], gaps: [], changes: [] })) as unknown as typeof Apps.planDeps.planApp
  await new Promise(r => setTimeout(r, 100))
})

const said: string[] = []
const stub = (o: { fail?: number; ms?: number } = {}) => {
  said.length = 0
  let fails = o.fail ?? 0
  Apps.sourceDeps.sourcesIn = (async (text: string) => {
    said.push(text)
    if (o.ms) await new Promise(r => setTimeout(r, o.ms))
    if (fails-- > 0) throw new Error("down")
    return [{ name: "Instagram DMs", kind: "other" as const }]
  }) as unknown as typeof Apps.sourceDeps.sourcesIn
}
const session = (ask: string, facts: Record<string, string> = {}) => {
  const id = S.newBuildId()
  const base = { id, chat: null, recipe: null, name: "", ask, facts: [], draft: null, status: "understanding" as const, note: null }
  S.saveBuild(Object.keys(facts).length ? B.merge(base, { answers: facts, tapped: true }) : base)
  return id
}
const ANSWERS = { people: "Me and Sam", record: "One cake order", stages: "New, Baked, Handed over", out: "A weekly summary" }
/** The same session once they have answered: more facts, from them. */
const answer = (id: string, more: Record<string, string>) => S.saveBuild(B.merge(S.getBuild(id)!, { answers: { ...ANSWERS, ...more }, tapped: true }))
const steps = (id: string) => S.traceOf(id).filter(r => r.kind === "step").map(r => r.what)
const until = async (f: () => boolean) => { for (let i = 0; i < 100 && !f(); i++) await new Promise(r => setTimeout(r, 20)) }

test("the call starts when the session has its ask, with the ask as its words", async () => {
  stub()
  const id = session("Cake orders that come in from my Instagram DMs")
  Apps.startEarlySources(S.getBuild(id)!)
  Apps.startEarlySources(S.getBuild(id)!) // a second look never starts another
  await until(() => said.length > 0)
  assert.deepEqual(said, ["Cake orders that come in from my Instagram DMs"])
})

test("through the tour route: setting the ask starts the call", async () => {
  stub()
  const api = Apps.default.api as { request: (u: string, init?: RequestInit) => Response | Promise<Response> }
  const res = await api.request("/tour/build", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ask: "Cake orders from my Instagram DMs" }) })
  assert.equal(res.status, 200)
  await until(() => said.length > 0)
  assert.equal(said.length, 1)
})

test("answers that name no new way in: the plan reuses the early result (one call in total), and the trace says so", async () => {
  stub()
  const id = session("Cake orders that come in from my Instagram DMs")
  Apps.startEarlySources(S.getBuild(id)!)
  answer(id, { in: "Instagram DMs" }) // the same way in, already in the ask
  assert.equal(B.openSlots(S.getBuild(id)!).length, 0)
  await Apps.ensurePlan(id)
  assert.equal(said.length, 1)
  assert.equal(S.getBuild(id)!.status, "planned")
  assert.deepEqual(S.getBuild(id)!.sources!.map(x => x.name), ["Instagram DMs"])
  assert.ok(steps(id).some(w => /early result reused/.test(w)), steps(id).join("|"))
})

test("a Comes in answer naming a new source runs the call again, once, with the full words", async () => {
  stub()
  const id = session("Cake orders from my website form")
  Apps.startEarlySources(S.getBuild(id)!)
  answer(id, { in: "Gmail" })
  await Apps.ensurePlan(id)
  assert.equal(said.length, 2)
  assert.match(said[1], /Gmail/)
  assert.ok(steps(id).some(w => /not reused/.test(w)))
})

test("a new free-word answer that names a way in runs it again; one that does not, does not", async () => {
  stub()
  const a = session("Cake orders that I take for my bakery", { in: "Walk-ins" })
  const s = S.getBuild(a)!
  const early = { said: "Cake orders that I take for my bakery\nWalk-ins", name: s.name }
  const plain = B.merge(s, { answers: { out: "A weekly summary" }, tapped: true })
  assert.equal(Apps.newWayIn(plain, early), false)
  assert.equal(Apps.newWayIn(B.merge(s, { answers: { out: "A summary to my Slack" }, tapped: true }), early), true)
  assert.equal(Apps.newWayIn(B.merge(s, { answers: { in: "By hand" }, tapped: true }), early), true)
})

test("a by-hand-only session makes no call, early or at plan time", async () => {
  stub()
  const id = session("Cake orders that I take for my bakery", { ...ANSWERS, in: "By hand" })
  Apps.startEarlySources(S.getBuild(id)!)
  await Apps.ensurePlan(id)
  assert.equal(said.length, 0)
  assert.deepEqual(S.getBuild(id)!.sources!.map(x => x.name), ["By hand"])
})

test("an early call that failed is run again at plan time", async () => {
  stub({ fail: 1 })
  const id = session("Cake orders that come in from my Instagram DMs")
  Apps.startEarlySources(S.getBuild(id)!)
  await until(() => said.length > 0)
  answer(id, { in: "Instagram DMs" })
  await Apps.ensurePlan(id)
  assert.equal(said.length, 2)
  assert.equal(S.getBuild(id)!.status, "planned")
  assert.ok(steps(id).some(w => /failed, run again/.test(w)))
})

test("concurrent looks never start two calls for the same words; the plan waits for the one running", async () => {
  stub({ ms: 150 })
  const id = session("Cake orders that come in from my Instagram DMs")
  const s = S.getBuild(id)!
  Apps.startEarlySources(s); Apps.startEarlySources(s); Apps.startEarlySources(S.getBuild(id)!)
  answer(id, { in: "Instagram DMs" })
  await Promise.all([Apps.ensurePlan(id), Apps.ensurePlan(id)])
  assert.equal(said.length, 1)
  assert.equal(S.getBuild(id)!.status, "planned")
})

test("an ask naming no way in starts no early call (it may be by hand); the plan makes the one call", async () => {
  stub()
  const id = session("Cake orders that I take for my bakery")
  Apps.startEarlySources(S.getBuild(id)!)
  assert.equal(said.length, 0, "no early call")
  answer(id, { in: "Gmail" })
  await Apps.ensurePlan(id)
  assert.equal(said.length, 1)
  assert.match(said[0], /Gmail/)
})

// ---- apps-src1: the live shape (build-d5e331c00183, 26 Nov): one call in total, never two overlapping ----
const LIVE_ASK = "I want an app called Test apps-1d2d enquiries to track customer enquiries that come in to my Gmail, with stages new, replied, won, lost."
const stubNamed = (ms = 0) => {
  said.length = 0
  Apps.sourceDeps.sourcesIn = (async (text: string) => {
    said.push(text)
    if (ms) await new Promise(r => setTimeout(r, ms))
    const out = [{ name: "Gmail", kind: "app" as const }, { name: "Test apps-1d2d enquiries", kind: "other" as const }] // the model gave the app's own name as a source too
    if (/whatsapp/i.test(text)) out.push({ name: "WhatsApp", kind: "other" as const })
    return out
  }) as unknown as typeof Apps.sourceDeps.sourcesIn
}
const liveSession = () => {
  const id = S.newBuildId()
  S.saveBuild({ id, chat: null, recipe: null, name: "", ask: LIVE_ASK, facts: [], draft: null, status: "understanding" as const, note: null })
  return id
}
const nameThenTap = (id: string, comes: string) => S.saveBuild(B.merge(S.getBuild(id)!, { name: "Test apps-1d2d enquiries", answers: { ...ANSWERS, in: comes }, tapped: true }))

test("live shape: early call with no name, then the name set and Comes in tapped 'My Gmail inbox': ONE call, the app's own name is no source", async () => {
  stubNamed()
  const id = liveSession()
  Apps.startEarlySources(S.getBuild(id)!)
  await until(() => said.length > 0)
  nameThenTap(id, "My Gmail inbox")
  assert.equal(B.openSlots(S.getBuild(id)!).length, 0)
  await Apps.ensurePlan(id)
  assert.equal(said.length, 1, steps(id).join("|"))
  assert.ok(steps(id).some(w => /early result reused/.test(w)), steps(id).join("|"))
  const names = S.getBuild(id)!.sources!.map(x => x.name)
  assert.ok(!names.some(n => /enquiries/i.test(n)), names.join(","))
  assert.ok(names.some(n => /gmail/i.test(n)))
})

test("a new answer naming a different way in (WhatsApp) runs the call once more, once", async () => {
  stubNamed()
  const id = liveSession()
  Apps.startEarlySources(S.getBuild(id)!)
  await until(() => said.length > 0)
  nameThenTap(id, "WhatsApp messages from clients")
  await Apps.ensurePlan(id)
  assert.equal(said.length, 2)
  assert.match(said[1], /WhatsApp/)
})

test("concurrent ensurePlan, the poll's ensurePlan and toConnect make one call", async () => {
  stubNamed(150)
  const id = liveSession()
  Apps.startEarlySources(S.getBuild(id)!)
  nameThenTap(id, "WhatsApp messages from clients") // not reused: the plan's own call is the one that must be shared
  const api = Apps.default.api as { request: (u: string, init?: RequestInit) => Response | Promise<Response> }
  await Promise.all([Apps.ensurePlan(id), Apps.ensurePlan(id), Promise.resolve(api.request(`/builds/${id}`)), Promise.resolve(api.request(`/builds/${id}`))])
  await until(() => S.getBuild(id)!.status === "planned")
  assert.equal(said.length, 2, `early + one re-run, got ${said.length}`)
})

// ---- P136: a by-hand answer added to an ask that named a way in makes no second call ----
const SHOPIFY = "Orders from my Shopify store: packed, shipped, delivered, and tell me when one is stuck"
const shopifyStub = () => {
  said.length = 0
  Apps.sourceDeps.sourcesIn = (async (text: string) => { said.push(text); return [{ name: "Shopify", kind: "other" as const }] }) as unknown as typeof Apps.sourceDeps.sourcesIn
}

test("P136: Shopify ask, Comes in answered by hand: one sources call in all, the By hand Need, trace step", async () => {
  shopifyStub()
  const id = session(SHOPIFY)
  Apps.startEarlySources(S.getBuild(id)!)
  await until(() => said.length > 0)
  answer(id, { in: "I add them by hand" })
  await Apps.ensurePlan(id)
  assert.equal(said.length, 1)
  assert.deepEqual(S.getBuild(id)!.sources!.map(x => x.name), ["By hand"])
  assert.ok(steps(id).some(w => w === "Sources: by hand added, no call"), steps(id).join("|"))
})

test("P136: Shopify ask, Comes in names a new way in (Gmail): two sources calls", async () => {
  shopifyStub()
  const id = session(SHOPIFY)
  Apps.startEarlySources(S.getBuild(id)!)
  await until(() => said.length > 0)
  answer(id, { in: "From my Gmail" })
  await Apps.ensurePlan(id)
  assert.equal(said.length, 2)
  assert.ok(steps(id).some(w => /not reused/.test(w)))
})

test("P136: a by-hand word in another answer (Goes out) still re-reads, never drops the named source", async () => {
  shopifyStub()
  const id = session(SHOPIFY)
  Apps.startEarlySources(S.getBuild(id)!)
  await until(() => said.length > 0)
  answer(id, { in: "Shopify", out: "I check them myself" })
  await Apps.ensurePlan(id)
  assert.equal(said.length, 2)
  assert.ok(!steps(id).some(w => w === "Sources: by hand added, no call"), steps(id).join("|"))
})

test("P136: same words still reuse the early result: one call", async () => {
  shopifyStub()
  const id = session(SHOPIFY)
  Apps.startEarlySources(S.getBuild(id)!)
  await until(() => said.length > 0)
  answer(id, { in: "Shopify" })
  await Apps.ensurePlan(id)
  assert.equal(said.length, 1)
  assert.ok(steps(id).some(w => /early result reused/.test(w)), steps(id).join("|"))
})
