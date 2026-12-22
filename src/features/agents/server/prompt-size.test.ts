// D387 item 3: what an AI agent's run is pushed today, and what it is pushed once its history sits behind my_history
// (AGENTS_TRIM_PUSH=1). Counts the real pieces on a stand-in for viaSocket's memory; no model, no network, no credits.
// Print the table: PROMPT_SIZE=1 npm test -- (or node --test --import tsx --import ./src/test-guard.ts this file).
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "agents-promptsize-"))
type N = { path: string; kind: string; title: string; body: string; status: "active"; source: null }
const spaces = new Map<string, Map<string, N>>()
const space = (s: string) => { let m = spaces.get(s); if (!m) spaces.set(s, (m = new Map())); return m }
const asNote = (n: N) => ({ path: n.path, kind: n.kind, title: n.title, summary: n.title, labels: [], status: n.status, source: n.source, change: "", created_at: "2026-11-26T00:00:00Z", updated_at: "2026-11-26T00:00:00Z" })
let Mem: typeof import("@/features/memory/server/harness"), MS: typeof import("@/features/memory/server/store"), S: typeof import("./store"), C: typeof import("./harness/core"), H: typeof import("./harness/history"), ST: typeof import("./harness/steps"), I: typeof import("./harness/inbox")
let FOLDER = ""

before(async () => {
  const { migrate } = await import("@/server/db")
  MS = await import("@/features/memory/server/store"); Mem = await import("@/features/memory/server/harness")
  S = await import("./store"); C = await import("./harness/core"); H = await import("./harness/history"); ST = await import("./harness/steps"); I = await import("./harness/inbox")
  migrate("memory", (await import("@/features/memory/server")).default.migrations)
  migrate("agents", S.MIGRATIONS)
  FOLDER = (await import("@/server/viasocket")).workspaceId().replace(/[^A-Za-z0-9_.@-]/g, "-")
  Mem.setFactListerForTest(async () => [])
  MS.memForTest(async (method, url, body) => {
    const [route, query = ""] = url.split("?"), q = new URLSearchParams(query), b = (body ?? {}) as Record<string, any>
    if (method === "GET" && route === "/index") return { notes: [...space(q.get("space")!).values()].filter(n => (!q.get("kind") || n.kind === q.get("kind")) && (!q.get("path") || n.path.startsWith(q.get("path")!))).map(asNote) }
    if (method === "GET" && route === "/open") { const n = space(q.get("space")!).get(q.get("path")!); if (!n) throw new Error("not found"); return { note: { ...asNote(n), body: n.body, document: null } } }
    if (method === "POST" && route === "/search") return { prompt: null, results: [] }
    if (method === "PATCH") return {}
    throw new Error(`stand-in: ${method} ${route}`)
  })
})

type Shape = { name: string; notes: number; runs: number; facts: number; handled: number; judged: number }
const SHAPES: Shape[] = [
  { name: "new agent", notes: 0, runs: 0, facts: 0, handled: 0, judged: 0 },
  { name: "typical", notes: 3000, runs: 10, facts: 10, handled: 40, judged: 10 },
  { name: "heavy (20k notes)", notes: 20000, runs: 20, facts: 30, handled: 200, judged: 10 },
]

/** The parts of one run's push for an agent shaped like `s`, in characters. */
async function sizes(s: Shape, lean: boolean) {
  const a = S.createAgent({ kind: "agent", name: s.name, face: "writer", job: "Keep improving the site's search results", apps: ["gmail"], wake: { type: "manual" }, config: { ongoing: true }, build: [] })
  const sp = `${FOLDER}/${a.id}`, put = (p: string, kind: string, text: string) => space(sp).set(p, { path: p, kind, title: text, body: text, status: "active", source: null })
  if (s.notes) put("harness/notes", "note", "Where I left off: ".padEnd(s.notes, "waiting on the order number and the title list. "))
  put("harness/instructions", "doc", "Each run, improve the search titles of the site and report what changed.")
  for (let i = 0; i < s.runs; i++) put(`runs/2026112${i % 10}0900${String(i).padStart(2, "0")}-r${i}`, "note", `Fixed the title of page ${i} and left a note about the next ones`)
  for (let i = 0; i < s.facts; i++) put(`facts/f${i}`, "fact", `The business keeps a lasting fact number ${i} about how its customers like to be answered.`)
  for (let i = 0; i < s.judged; i++) { const r = S.startRun(a.id, "schedule"); S.endRun(r, { status: "done", recap: `run ${i}` }); S.setItem(r, { title: `Fixed titles on batch ${i}`, summary: "", body: "" }); if (i % 2) S.rate(r, "useful", null) }
  S.addHandled(a.id, Array.from({ length: s.handled }, (_, i) => `18c4e${String(i).padStart(10, "0")}`))
  const memory = await Mem.context(a.id, a.job, { ...(lean ? { lean: true } : {}) })
  const core = C.CORE.length, layer = C.agentLayer(a, "").length, ongoing = H.ONGOING.length
  const msg = C.runLayer({ changed: [], now: "Tuesday 1 December, 09:00", task: null, why: "It is your scheduled time. Do your job.", handled: S.handledOf(a.id, 200), record: lean ? "" : S.record(a.id), history: H.historyLine(S.finishedRuns(a.id), true) })
  const tool = JSON.stringify(H.historyTool()).length
  return { core, layer, ongoing, memory: memory.length, message: msg.length, tool, total: core + layer + ongoing + memory.length + msg.length }
}

test("prompt size before and after the trim; the trim only removes, and the tool line is small", async () => {
  const rows: string[] = []
  for (const s of SHAPES) {
    const before = await sizes(s, false), after = await sizes(s, true)
    rows.push(`${s.name.padEnd(20)} before ${String(before.total).padStart(6)} chars (~${Math.round(before.total / 4)} tokens): core ${before.core}, memory ${before.memory}, message ${before.message} | after ${String(after.total).padStart(6)} (~${Math.round(after.total / 4)}): memory ${after.memory}, message ${after.message} | saved ${before.total - after.total} | my_history tool ${before.tool}`)
    assert.ok(after.total <= before.total, `${s.name}: the trim never adds`)
    if (s.notes >= 3000) assert.ok(before.total - after.total >= s.notes - 300, `${s.name}: the notes leave the prompt`)
    assert.ok(before.tool < 900, "the tool's definition is short")
  }
  if (process.env.PROMPT_SIZE) console.log(`\n${rows.join("\n")}\n`)
})
