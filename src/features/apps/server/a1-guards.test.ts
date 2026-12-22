// A1 guards (26 Nov): no Care loop (P103 shape), a restart is never silent (P106), deploys wait for app builds, the app's
// chat on our own history, duty apps checked against the catalog (P70). Stand-ins for the AI and the catalog.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "apps-a1-"))
let AS: typeof import("@/features/agents/server/store"), Apps: typeof import("../server"), S: typeof import("./store"), G: typeof import("./guards")
let N: typeof import("./appnames"), R: typeof import("../recipes"), W: typeof import("@/server/workspace"), AI: typeof import("./ai"), kv: typeof import("@/server/db").kv

before(async () => {
  const { migrate, kv: k } = await import("@/server/db"); kv = k
  AS = await import("@/features/agents/server/store")
  migrate("agents", AS.MIGRATIONS)
  ;(await import("@/features/agents/server/deps")).depsForTest({})
  S = await import("./store"); migrate("apps", S.MIGRATIONS)
  Apps = await import("../server")
  G = await import("./guards"); N = await import("./appnames"); R = await import("../recipes"); W = await import("@/server/workspace"); AI = await import("./ai")
  N.catalogDeps.lookUp = async () => true // never the network
})

const newApp = (spec = structuredClone(R.recipeOf("leads")!.spec)) => AS.createAgent({ kind: "app", name: "Leads", face: "sorter", job: "Leads", apps: [], wake: { type: "manual" }, config: spec as unknown as Record<string, unknown>, build: [] })
const api = () => Apps.default.api as { request: (u: string, init?: RequestInit) => Response | Promise<Response> }
const chat = async (id: string, message: string) => (await api().request(`/${id}/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message }) })).json() as Promise<{ reply: string; need?: string; version: number | null }>
const asked = (out: Partial<Awaited<ReturnType<typeof AI.chatApp>>>) => (async () => ({ reply: "ok", what: null, ops: [], missing: null, problem: null, ...out })) as typeof AI.chatApp

test("1. Care's own change that fails is never handed back to Care, and one hand-off per 6 hours", async () => {
  const app = newApp(), now = Date.now()
  // the model says "problem" for a change Care asked for: plain words, no card, and Care is marked as the maker
  Apps.chatDeps.chatApp = asked({ problem: "the duty fails", reply: "Care will look into it." })
  const r = await Apps.changeAppAs(app.id, "make the duty work", "care")
  assert.equal(r, G.CARE_STOPPED)
  assert.equal(G.careMadeRecently(app.id), true)
  // so a problem the person raises right after gets words, not a Needs you card
  const said = await chat(app.id, "it is broken")
  assert.equal(said.need, undefined)
  assert.match(said.reply, /Care made the last change/)
  // 6 hours on, it may go; after a hand-off, not again until 6 hours pass
  assert.equal(G.handToCare(app.id, now + 7 * 3_600_000).ok, true)
  G.markHandedToCare(app.id, now)
  assert.equal(G.mayHandToCare(app.id, now + 3_600_000), false)
  assert.equal(G.mayHandToCare(app.id, now + 6 * 3_600_000 + 1), true)
  const other = newApp()
  assert.equal(G.handToCare(other.id).ok, true)
  G.markHandedToCare(other.id)
  Apps.chatDeps.chatApp = asked({ problem: "x" })
  assert.match((await chat(other.id, "broken again")).reply, /already took a fix/)
})

test("2. a restart cuts off plans and crew members in plain words", async () => {
  const now = Date.now()
  assert.deepEqual(G.cutOffPlans({ a: new Date(now - 120_000).toISOString(), b: new Date(now - 10_000).toISOString(), c: new Date(now - 120_000).toISOString() }, id => id === "c", now), ["a"])
  const app = newApp()
  assert.deepEqual(G.cutOffMembers({ updatedAt: new Date(now - 5 * 60_000).toISOString(), busy: false, missing: [{ key: "x", hasError: false }, { key: "y", hasError: true }] }, now), ["x"])
  assert.deepEqual(G.cutOffMembers({ updatedAt: new Date(now - 5 * 60_000).toISOString(), busy: true, missing: [{ key: "x", hasError: false }] }, now), [])
  assert.deepEqual(G.cutOffMembers({ updatedAt: new Date(now - 5_000).toISOString(), busy: false, missing: [{ key: "x", hasError: false }] }, now), [])
  // a session marked planning that nothing is running becomes failed with Try again; its card sees it
  const id = S.newBuildId()
  S.saveBuild({ id, chat: null, recipe: null, name: "T", ask: "track my leads", facts: [], draft: null, status: "understanding", note: null, sources: [] })
  G.markPlanning(id, now - 120_000)
  // and the crew of the app: members with no agent and no error get the restart error
  Apps.failCutOff(now + 5 * 60_000)
  const s = S.getBuild(id)!
  assert.equal(s.planFailed, 1)
  assert.match(s.note ?? "", /Try again/)
  assert.deepEqual(G.planningMarks()[id], undefined)
  const keys = R.recipeOf("leads")!.spec.crew!.map(m => m.key)
  for (const k of keys) assert.equal(Apps.crewError(app.id, k)?.error, G.RESTART_CREW_WORDS)
  assert.equal(Apps.retryable([{ key: "x", at: new Date(now - 11 * 60_000).toISOString(), tries: 0 }], now).length, 1)
})

test("3. GET /admin/building counts plans, crews and chat changes, for the operator or the test login only", async () => {
  assert.equal((await api().request("/admin/building")).status, 403)
  const who = { id: "smoke", name: "s", email: "s@x", role: "Owner" } as never
  const read = () => W.inWorkspace(W.ws(), who, async () => (await api().request("/admin/building")).json() as Promise<{ building: number; plans: number; crews: number; changes: number }>)
  assert.deepEqual(await read(), { building: 0, plans: 0, crews: 0, changes: 0 })
  const app = newApp()
  let release!: () => void
  Apps.chatDeps.chatApp = (async () => { await new Promise<void>(r => (release = r)); return { reply: "ok", what: null, ops: [], missing: null, problem: null } }) as typeof AI.chatApp
  const going = Apps.changeAppAs(app.id, "x", "chief")
  await new Promise(r => setTimeout(r, 20))
  assert.deepEqual(await read(), { building: 1, plans: 0, crews: 0, changes: 1 })
  release(); await going
  assert.equal((await read()).building, 0)
})

test("4. the chat sends a fresh thread and our own last 10 messages, fenced, without the one being answered", async () => {
  const app = newApp()
  for (let i = 1; i <= 12; i++) S.addMessage(app.id, i % 2 ? "you" : "app", `line ${i}`)
  const sent: { message: string; threadId: string }[] = []
  Apps.chatDeps.chatApp = ((a, m, r, o) => { sent.push({ message: JSON.stringify(o?.history?.map(x => x.text)), threadId: "" }); return asked({})(a, m, r, o) }) as typeof AI.chatApp
  await chat(app.id, "line 13 now")
  await chat(app.id, "and again")
  const first = JSON.parse(sent[0].message) as string[]
  assert.equal(first.length, 10)
  assert.equal(first[0], "line 3"); assert.equal(first.at(-1), "line 12")
  assert.ok(!first.includes("line 13 now"))
  assert.ok(JSON.parse(sent[1].message).includes("line 13 now"))
  // the prompt part: fenced as data, and every call gets its own thread
  const block = AI.chatHistory("Leads", [{ role: "you", text: "hi" }, { role: "app", text: "hello" }])
  assert.match(block, /Person: hi\nLeads: hello/); assert.match(block, /\[DATA-[0-9a-f]+\]/)
  assert.equal(AI.chatHistory("Leads", []), "")
  assert.notEqual(AI.chatThread("a"), AI.chatThread("a"))
})

test("5. a duty naming a made-up app is refused with a way to fix it; real and unknown answers pass", async () => {
  const spec = structuredClone(R.recipeOf("leads")!.spec)
  spec.crew![0].duties[0].apps = ["spreadsheet"]
  N.catalogDeps.lookUp = async s => s !== "spreadsheet"
  N.catalogDeps.nearest = async () => "google_sheets"
  const bad = await N.appProblems(spec)
  assert.equal(bad.length, 1)
  assert.match(bad[0], /"spreadsheet" is not an app; did you mean google_sheets\?/)
  // already in the app before: not asked again; unknown (null): lets it through
  assert.deepEqual(await N.appProblems(spec, spec), [])
  N.catalogDeps.lookUp = async () => null
  assert.deepEqual(await N.appProblems(spec), [])
  // through the chat: the change is refused, the model gets the words and the app is unchanged
  N.catalogDeps.lookUp = async s => s !== "spreadsheet"
  const app = newApp()
  const ops = [{ op: "change_duty", field: R.recipeOf("leads")!.spec.crew![0].duties[0].title, member: JSON.stringify({ apps: ["spreadsheet"] }) }]
  Apps.chatDeps.chatApp = asked({ ops: ops as never, what: "use a spreadsheet" })
  const r = await Apps.changeAppAs(app.id, "use a spreadsheet", "chief")
  assert.match(String(r), /not an app/)
  N.catalogDeps.lookUp = async () => true
})
