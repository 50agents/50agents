// Automations round (22 Nov): after an Undo, Setup showed "Its apps: None" (it was Slack) and the old time. Undo must bring
// back the whole version before: its apps, its schedule, its config. On a throwaway database with stand-ins.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import type { Agent } from "./store"
type Wake = Agent["wake"]

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "agents-undo-apps-"))
let S: typeof import("./store"), K: typeof import("./kinds")

before(async () => {
  const { migrate } = await import("@/server/db")
  S = await import("./store"); K = await import("./kinds")
  migrate("agents", S.MIGRATIONS)
  ;(await import("./deps")).depsForTest({ memory: { setInstructions: async () => {}, instructions: async () => "", removeOwner: async () => {} } as never })
  K.registerKind({ kind: "test-undo", word: "automation", face: "flow", faces: ["writer"], when: "test", async run() { return { status: "done", recap: "ok" } } })
})

test("Undo of the latest change brings back the version before it whole: apps, schedule and config", async () => {
  const nine: Wake = { type: "schedule", days: ["mon", "tue", "wed", "thu", "fri"], time: "09:00" }
  const a = S.createAgent({ kind: "test-undo", name: "Good morning", face: "writer", job: "x", apps: ["slack"], wake: nine, config: { steps: ["dm"] }, build: [] })
  await S.firstVersion(a, "chief")
  const ten = { ...nine, time: "10:00" } as Wake
  await S.change(a.id, { wake: ten }, "chief", "Send at 10am instead of 9am")
  const n = await S.change(a.id, { instructions: "Post good morning in #social" }, "chief", "Post good morning in #social")
  ;(await import("@/server/db")).db.prepare("UPDATE agents_agent SET config = ? WHERE id = ?").run(JSON.stringify({ steps: ["post"] }), a.id)
  await S.amendVersion(a.id, n, "Working out its steps again")
  await S.undo(a.id, n)
  const b = S.getAgent(a.id)!
  assert.deepEqual(b.apps, ["slack"])
  assert.equal((b.wake as { time: string }).time, "10:00")
  assert.deepEqual(b.config, { steps: ["dm"] })
})

test("a change made from a Captain chat says in that chat when its worked-out steps land (noteInChat); one with no chat says nothing", async () => {
  const notes: { chat: string; text: string; link?: string }[] = []
  ;(await import("./deps")).chiefNoteForTest({ noteInChat: (chat, text, o) => { notes.push({ chat, text, link: o?.link }); return true } })
  const a = S.createAgent({ kind: "test-undo", name: "Lead rows", face: "writer", job: "x", apps: ["slack"], wake: { type: "manual" } as Wake, config: {}, build: [] })
  await S.firstVersion(a, "chief")
  const n = await S.change(a.id, { instructions: "Add the company too" }, "chief", "Add the company too")
  S.keepChangeChat(a.id, n, "chief-abcdefgh12")
  await S.amendVersion(a.id, n, "Steps changed: adds the company")
  assert.deepEqual(notes, [{ chat: "chief-abcdefgh12", text: "Lead rows: Steps changed: adds the company. Version 3 is live.".replace("3", String(n)), link: `/agents/${a.id}` }])
  const m = await S.change(a.id, { instructions: "And the city" }, "you", "And the city")
  await S.amendVersion(a.id, m, "Steps changed: adds the city")
  assert.equal(notes.length, 1, "a change from its own screen has no chat to tell")
})
