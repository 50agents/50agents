// apps-1e: a crew member's trial through Agents' trial (`tryCrew`), and a plain agent's trial left as it was. On a throwaway
// database with a stand-in AI agent that calls the step proxy the way the real harness does (no model, no viaSocket).
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "agents-trial-crew-"))
await (await import("@/test-stubs")).offline() // viaSocket answers nothing in tests (test-guard: no real network)
let S: typeof import("./store"), E: typeof import("./engine"), H: typeof import("./harness/steps"), D: typeof import("@/server/db"), AI: typeof import("@/server/ai")
let passed: string[] = [], contexts: { owner: string; task: string; crew: unknown }[] = [], script: (run: number) => Promise<void> = async () => {}, ctxText = "Instructions: do your job. App memory: leads come from Gmail."

const pass = async (p: string) => { passed.push(p); return { status: 200, text: JSON.stringify({ ok: true, found: "3 emails" }) } }
const wait = async (f: () => boolean, ms = 8000) => { for (const until = Date.now() + ms; Date.now() < until && !f();) await new Promise(r => setTimeout(r, 15)) }

before(async () => {
  D = await import("@/server/db"); AI = await import("@/server/ai")
  S = await import("./store"); D.migrate("agents", S.MIGRATIONS)
  ;(await import("./deps")).depsForTest({ memory: { setInstructions: async () => {}, instructions: async () => "", removeOwner: async () => {}, afterRun: async () => {},
    context: async (owner: string, task: string, crew: unknown) => { contexts.push({ owner, task, crew }); return ctxText } } as never })
  H = await import("./harness/steps"); E = await import("./engine")
  const K = await import("./kinds")
  K.registerKind({ kind: "agent", word: "AI agent", face: "ai", faces: ["writer"], when: "test", async run(_a, run) { await script(run.id); return { status: "done", recap: "Worked", item: { title: "Worked", summary: "x", body: "" } } } })
  H.setAsks((key: string) => /send|create|update|add/i.test(key))
})

const lend = (): import("./harness/steps").TrialLend => ({
  redact: (_n, b) => { try { const x = JSON.parse(b) as { app?: string; action?: string; id?: number }; return JSON.stringify({ app: x.app, action: x.action, id: x.id }) } catch { return "{}" } },
  holds: new Set(["remember", "note"]),
  answer: (name, body) => {
    if (name === "records_find") return { held: false, answer: { ok: true, count: 3, sample: true } }
    if (name === "records_add" || name === "records_change") return JSON.parse(body).bad ? { held: false, answer: { ok: false, error: "Give it a Name." } } : { held: true, answer: { ok: true, trial: true, held: true } }
    return null
  },
})
const crewIn = (key: string, over: Partial<import("./engine").CrewTrial> = {}): import("./engine").CrewTrial => ({ key, name: "Keeper", job: "Keeps orders", apps: [], instructions: "Do the duty.", task: "Duty: take orders", lend: lend(), ...over })
const ended = async (r: ReturnType<typeof E.tryCrew>) => { assert.equal(typeof r, "object"); return (r as { done: Promise<import("./engine").Trial> }).done }

test("a plain agent's trial is unchanged: no crew fields, a lent-tool name is not answered by anyone, run_action is held as before", async () => {
  contexts = []; passed = []
  script = async run => {
    await H.step("agents/custom/x", run, {}, JSON.stringify({ q: 1 }), pass) // held, as before
    await H.step("apps/a/agent-1/records_add", run, {}, JSON.stringify({ list: "orders", data: "{}" }), pass) // no lend: goes through as any tool
    await H.step("tasks/run_action", run, {}, JSON.stringify({ app: "gmail", action: "search_emails", inputs: "{}" }), pass) // a read goes through
  }
  const d = S.saveDraft("agent", { name: "Test finder", job: "x", steps: ["x"], apps: [], wake: { type: "manual" }, instructions: "x", asksFirst: [] }, null)
  const t = E.tryDraft(d)
  assert.equal(typeof t, "object")
  await wait(() => E.trialOf(d)?.state !== "running")
  const r = E.trialOf(d)!
  assert.equal(r.state, "done")
  assert.deepEqual(Object.keys(r).sort(), ["credits", "held", "item", "run", "seconds", "startedAt", "state", "steps"], "no field a crew trial adds")
  assert.equal(r.held.length, 1, "the custom tool is held")
  assert.deepEqual(passed, ["apps/a/agent-1/records_add", "tasks/run_action"], "what is not held reaches the tool, exactly as before")
  assert.equal(contexts.length, 0, "a plain trial reads no extra context")
  assert.equal(S.allAgents().filter(a => a.app?.startsWith("trial-")).length, 0, "the hidden agent is removed")
})

test("a crew trial: lent tools answer from samples and never reach the tool, adds and changes are held and counted, the trace keeps no values", async () => {
  contexts = []; passed = []
  script = async run => {
    await H.step("apps/a/agent-9/records_find", run, {}, JSON.stringify({ list: "orders" }), pass)
    await H.step("apps/a/agent-9/records_add", run, {}, JSON.stringify({ list: "orders", data: JSON.stringify({ Name: "Asha Rao secret", email: "asha@example.com" }) }), pass)
    await H.step("apps/a/agent-9/records_change", run, {}, JSON.stringify({ id: 9001, set: JSON.stringify({ Stage: "Won" }) }), pass)
    await H.step("apps/a/agent-9/records_add", run, {}, JSON.stringify({ list: "orders", bad: true, data: "{}" }), pass) // a step that failed
    await H.step("tasks/run_action", run, {}, JSON.stringify({ app: "gmail", action: "send_email", inputs: JSON.stringify({ to: "asha@example.com", body: "Dear Asha secret" }) }), pass) // a send: held
    await H.step("memory/o/agent-9/remember", run, {}, JSON.stringify({ text: "Asha secret likes tea" }), pass) // the memory's write: held
    await H.step("tasks/run_action", run, {}, JSON.stringify({ app: "gmail", action: "search_emails", inputs: "{}" }), pass) // a read goes through
  }
  const t = await ended(E.tryCrew(crewIn("crew-plan1-keeper")))
  assert.equal(t.state, "done")
  assert.deepEqual(passed, ["tasks/run_action"], "only the live read reached a tool; no records tool and no write did")
  const calls = t.calls!
  assert.deepEqual(calls.map(c => [c.tool, c.held, c.ok]), [["records_find", false, true], ["records_add", true, true], ["records_change", true, true], ["records_add", false, false], ["run_action", true, true], ["remember", true, true], ["run_action", false, true]])
  const all = JSON.stringify(calls)
  assert.doesNotMatch(all, /secret|asha@example\.com|Dear Asha/, "the trace keeps no value the model took from their data")
  assert.match(all, /gmail/, "but keeps the app and action")
  assert.equal(S.allAgents().filter(a => a.app?.startsWith("trial-")).length, 0, "hidden agent removed after")
})

test("P115: the crew trial reads its instructions and memory first; a probe shows the context is non-empty, and an empty one stops the trial", async () => {
  contexts = []; passed = []; script = async () => {}
  const t = await ended(E.tryCrew(crewIn("crew-plan2-keeper")))
  assert.equal(contexts.length, 1, "one probe of what the run will read")
  assert.equal(contexts[0].crew, undefined, "a trial's marker is never a Memory owner (P115)")
  assert.match(contexts[0].owner, /^agent-/)
  assert.ok(t.context! > 0 && t.context === ctxText.length, "the probe saw a non-empty context")
  assert.equal(t.state, "done")
  ctxText = ""
  const bad = await ended(E.tryCrew(crewIn("crew-plan3-keeper")))
  assert.equal(bad.state, "failed")
  assert.match(bad.error!, /could not read its instructions/)
  assert.equal(bad.run, undefined, "no run was made without its context")
  ctxText = "Instructions: do your job. App memory: leads come from Gmail."
})

test("the rules of a trial hold for a crew trial: one per key every 3 minutes, the day's count shared, never at 0 credits, stopped at the limit, swept on restart", async () => {
  script = async () => {}
  const ok = await ended(E.tryCrew(crewIn("crew-plan4-keeper")))
  assert.equal(ok.state, "done")
  assert.match(E.tryCrew(crewIn("crew-plan4-keeper")) as string, /tried a moment ago/)
  // the day's count is shared with a plan's trial (kv agents:trials)
  const day = new Date().toISOString().slice(0, 10), was = D.kv.get("agents:trials", { day, n: 0 })
  D.kv.set("agents:trials", { day, n: E.TRIALS_PER_DAY })
  assert.match(E.tryCrew(crewIn("crew-plan5-keeper")) as string, /20 trials today/)
  const d = S.saveDraft("agent", { name: "x", job: "x", steps: ["x"], apps: [], wake: { type: "manual" }, instructions: "x", asksFirst: [] }, null)
  assert.match(E.tryDraft(d) as string, /20 trials today/, "the same count stops a plan's trial")
  D.kv.set("agents:trials", { day, n: 0 })
  // each trial counts one
  await ended(E.tryCrew(crewIn("crew-plan6-keeper")))
  assert.equal(D.kv.get<{ n: number }>("agents:trials", { n: 0 }).n, 1)
  // never at 0 credits
  const off = AI.onGate(() => "You are out of credits.")
  const prev = process.env.CREDITS_OFF; delete process.env.CREDITS_OFF
  try { assert.match(E.tryCrew(crewIn("crew-plan7-keeper")) as string, /out of credits/i) } finally { off(); if (prev) process.env.CREDITS_OFF = prev }
  assert.equal(D.kv.get<{ n: number }>("agents:trials", { n: 0 }).n, 1, "a refused trial is not counted")
  // stopped at the limit, with its own reason
  E.trialLimitForTest(250)
  script = async () => { await new Promise(r => setTimeout(r, 1500)) }
  const slow = await ended(E.tryCrew(crewIn("crew-plan8-keeper")))
  assert.equal(slow.state, "failed")
  assert.match(slow.error ?? "", /took longer than 4 minutes/)
  E.trialLimitForTest(4 * 60_000)
  void was
  // a restart sweeps a hidden trial agent left behind
  const left = S.createAgent({ kind: "agent", name: "Trial of Keeper", face: "writer", job: "x", apps: [], wake: { type: "manual" }, config: { trial: "x" }, build: [], app: "trial-crew-left-keeper" })
  await E.sweepTrials()
  assert.equal(S.getAgent(left.id), undefined)
})

test("a member can be built paused with its reason: its last step waits, it is paused and runs nothing", async () => {
  const d = S.saveDraft("agent", { name: "Keeper", job: "x", steps: ["x"], apps: [], wake: { type: "schedule", days: ["mon"], time: "09:00" }, instructions: "x", asksFirst: [] }, null)
  const a = E.buildFromDraft(d, { pausedBecause: "Its trial did not work: it took 1 of 3 orders." }) as { id: string }
  await wait(() => S.getAgent(a.id)?.status === "paused")
  const m = S.getAgent(a.id)!
  assert.equal(m.status, "paused")
  assert.equal(m.build.find(s => s.key === "first")?.note, "Its trial did not work: it took 1 of 3 orders.")
  assert.equal(S.runsOf(a.id, 5).length, 0, "no run was made")
  const plain = E.buildFromDraft(S.saveDraft("agent", { name: "Other", job: "x", steps: ["x"], apps: [], wake: { type: "manual" }, instructions: "x", asksFirst: [] }, null)) as { id: string }
  await wait(() => S.getAgent(plain.id)?.status === "live")
  assert.equal(S.getAgent(plain.id)?.status, "live", "without the option nothing changes")
})
