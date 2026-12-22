// A build survives a restart (D333, 25 Nov): its checkpoint is kept before each turn and cleared when it ends; the boot
// carries on only the working, recent ones that were carried over fewer than twice, with their work time kept.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { it } from "node:test"
import assert from "node:assert/strict"
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "resume-"))
process.env.WORKSPACE_ID ??= "ws-test-resume"
const { migrate, db } = await import("@/server/db")
const S = await import("./store")
migrate("automations", S.MIGRATIONS)
const B = await import("./builder")

const by = { name: "Orders", kind: "automation", id: "agent-1", crew: [] }
const cp = (over: Record<string, unknown> = {}) => ({ memo: { build: "x", plan: null }, message: "Write the plan.", by, elapsedMs: 61_000, resumes: 0, ...over })
const age = (id: string, min: number) => db.prepare("UPDATE automations_build SET updated_at = ? WHERE id = ?").run(new Date(Date.now() - min * 60_000).toISOString(), id)

it("a checkpoint is kept while a build works and cleared when it ends in any state", () => {
  for (const [id, end] of [["r-ready", { state: "ready" as const, result: {} }], ["r-fail", { state: "failed" as const, error: "x" }], ["r-ask", { state: "asking" as const, question: "?" }]] as const) {
    S.newBuild(id, { name: id })
    assert.equal(S.setResume(id, cp()), true)
    assert.equal(S.hasResume(id), true)
    S.setBuild(id, end)
    assert.equal(S.hasResume(id), false, id)
    assert.equal(S.setResume(id, cp()), false, "an ended build is never revived by a late checkpoint")
  }
  S.newBuild("r-cards", { name: "cards" })
  S.setResume("r-cards", cp())
  S.askSetup("r-cards", { cards: [] }, {}, "Pick")
  assert.equal(S.hasResume("r-cards"), false)
  S.newBuild("r-orphan", { name: "o" })
  S.setResume("r-orphan", cp())
  age("r-orphan", 5)
  S.failOrphans(() => false, "x")
  assert.equal(S.hasResume("r-orphan"), false)
})

it("a restart carries on only working, recent builds carried over fewer than twice, and counts each", () => {
  for (const id of ["c-ok", "c-old", "c-twice", "c-none", "c-once", "c-done"]) S.newBuild(id, { name: id, job: "j", steps: [], instructions: "i", apps: [] })
  S.setResume("c-ok", cp())
  S.setResume("c-old", cp()); age("c-old", 16)
  S.setResume("c-twice", cp({ resumes: 2 }))
  S.setResume("c-once", cp({ resumes: 1 }))
  S.setResume("c-done", cp()); S.setBuild("c-done", { state: "ready", result: {} })
  const seen: { id: string; message: string; elapsedMs: number; resumes: number }[] = []
  const got = B.resumeBuilds((id, _w, _b, r) => { seen.push({ id, message: r.message, elapsedMs: r.elapsedMs, resumes: r.resumes }) })
  assert.deepEqual(got.sort(), ["c-ok", "c-once"])
  const ok = seen.find(x => x.id === "c-ok")!
  assert.equal(ok.elapsedMs, 61_000, "the work time so far carries over")
  assert.equal(ok.resumes, 1)
  assert.equal(seen.find(x => x.id === "c-once")!.resumes, 2)
  assert.ok(ok.message.startsWith(B.RESTART_NOTE) && ok.message.endsWith("Write the plan."), "the same message, after the restart note")
  assert.match(B.RESTART_NOTE, /may or may not have run/)
  // counted in the row, so a build that keeps dying on boot is not carried on for ever
  assert.equal(S.resumable().find(x => x.id === "c-ok")!.cp.resumes, 1)
  assert.deepEqual(B.resumeBuilds(() => {}).sort(), ["c-ok"], "the second restart carries c-ok once more (1 < 2), c-once is now at 2")
  assert.deepEqual(B.resumeBuilds(() => {}), [], "and then none")
  assert.ok(S.getBuild("c-ok")!.progress.includes("50agents restarted, carrying on where it was"))
  // the ones not carried on fail as cut off, with the plain words, and not before the boot has carried on
  assert.deepEqual(B.failCutOff(), [], "nothing fails as cut off until the boot has run")
  B.markCarried()
  db.prepare("UPDATE automations_build SET updated_at = ?").run(new Date(Date.now() - 5 * 60_000).toISOString())
  const failed = B.failCutOff()
  assert.ok(failed.includes("c-old") && failed.includes("c-twice") && failed.includes("c-none"))
  assert.match(S.getBuild("c-twice")!.error!, /restarted/)
})

it("a change waiting on its build is followed again after a restart, once, and lands what its build made", async () => {
  const { resumeChanges } = await import("./resume")
  S.setPending({ agent: "a-wait", build: "b-wait", old: { plan: 1 }, version: 3, by: "care" })
  S.setPending({ agent: "a-done", build: "b-done", old: {}, version: 4, by: null })
  S.setPendingResult("a-done", { ok: true, what: "x", version: 4, test: null })
  S.setPending({ agent: "a-gone", build: "b-gone", old: {} })
  assert.equal(S.pendingCount(), 2, "the one with a result is no longer in flight")
  const landed: string[] = [], followed: { agent: string; by?: string; r: unknown }[] = [], dropped: string[] = []
  const go = () => resumeChanges<string>({
    pending: S.pendingChanges(), following: a => a === "a-busy", exists: a => a !== "a-gone", asking: () => false,
    // the stubbed end of the build: the landing runs on what it made
    land: async p => { landed.push(`${p.agent}/${p.build}/v${p.version}`); return "landed" },
    follow: (agent, work, by) => { void work.then(r => followed.push({ agent, by, r })) }, drop: a => { dropped.push(a); S.dropPending(a) }, claim: S.claimPending,
  })
  assert.deepEqual(go().sort(), ["a-done", "a-wait"])
  await new Promise(r => setImmediate(r))
  assert.deepEqual(landed, ["a-wait/b-wait/v3"], "landed once; the one already landed is not landed again")
  assert.deepEqual(followed.find(f => f.agent === "a-wait"), { agent: "a-wait", by: "care", r: "landed" })
  assert.deepEqual(followed.find(f => f.agent === "a-done")!.r, { ok: true, what: "x", version: 4, test: null }, "its chat line is said from the kept result")
  assert.deepEqual(dropped, ["a-gone"])
  S.dropPending("a-wait")
  assert.equal(S.pendingChanges().some(p => p.agent === "a-wait"), false)
})

it("a Run now or a try cut off by a restart is finished into the same run row, once, and a try says how it went", async () => {
  const { recoverOne } = await import("./recover")
  const R = await import("./run")
  type D = Parameters<typeof recoverOne>[1]
  const agent = { id: "a-run", name: "Orders", status: "paused", config: { plan: { steps: [], starts: [] } } }
  const fr = { flowHitId: "hit-1", createdAt: new Date(Date.now() - 60_000).toISOString(), status: "success", steps: [], console: {}, results: {}, input: {} }
  const ended: { run: number; status: string; recap?: string }[] = [], said: string[] = [], off: string[] = []
  const base = (history: unknown[], over: Partial<D> = {}) => ({
    agent: (id: string) => (id === "a-run" ? agent : null),
    history: async () => history,
    found: async () => ({ status: "done" as const, recap: "Added 1 row." }),
    end: (_a: string, run: number, r: { status: string; recap?: string }) => { ended.push({ run, status: r.status, recap: r.recap }); return true },
    after: (row: { kind: string; run: number }, _a: unknown, r: { recap?: string }) => { said.push(`${row.kind}:${row.run}:${r.recap}`) },
    switchOff: async (_a: unknown, id: string) => { off.push(id) },
    sleep: async () => {}, now: Date.now,
    ...over,
  } as unknown as D)
  const row = (run: number, kind: "now" | "try", hit: string | null, only = false) => {
    S.addWaiting({ run, agent: "a-run", why: kind === "try" ? R.TRY_WHY : "now", scriptId: "script-1", since: new Date(Date.now() - 90_000).toISOString(), kind, meta: { sample: false, sent: "now", ...(only ? { only } : {}) } })
    if (hit) S.waitingHit(run, hit)
    return S.waitingRows().find(w => w.run === run)!
  }
  // found by the hit it already had: the same run row is ended with the result; the wait is gone; the sync is left alone no more
  assert.equal(await recoverOne(row(41, "try", "hit-1"), base([fr])), "found")
  assert.deepEqual(ended, [{ run: 41, status: "done", recap: "Added 1 row." }])
  assert.deepEqual(said, ["try:41:Added 1 row."], "a try gets its words")
  assert.equal(S.waitingRows().length, 0)
  assert.deepEqual(R.waitsAlive(), { now: 0, try: 0 })
  // no hit known (a flow started by a call): the first run made after it started is taken in, and claimed so the sync skips it
  assert.equal(await recoverOne(row(42, "now", null, true), base([fr])), "found")
  assert.equal(S.claimHit("hit-1", "a-run", "2026-11-25"), false, "its hit is claimed: the sync cannot record it a second time")
  assert.deepEqual(off, ["script-1"], "a flow switched on only for this run is switched off again")
  assert.equal(ended.at(-1)!.run, 42)
  assert.equal(said.at(-1), "now:42:Added 1 row.")
  // nothing found within the time: it ends honestly, as failed, never left running
  let t = Date.now()
  const lost = await recoverOne(row(43, "now", null), base([], { now: () => (t += 4 * 60_000), sleep: async () => {} }))
  assert.equal(lost, "lost")
  assert.deepEqual(ended.at(-1), { run: 43, status: "failed", recap: R.LOST_WORDS })
  assert.match(R.LOST_WORDS, /restarted/)
  // an automation deleted meanwhile: the wait is simply dropped
  S.addWaiting({ run: 44, agent: "a-none", why: "now", scriptId: "s", since: new Date().toISOString(), kind: "now", meta: { sample: false, sent: "now" } })
  assert.equal(await recoverOne(S.waitingRows()[0], base([])), "gone")
  assert.equal(S.waitingRows().length, 0)
  // while a wait is carried on the sync leaves its runs alone, and the count shows it
  const len = ended.length
  let during: unknown
  await recoverOne(row(45, "try", "hit-1"), base([fr], { found: async () => { during = R.waitsAlive(); return { status: "done", recap: "ok" } } }))
  assert.deepEqual(during, { now: 0, try: 1 })
  assert.equal(ended.length, len + 1)
  assert.equal(R.forSync({ createdAt: new Date().toISOString() }, "2026-01-01T00:00:00Z", new Date(Date.now() - 90_000).toISOString()), false)
})

it("the deploy's count adds up everything in flight and says what it is made of", async () => {
  const { inFlight } = await import("./resume")
  assert.deepEqual(inFlight({ builds: 1, changes: 2, runs: 3, tries: 4 }), { building: 10, builds: 1, changes: 2, runs: 3, tries: 4 })
  assert.equal(inFlight({ builds: 0, changes: 0, runs: 0, tries: 0 }).building, 0)
  const R = await import("./run")
  const end = R.trackWait("now"), endTry = R.trackWait("try")
  assert.deepEqual(R.waitsAlive(), { now: 1, try: 1 })
  end(); end(); endTry()
  assert.deepEqual(R.waitsAlive(), { now: 0, try: 0 }, "ending twice counts once")
})

it("two claims on the same row: only one wins (review, 26 Nov: an old and a new server overlapping in a deploy)", () => {
  // a build's checkpoint: the claim writes restarts + 1 only while the row still holds what was read
  S.newBuild("k-build", { name: "k", job: "j", steps: [], instructions: "i", apps: [] })
  S.setResume("k-build", cp())
  const read = S.resumable().find(x => x.id === "k-build")!
  assert.equal(S.claimResume("k-build", read.raw, { ...read.cp, resumes: 1 }), true)
  assert.equal(S.claimResume("k-build", read.raw, { ...read.cp, resumes: 1 }), false, "the second server read the same checkpoint and loses")
  assert.equal(S.resumable().find(x => x.id === "k-build")!.cp.resumes, 1, "counted once")
  // through resumeBuilds: a second reader holding the old checkpoint cannot carry it on again
  S.newBuild("k-two", { name: "k2", job: "j", steps: [], instructions: "i", apps: [] })
  S.setResume("k-two", cp())
  const stale = S.resumable().find(x => x.id === "k-two")!
  assert.deepEqual(B.resumeBuilds(() => {}).includes("k-two"), true)
  assert.equal(S.claimResume("k-two", stale.raw, { ...stale.cp, resumes: 1 }), false)
  // a change waiting on its build
  S.setPending({ agent: "k-agent", build: "k-b", old: {} })
  assert.equal(S.claimPending("k-agent"), true)
  assert.equal(S.claimPending("k-agent"), false, "claimed: the other server skips it")
  db.prepare("UPDATE automations_pending SET claimed_at = ? WHERE agent = 'k-agent'").run(new Date(Date.now() - S.CLAIM_LEASE_MS - 1000).toISOString())
  assert.equal(S.claimPending("k-agent"), true, "a claim older than its lease (its owner died) can be taken")
  assert.equal(S.claimPending("k-agent"), false)
  // a wait for viaSocket's run
  S.addWaiting({ run: 9001, agent: "k-agent", why: "now", scriptId: "s", since: new Date().toISOString(), kind: "now", meta: { sample: false, sent: "now" } })
  assert.equal(S.claimWaiting(9001), true)
  assert.equal(S.claimWaiting(9001), false)
  db.prepare("UPDATE automations_waiting SET claimed_at = ? WHERE run = 9001").run(new Date(Date.now() - S.CLAIM_LEASE_MS - 1000).toISOString())
  assert.equal(S.claimWaiting(9001), true)
  S.dropPending("k-agent"); S.dropWaiting(9001)
})

it("the boot's pickers skip what another server already claimed", async () => {
  const { resumeChanges } = await import("./resume")
  const { recoverWaits } = await import("./recover")
  S.setPending({ agent: "p-mine", build: "b1", old: {} })
  S.setPending({ agent: "p-theirs", build: "b2", old: {} })
  assert.equal(S.claimPending("p-theirs"), true)
  const landed: string[] = []
  const got = resumeChanges<string>({ pending: S.pendingChanges().filter(p => p.agent.startsWith("p-")), following: () => false, exists: () => true, asking: () => false,
    land: async p => { landed.push(p.agent); return "x" }, follow: () => {}, drop: S.dropPending, claim: S.claimPending })
  assert.deepEqual(got, ["p-mine"])
  S.addWaiting({ run: 9101, agent: "gone", why: "now", scriptId: "s", since: new Date().toISOString(), kind: "now", meta: { sample: false, sent: "now" } })
  S.addWaiting({ run: 9102, agent: "gone", why: "now", scriptId: "s", since: new Date().toISOString(), kind: "now", meta: { sample: false, sent: "now" } })
  assert.equal(S.claimWaiting(9102), true)
  const seen: string[] = []
  const d = { agent: (id: string) => { seen.push(id); return null } } as never
  await Promise.all(recoverWaits(d))
  assert.equal(seen.length, 1, "only the unclaimed wait was carried on")
  S.dropPending("p-mine"); S.dropPending("p-theirs"); S.dropWaiting(9102)
})

it("the direct path, a build's start and the moment after the cards each carry on across a restart (direct checkpoints, 26 Nov)", () => {
  const plan = { starts: [{ type: "schedule", say: "Mondays" }], title: { fixed: "t" }, steps: [] }
  for (const id of ["d-direct", "d-start", "d-answers"]) S.newBuild(id, { name: id, job: "j", steps: [], instructions: "i", apps: [] })
  S.setResume("d-direct", cp({ direct: plan, chose: "Their choices." }))
  S.setResume("d-start", { phase: "start", memo: null, message: "", by: { name: "x", kind: "agent", id: "draft-abc12345" }, elapsedMs: 0, resumes: 0 })
  S.setResume("d-answers", { phase: "answers", memo: null, message: "", by: { name: "x", kind: "agent", id: "draft-abc12345" }, elapsedMs: 0, resumes: 0 })
  const seen = new Map<string, { phase?: string; direct?: unknown; chose?: string; resumes: number }>()
  const got = B.resumeBuilds((id, _w, _b, r) => { seen.set(id, { phase: r.phase, direct: r.direct, chose: r.chose, resumes: r.resumes }) })
  for (const id of ["d-direct", "d-start", "d-answers"]) assert.ok(got.includes(id), id)
  assert.deepEqual(seen.get("d-direct")!.direct, plan, "the no-AI path keeps its plan, so it runs write_plan's test again")
  assert.equal(seen.get("d-direct")!.chose, "Their choices.")
  assert.equal(seen.get("d-start")!.phase, "start")
  assert.equal(seen.get("d-answers")!.phase, "answers")
  for (const id of ["d-direct", "d-start", "d-answers"]) {
    assert.equal(seen.get(id)!.resumes, 1)
    assert.ok(S.getBuild(id)!.progress.includes("50agents restarted, carrying on where it was"), `${id}: the mark the next live proof reads`)
  }
})
