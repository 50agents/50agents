// Slice 1c: the build card's questions for this ask: one small call per session (stubbed here), a failure falls back and never
// blocks, the plan carries `people`, a by-hand source is not handed to the planner, and the brief keeps every field with its source.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "apps-scoping-"))
await (await import("@/test-stubs")).offline() // viaSocket answers nothing in tests (test-guard: no real network)
const { migrate } = await import("@/server/db")
migrate("agents", (await import("@/features/agents/server/store")).MIGRATIONS)
const apps = await import("../server")
const S = await import("./store"); migrate("apps", S.MIGRATIONS)
const { RECIPES } = await import("../recipes")
const { briefText } = await import("../brief")
const { slotsOf } = await import("../build")

type Card = { open: { key: string; q: string; choices: string[]; usual: string }[]; planning: boolean; draft: string | null }
const api = apps.default.api as { request: (u: string, init?: RequestInit) => Response | Promise<Response> }
const get = async (id: string) => (await api.request(`/builds/${id}`)).json() as Promise<Card>
const post = async (id: string, body: unknown) => (await api.request(`/builds/${id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json() as Promise<Card>
const start = (ask: string, recipe: string | null = null) => {
  const id = S.newBuildId()
  S.saveBuild({ id, chat: null, recipe, name: "", ask, facts: [], draft: null, status: "understanding", note: null })
  return id
}
const CAKE = "Cake orders for my home bakery: customers message me, I bake and deliver"

test("an off-recipe ask: five questions with choices made for it, one model call however often the card looks", async () => {
  let calls = 0, asked: string[] = []
  apps.choiceDeps.chooseFor = (async (_w: string, qs: { key: string }[]) => {
    calls++; asked = qs.map(q => q.key)
    return [{ key: "stages", choices: ["Ordered, Baking, Ready, Delivered", "Ordered, Paid, Delivered"], usual: "Ordered, Baking, Ready, Delivered" }, { key: "in", choices: ["WhatsApp messages", "Instagram DMs", "Phone calls"], usual: "WhatsApp messages" }]
  }) as typeof apps.choiceDeps.chooseFor
  const id = start(CAKE)
  const [a, b] = await Promise.all([get(id), get(id)])
  await get(id)
  assert.equal(calls, 1)
  assert.deepEqual(asked, ["people", "record", "stages", "in", "out"])
  assert.deepEqual(a.open.map(o => o.key), ["people", "record", "stages", "in", "out"])
  assert.deepEqual(b.open.map(o => o.key), a.open.map(o => o.key))
  const stages = a.open.find(o => o.key === "stages")!
  assert.deepEqual(stages.choices, ["Ordered, Baking, Ready, Delivered", "Ordered, Paid, Delivered", "Something else"])
  assert.equal(stages.usual, "Ordered, Baking, Ready, Delivered")
  assert.ok(a.open.find(o => o.key === "record")!.choices.includes("A name and notes")) // nothing made for it: the plain ones
  assert.equal(S.getBuild(id)!.chose, "model")
})

test("the model call failing falls back to the plain or recipe choices and never blocks; no second call", async () => {
  let calls = 0
  apps.choiceDeps.chooseFor = (async () => { calls++; throw new Error("down") }) as typeof apps.choiceDeps.chooseFor
  const cake = start(CAKE), lead = start("Track my leads and follow up", "leads")
  const c = await get(cake), l = await get(lead)
  await get(cake); await get(lead)
  assert.equal(calls, 2) // one per session
  assert.deepEqual(c.open.map(o => o.key), ["people", "record", "stages", "in", "out"])
  assert.equal(c.open.find(o => o.key === "in")!.usual, "I add them by hand")
  assert.deepEqual(l.open.map(o => o.key), ["people", "source", "follow"])
  assert.deepEqual(l.open.find(o => o.key === "source")!.choices, ["Emails to me", "My website form", "A spreadsheet", "I add them by hand"])
  assert.equal(S.getBuild(cake)!.chose, "fallback")
})

test("Skip and the rest answered mark usual; the plan gets people and never a by-hand source; the brief says Assumed", async () => {
  apps.choiceDeps.chooseFor = (async () => []) as typeof apps.choiceDeps.chooseFor
  const id = start(CAKE); await get(id)
  await post(id, { answers: { people: "Me and my team", record: "Customer, cake, date, price, paid", stages: "Ordered, Baking, Ready, Delivered" } })
  await post(id, { pass: ["in"] })
  assert.equal(S.getBuild(id)!.facts.find(f => f.slot === "in")!.from, "usual")
  let told: { sources?: string[] } = {}
  const r = RECIPES[0]
  apps.planDeps.planApp = (async (_w: string, _h: unknown, _f: unknown, _ids: string[], sources: string[]) => { told = { sources }; return { name: "Cake orders", job: "Keep cake orders.", spec: structuredClone(r.spec), notes: [], gaps: [], changes: [] } }) as unknown as typeof apps.planDeps.planApp
  S.saveBuild({ ...S.getBuild(id)!, sources: [{ name: "By hand", kind: "other", how: "Added by hand, or forward them to me" }] })
  await post(id, { usual: true })
  for (let i = 0; i < 100 && !S.getBuild(id)!.draft; i++) await new Promise(res => setTimeout(res, 20))
  const s = S.getBuild(id)!
  assert.ok(s.draft); assert.deepEqual(told.sources, [])
  assert.deepEqual(s.facts.filter(f => f.from === "usual").map(f => f.slot), ["in", "out"])
  const spec = S.getDraft(s.draft!)!.spec
  assert.deepEqual(spec.people, [{ name: "Me and my team", sees: "" }])
  assert.equal(slotsOf(s).length, 5)
  const text = briefText({ name: "Cake orders", spec, forWhat: s.ask, facts: s.facts, sources: s.sources })
  assert.match(text, /Me and my team/)
  assert.match(text, /Assumed: Where do items come from: I add them by hand \(the usual\)/)
  assert.match(text, /Assumed: What should the app send or make: Nothing, I just keep track \(the usual\)/)
  assert.match(text, /What steps does an item go through: Ordered, Baking, Ready, Delivered \(you said\)/)
  assert.match(text, /What does one item hold: Customer, cake, date, price, paid \(you said\)/)
})

test("a slow choices call never holds the card past CHOICES_WAIT_MS; a later look shows the model's choices", async () => {
  let release: () => void = () => {}
  apps.choiceDeps.chooseFor = (async () => {
    await new Promise<void>(r => { release = r })
    return [{ key: "stages", choices: ["Asked, Baked, Sent", "Asked, Sent"], usual: "Asked, Baked, Sent" }]
  }) as typeof apps.choiceDeps.chooseFor
  const id = start("Orders for my bakery shop with customers and deliveries")
  const t0 = Date.now()
  const first = await get(id)
  assert.ok(Date.now() - t0 < apps.CHOICES_WAIT_MS + 1_500, "the card answers without the call")
  assert.ok(first.open.length > 0)
  assert.ok(!first.open.find(o => o.key === "stages")!.choices.includes("Asked, Baked, Sent"))
  release()
  await new Promise(r => setTimeout(r, 50))
  const later = await get(id)
  assert.ok(later.open.find(o => o.key === "stages")!.choices.includes("Asked, Baked, Sent"))
})
