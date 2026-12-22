// Slice apps-slots: when the early sources call returns only sources the person's own message names, that answers "where do items come
// from" and the card does not ask it (live, 26 Nov). Stubbed: no model, no viaSocket, no credit.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "apps-slots-"))
await (await import("@/test-stubs")).offline() // viaSocket answers nothing in tests (test-guard: no real network)
let S: typeof import("./store"), Apps: typeof import("../server"), B: typeof import("../build"), Rec: typeof import("../recipes")
let plans = 0

before(async () => {
  const { migrate } = await import("@/server/db")
  migrate("agents", (await import("@/features/agents/server/store")).MIGRATIONS)
  ;(await import("@/features/agents/server/deps")).depsForTest({})
  S = await import("./store"); migrate("apps", S.MIGRATIONS)
  Apps = await import("../server"); B = await import("../build"); Rec = await import("../recipes")
  ;(await import("./appnames")).catalogDeps.lookUp = async () => true
  Apps.sourceDeps.early = true
  Apps.choiceDeps.chooseFor = (async () => []) as typeof Apps.choiceDeps.chooseFor
  Apps.planDeps.planApp = (async () => { plans++; return { name: "Leads", job: "x", spec: structuredClone(Rec.recipeOf("leads")!.spec), notes: [], gaps: [], changes: [] } }) as unknown as typeof Apps.planDeps.planApp
  await new Promise(r => setTimeout(r, 100))
})

type Found = { name: string; kind: "app" | "form" | "other"; how: string }
const need = (name: string, kind: Found["kind"] = "app"): Found => ({ name, kind, how: "x" })
const stub = (found: Found[]) => { Apps.sourceDeps.sourcesIn = (async () => found) as unknown as typeof Apps.sourceDeps.sourcesIn }
const LEADS = "I want an app called Test apps-1e leads to track sales leads that come in to my Gmail, and follow up the quiet ones."
const session = (ask: string, recipe: string | null, answers: Record<string, string> = {}) => {
  const id = S.newBuildId()
  const base = { id, chat: null, recipe: null, name: "", ask, facts: [], draft: null, status: "understanding" as const, note: null }
  S.saveBuild(B.merge(base, { words: ask, ...(recipe ? { recipe } : {}), ...(Object.keys(answers).length ? { answers, tapped: true } : {}) }))
  return id
}
const until = async (f: () => boolean) => { for (let i = 0; i < 100 && !f(); i++) await new Promise(r => setTimeout(r, 20)) }
const settle = async (id: string) => { Apps.startEarlySources(S.getBuild(id)!); await new Promise(r => setTimeout(r, 150)) }
const fact = (id: string, slot: string) => S.getBuild(id)!.facts.find(f => f.slot === slot)
const open = (id: string) => B.openSlots(S.getBuild(id)!).map(o => o.key)
const steps = (id: string) => S.traceOf(id).filter(r => r.kind === "step").map(r => r.what)

test("the live case: leads, 'my Gmail', Gmail found: source is answered from you, follow is still open", async () => {
  stub([need("Gmail")])
  const id = session(LEADS, "leads")
  assert.ok(open(id).includes("source"))
  await settle(id)
  const f = fact(id, "source")!
  assert.equal(f.value, "Gmail")
  assert.equal(f.from, "you")
  assert.ok(!f.asked)
  assert.equal(f.text, "Where do new leads come from: Gmail")
  assert.ok(!open(id).includes("source"))
  assert.ok(open(id).includes("follow"))
  const api = Apps.default.api as { request: (u: string) => Response | Promise<Response> }
  const card = ((await (await api.request(`/builds/${id}`)).json()) as { open: { q: string }[] }).open
  assert.ok(!card.some(o => o.q === "Where do new leads come from?"))
})

test("a tap first: an answer they gave is unchanged", async () => {
  stub([need("Gmail")])
  const id = session(LEADS, "leads", { source: "A spreadsheet" })
  await settle(id)
  assert.equal(fact(id, "source")!.value, "A spreadsheet")
  assert.equal(S.getBuild(id)!.facts.filter(f => f.slot === "source").length, 1)
})

test("a later tap still replaces the settled answer", async () => {
  stub([need("Gmail")])
  const id = session(LEADS, "leads")
  await settle(id)
  S.saveBuild(B.merge(S.getBuild(id)!, { answers: { source: "A spreadsheet" }, tapped: true }))
  assert.equal(fact(id, "source")!.value, "A spreadsheet")
  assert.equal(S.getBuild(id)!.facts.filter(f => f.slot === "source").length, 1)
})

test("not grounded: Outlook found for 'my email' is not settled", async () => {
  stub([need("Outlook")])
  const id = session("I want an app called Test apps-1e leads to track sales leads that come in to my email, and follow up the quiet ones.", "leads")
  await settle(id)
  assert.ok(!fact(id, "source"))
  assert.ok(open(id).includes("source"))
})

test("partly grounded: Gmail and Website form for an ask naming only Gmail is not settled", async () => {
  stub([need("Gmail"), need("Website form", "form")])
  const id = session(LEADS, "leads")
  await settle(id)
  assert.ok(!fact(id, "source"))
})

test("by hand only is not settled by this path", async () => {
  stub([need("By hand", "other")])
  const id = session("Track sales leads that I add by hand in my Gmail", "leads")
  await settle(id)
  assert.ok(!fact(id, "source"))
  Apps.settleInFromSources(id, [need("I add them by hand", "other")]) // and called straight, whatever starts the early call
  assert.ok(!fact(id, "source"))
})

test("generic ask (no recipe): the in slot is settled with Shopify", async () => {
  stub([need("Shopify")])
  const id = session("Track orders that come in to my Shopify", null)
  assert.ok(open(id).includes("in"))
  await settle(id)
  assert.equal(fact(id, "in")!.value, "Shopify")
  assert.equal(fact(id, "in")!.from, "you")
})

test("the last open question settled starts the plan, once", async () => {
  stub([need("Gmail")])
  plans = 0
  const id = session(LEADS, "leads", { people: "Me", follow: "No, just remind me" })
  assert.deepEqual(open(id), ["source"])
  await settle(id)
  await until(() => plans > 0)
  await new Promise(r => setTimeout(r, 100))
  assert.equal(plans, 1)
})

test("the trace has the step and none of their words", async () => {
  stub([need("Gmail")])
  const id = session(LEADS, "leads")
  await settle(id)
  const mine = steps(id).filter(x => x.startsWith("Answered"))
  assert.deepEqual(mine, ["Answered from your words: source"])
  assert.ok(!S.traceOf(id).some(r => JSON.stringify(r).includes("quiet ones")))
})
