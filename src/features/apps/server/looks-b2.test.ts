// Blocks B2: code picks a look at plan time. `planApp` fills a missing look on numbers, board, cards and calendar blocks once the
// plan passes its checks, stable for the build (its seed), never over the model's own look, and not on the recipe fallback. The
// model is stubbed; nothing here touches viaSocket or spends a credit.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "apps-b2-"))
await (await import("@/test-stubs")).offline()
let AI: typeof import("./ai"), Rec: typeof import("../recipes"), N: typeof import("./appnames"), Spec: typeof import("../spec"), B: typeof import("../blocks")

before(async () => {
  const { migrate } = await import("@/server/db")
  migrate("agents", (await import("@/features/agents/server/store")).MIGRATIONS)
  ;(await import("@/features/agents/server/deps")).depsForTest({})
  const S = await import("./store"); migrate("apps", S.MIGRATIONS)
  AI = await import("./ai"); Rec = await import("../recipes"); N = await import("./appnames"); Spec = await import("../spec"); B = await import("../blocks")
  N.catalogDeps.lookUp = async () => true // never the network
})

const answer = (ops: unknown[] = []) => JSON.stringify({ recipe: "leads", name: "Leads", job: "Track leads.", ops })
const stub = (answers: string[]) => {
  let n = 0
  AI.askDeps.askAI = (async () => answers[Math.min(n++, answers.length - 1)]) as unknown as typeof AI.askDeps.askAI
}
const looked = (s: import("../spec").AppSpec) => Spec.flatParts([...s.screens.flatMap(x => x.parts), ...(s.home ?? [])]).filter(p => B.LOOKS[p.type])

test("a plan that passes gets a fitting look on every block that can have one, the same for the same build", async () => {
  stub([answer()])
  const a = await AI.planApp("track my leads", "leads", undefined, [], [], { seed: "build-a" })
  const blocks = looked(a.spec)
  assert.ok(blocks.length > 0)
  for (const p of blocks) {
    const look = (p as { look?: string }).look
    assert.ok(look && B.looksThatFit(p.type, p as never).includes(look), `${p.type}: ${look}`)
  }
  assert.deepEqual(Spec.check(a.spec), [])
  stub([answer()])
  const again = await AI.planApp("track my leads", "leads", undefined, [], [], { seed: "build-a" })
  assert.deepEqual(looked(again.spec).map(p => (p as { look?: string }).look), blocks.map(p => (p as { look?: string }).look))
  // the recipe itself is untouched (a copy is planned)
  assert.equal(looked(Rec.recipeOf("leads")!.spec).some(p => "look" in p), false)
})

test("the model's own look is kept; only missing ones are filled", async () => {
  const parts = [{ type: "board", list: "leads", group: "stage", card: ["company"], look: "stack" }, { type: "cards", list: "leads", fields: ["company"] }]
  stub([answer([{ op: "change_screen", args: ["pipeline", `parts=${JSON.stringify(parts)}`], because: "" }])])
  const p = await AI.planApp("track my leads", "leads", undefined, [], [], { seed: "build-b" })
  const sc = p.spec.screens.find(s => s.key === "pipeline")!
  assert.equal((sc.parts[0] as { look?: string }).look, "stack")
  assert.ok(["tile", "row", "compact"].includes((sc.parts[1] as { look?: string }).look ?? ""), "filled, and never image without an image field")
})

test("two builds can differ", async () => {
  const seen = new Set<string>()
  for (let i = 0; i < 12; i++) {
    stub([answer()])
    const p = await AI.planApp("track my leads", "leads", undefined, [], [], { seed: `build-${i}` })
    seen.add(looked(p.spec).map(x => (x as { look?: string }).look).join(","))
  }
  assert.ok(seen.size > 1)
})

test("the recipe fallback after failed rounds is the recipe as it is, with no looks", async () => {
  stub([answer([{ op: "remove_field", args: ["leads", "zzz"], because: "" }])])
  const p = await AI.planApp("track my leads", "leads", undefined, [], [], { seed: "build-c" })
  assert.equal(p.asked, true)
  assert.equal(looked(p.spec).some(x => "look" in x), false)
})
