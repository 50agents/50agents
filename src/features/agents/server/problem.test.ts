// The loop audit (24 Nov, after a Care and automations loop burned 1,860 credits): when the person tells an agent's chat its
// work is wrong, every kind gets the card, and Care starts only on the person's tap. Nothing here starts a fix by itself.
// On a throwaway database with a stand-in Care.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "agents-problem-"))
let S: typeof import("./store"), E: typeof import("./engine")

before(async () => {
  const { migrate } = await import("@/server/db")
  S = await import("./store")
  migrate("agents", S.MIGRATIONS)
  ;(await import("./deps")).depsForTest({ activity: { receipt: () => {} } })
  E = await import("./engine")
})

const make = (kind: string) => S.createAgent({ kind, name: `Test ${kind}`, face: "writer", job: "x", apps: [], wake: { type: "manual" }, config: {}, build: [] })

test("an automation, an app and an AI agent all get the card; no fix starts without the tap", async () => {
  for (const kind of ["automation", "app", "agent", "browser"]) {
    const a = make(kind), offered: string[] = []
    let started = 0
    const care = { offerFix: async (id: string) => { offered.push(id); return `need-${kind}` }, fixInBackground: () => { started++; return true } }
    const r = await E.onProblem(a, "It keeps skipping my invoices", "", care)
    assert.equal(r.need, `need-${kind}`)
    assert.deepEqual(offered, [a.id])
    assert.equal(started, 0, `${kind}: no fix starts from the chat model's word`)
    const m = S.messagesOf(a.id).at(-1)!
    assert.equal(m.need, `need-${kind}`, "the card sits under its line in the chat")
  }
})

test("without Care, it says so and opens nothing", async () => {
  const a = make("automation")
  const r = await E.onProblem(a, "Broken", "Sorry about that.", null)
  assert.equal(r.need, undefined)
  assert.match(r.reply, /Care is not in this copy/)
  assert.equal(S.messagesOf(a.id).length, 0)
})
