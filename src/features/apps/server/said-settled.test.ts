// Slice apps-src1 (e): the choices call also returns, per question, what the person's own words already answer. Code takes it only
// when it is grounded in their message (`Session.words`) and never over an answer they gave. Stubbed; no model call, no credit.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "apps-said-"))
await (await import("@/test-stubs")).offline() // viaSocket answers nothing in tests (test-guard: no real network)
let S: typeof import("./store"), Apps: typeof import("../server"), B: typeof import("../build")

before(async () => {
  const { migrate } = await import("@/server/db")
  migrate("agents", (await import("@/features/agents/server/store")).MIGRATIONS)
  ;(await import("@/features/agents/server/deps")).depsForTest({})
  S = await import("./store"); migrate("apps", S.MIGRATIONS)
  Apps = await import("../server"); B = await import("../build")
  ;(await import("./appnames")).catalogDeps.lookUp = async () => true
  Apps.planDeps.planApp = (async () => { throw new Error("no plan in this test") }) as unknown as typeof Apps.planDeps.planApp
  await new Promise(r => setTimeout(r, 100))
})

const ASK = "An app called Test apps-1d2d salon for my salon: clients book appointments, and my 4 stylists see their day."
const WORDS = "I want an app called Test apps-1d2d salon for my salon: clients book appointments, my 4 stylists see their day, and clients get a reminder the day before."
const api = () => Apps.default.api as { request: (u: string, init?: RequestInit) => Response | Promise<Response> }
const stub = (said: Record<string, string>) => {
  Apps.choiceDeps.chooseFor = (async (_w: string, qs: { key: string }[]) => qs.map(q => ({ key: q.key, choices: ["Alpha one", "Beta two", "Gamma three"], usual: "Alpha one", said: said[q.key] ?? "" }))) as unknown as typeof Apps.choiceDeps.chooseFor
}
/** The live shape: Captain's trimmed ask, the person's full message, taps on people, record and in, and NO answer to out. */
const live = () => {
  const id = S.newBuildId()
  const base = { id, chat: null, recipe: null, name: "", ask: ASK, facts: [], draft: null, status: "understanding" as const, note: null }
  S.saveBuild(B.merge(base, { words: WORDS, answers: { people: "Me and my 4 stylists", record: "A client, a time and a stylist", in: "Clients book appointments" }, tapped: true }))
  return id
}
const poll = async (id: string) => ((await (await api().request(`/builds/${id}`)).json()) as { open: { key: string }[] }).open.map(o => o.key)

test("the salon message with Captain's trimmed ask and no out answer: once the choices land, only stages is asked", async () => {
  stub({ out: "a reminder the day before" })
  const id = live()
  assert.deepEqual(await poll(id), ["stages"])
  const f = S.getBuild(id)!.facts.find(x => x.slot === "out")!
  assert.equal(f.from, "you")
  assert.match(f.value!, /reminder/)
})

test("a said that is not in their words is ignored: the question is still asked", async () => {
  stub({ out: "A weekly summary to my Slack", stages: "Pending, Complete" })
  const id = live()
  assert.deepEqual(await poll(id), ["stages", "out"])
  assert.ok(!S.getBuild(id)!.facts.some(x => x.slot === "out"))
})

test("a question they already answered is never overwritten", async () => {
  stub({ out: "a reminder the day before" })
  const id = live()
  S.saveBuild(B.merge(S.getBuild(id)!, { answers: { out: "Nothing, I just keep track" }, tapped: true })) // their tap, before the choices land
  await poll(id)
  const outs = S.getBuild(id)!.facts.filter(x => x.slot === "out")
  assert.equal(outs.length, 1)
  assert.equal(outs[0].value, "Nothing, I just keep track")
})
