// P176: the plan prompt carries the fit lines (which blocks fit which records), and the shapes those lines steer to pass the checks as
// written. The model is stubbed; nothing here touches viaSocket or spends a credit.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "apps-p176-"))
await (await import("@/test-stubs")).offline()
let AI: typeof import("./ai"), B: typeof import("../blocks"), Spec: typeof import("../spec")

before(async () => {
  const { migrate } = await import("@/server/db")
  migrate("agents", (await import("@/features/agents/server/store")).MIGRATIONS)
  ;(await import("@/features/agents/server/deps")).depsForTest({})
  const S = await import("./store"); migrate("apps", S.MIGRATIONS)
  AI = await import("./ai"); B = await import("../blocks"); Spec = await import("../spec")
  ;(await import("./appnames")).catalogDeps.lookUp = async () => true
})

test("the fit lines name only blocks that exist, and the plan prompt carries them", async () => {
  for (const t of ["numbers", "chart", "form", "progress", "file_list", "gallery", "cards", "calendar", "comments"]) { assert.ok(B.BLOCK_TYPES.includes(t), `${t} is a block`); assert.ok(B.FIT.includes(t), `the fit lines name ${t}`) }
  assert.ok(!B.FIT.includes("—"), "no em dashes")
  let prompt = ""
  AI.askDeps.askAI = (async (a: { prompt: string }) => { prompt = a.prompt; return JSON.stringify({ recipe: "invoices", name: "Invoices", job: "Chase them.", ops: [] }) }) as unknown as typeof AI.askDeps.askAI
  await AI.planApp("Chase my unpaid invoices", undefined, undefined, [], [], { seed: "t" })
  assert.ok(prompt.includes(B.FIT), "the plan prompt holds the fit lines")
})

test("the shapes the fit lines steer to pass the checks as the model would write them (money, sign-ups, projects)", async () => {
  const money = JSON.stringify([
    { type: "numbers", items: [{ label: "Still to collect", list: "invoices", sum: "amount", where: [{ field: "status", op: "not", value: "Paid" }] }, { label: "Invoices", list: "invoices" }] },
    { type: "chart", list: "invoices", kind: "bars", by: "status", sum: "amount" },
  ])
  const form = JSON.stringify([{ type: "form", list: "invoices", fields: ["number", "client", "amount"], required: ["number"] }, { type: "table", list: "invoices", columns: ["number", "client", "status"], sort: { field: "_created", desc: true } }])
  AI.askDeps.askAI = (async () => JSON.stringify({ recipe: "invoices", name: "Invoices", job: "Chase them.", ops: [
    { op: "add_screen", args: ["Money", money], because: "" },
    { op: "add_screen", args: ["Add an invoice", form], because: "" },
    { op: "add_field", args: ["invoices", "Progress|percent"], because: "" },
    { op: "set_record_layout", args: ["invoices", JSON.stringify([{ type: "record_header" }, { type: "progress", field: "progress" }])], because: "" },
  ] })) as unknown as typeof AI.askDeps.askAI
  const p = await AI.planApp("Chase my unpaid invoices", undefined, undefined, [], [], { seed: "t" })
  assert.deepEqual(p.notes, [], "no fallback note")
  assert.equal(p.rounds, 0, "no fix round")
  assert.deepEqual(Spec.check(p.spec), [])
  const types = Spec.flatParts(p.spec.screens.flatMap(s => s.parts)).map(x => x.type)
  for (const t of ["numbers", "chart", "form"]) assert.ok((types as string[]).includes(t), t)
  assert.ok(Spec.flatParts(p.spec.lists[0].record ?? []).some(x => x.type === "progress"))
})
