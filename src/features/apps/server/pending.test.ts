// Slice 1h, P54: a record change tied to a send waits for that send. Tasks' `sendOfNeed` is a stand-in (no model, no network).
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "apps-pending-"))
let AS: typeof import("@/features/agents/server/store"), Apps: typeof import("../server"), S: typeof import("./store"), R: typeof import("../recipes"), P: typeof import("./pending")

before(async () => {
  await (await import("@/test-stubs")).offline()
  const m = await import("@/server/db")
  AS = await import("@/features/agents/server/store"); m.migrate("agents", AS.MIGRATIONS)
  ;(await import("@/features/agents/server/deps")).depsForTest({})
  S = await import("./store"); m.migrate("apps", S.MIGRATIONS)
  const act = await import("@/features/activity/server"); m.migrate("activity", (act.default as { migrations: string[] }).migrations)
  Apps = await import("../server"); R = await import("../recipes"); P = await import("./pending")
})

const app = () => AS.createAgent({ kind: "app", name: "Invoices", face: "sorter", job: "Invoices", apps: [], wake: { type: "manual" }, config: structuredClone(R.recipeOf("invoices")!.spec) as unknown as Record<string, unknown>, build: [] })
const MEMBER: import("./store").By = { kind: "agent", name: "Collector" }
let n = 0
const invoice = (a: { id: string }) => S.addRecord(a.id, "invoices", { number: `INV-${++n}`, client: "Acme", status: "Sent" }, { kind: "you", name: "Asha" })
const ask = (a: ReturnType<typeof app>, id: number, need?: string) => Apps.recordsDo(a, MEMBER, "change", { id, set: JSON.stringify({ status: "Reminded" }), ...(need ? { need } : {}) }, { crew: "agent-x" })
/** A change with need, made while that send still waits on the person as agent-x's own (what records_change requires since the seam
 *  check); the stub as set by the test then says how the send ended. */
const change = (a: ReturnType<typeof app>, id: number, need?: string) => {
  const keep = P.pendingDeps.sendOfNeed
  if (need && typeof keep === "function") P.pendingDeps.sendOfNeed = (x: string) => (x === need ? { status: "needs", owner: "agent-x" } : keep(x))
  try { return ask(a, id, need) } finally { P.pendingDeps.sendOfNeed = keep }
}
const statusOf = (a: { id: string }, id: number) => S.getRecord(a.id, id)!.data.status
const notes = (a: { id: string }, id: number) => S.storyOf(a.id, id).filter(c => c.what === "note").map(c => String((c.after as { note?: string } | null)?.note))
const stub = (m: Record<string, { status: string; runAt?: string | null } | null>) => { P.pendingDeps.sendOfNeed = (id: string) => (id in m ? m[id] : null) }
const DAY = 86_400_000

test("without Tasks' export, need is refused with a plain reason and nothing is applied or kept", () => {
  P.pendingDeps.sendOfNeed = null
  const a = app(), r = invoice(a)
  const out = change(a, r.id, "need-abc")
  assert.equal(out.ok, false); assert.equal(out.error, P.CANT_HOLD)
  assert.equal(statusOf(a, r.id), "Sent"); assert.equal(S.pendingOf(a.id).length, 0)
})

test("a change with need is kept, not made, and says it waits; without need it is made at once as before", () => {
  stub({})
  const a = app(), r = invoice(a), r2 = invoice(a)
  const out = change(a, r.id, "need-1")
  assert.equal(out.ok, true); assert.equal(out.next, P.HELD)
  assert.equal(statusOf(a, r.id), "Sent")
  const p = S.pendingOf(a.id); assert.equal(p.length, 1); assert.deepEqual(p[0].by, MEMBER); assert.deepEqual(p[0].set, { status: "Reminded" })
  assert.equal(change(a, r2.id).ok, true); assert.equal(statusOf(a, r2.id), "Reminded")
  assert.equal(Apps.recordsDo(a, { kind: "chief", name: "Captain" }, "change", { id: r.id, set: "{}", need: "need-1" }, { chat: "chief-1234567890abcdef" }).ok, false) // Captain has no sends
  assert.equal(change(a, r.id, "bad id!").ok, false)
})

test("done: the change is made as the member who asked, one story row and one note; approved then failed: never applied", () => {
  const a = app(), r = invoice(a), r2 = invoice(a)
  stub({ "need-ok": { status: "done" }, "need-bad": { status: "failed" } })
  change(a, r.id, "need-ok"); change(a, r2.id, "need-bad")
  Apps.recordsDo(a, MEMBER, "find", { list: "invoices" }, { crew: "agent-x" }) // reading the records settles them
  assert.equal(statusOf(a, r.id), "Reminded")
  const rows = S.storyOf(a.id, r.id)
  assert.equal(rows.filter(c => c.what === "changed" && (c.after as { status?: string } | null)?.status === "Reminded").length, 1)
  assert.ok(rows.filter(c => c.what === "changed").every(c => c.by.name === "Collector"))
  assert.deepEqual(notes(a, r.id), ["Made after your yes, once the email went."])
  assert.equal(statusOf(a, r2.id), "Sent"); assert.deepEqual(notes(a, r2.id), ["Not made: the send failed."])
  assert.equal(S.pendingOf(a.id).length, 0)
  P.settlePending(a.id); assert.equal(notes(a, r.id).length, 1) // settled once only
})

test("declined and cancelled drop with a note saying which", () => {
  const a = app(), r = invoice(a), r2 = invoice(a)
  stub({ "need-d": { status: "declined" }, "need-c": { status: "cancelled" } })
  change(a, r.id, "need-d"); change(a, r2.id, "need-c"); P.settlePending()
  assert.equal(statusOf(a, r.id), "Sent"); assert.deepEqual(notes(a, r.id), ["Not made: you declined the send."])
  assert.deepEqual(notes(a, r2.id), ["Not made: the send was cancelled."]); assert.equal(S.pendingOf(a.id).length, 0)
})

test("needs, running, held (under a day) and a send scheduled for later keep waiting", () => {
  const a = app(), recs = [invoice(a), invoice(a), invoice(a), invoice(a)]
  const later = new Date(Date.now() + 3600_000).toISOString()
  stub({ "need-n": { status: "needs" }, "need-r": { status: "running" }, "need-h": { status: "held" }, "need-s": { status: "scheduled", runAt: later } })
  ;["need-n", "need-r", "need-h", "need-s"].forEach((id, i) => change(a, recs[i].id, id))
  P.settlePending(a.id)
  assert.equal(S.pendingOf(a.id).length, 4); for (const r of recs) assert.equal(statusOf(a, r.id), "Sent")
  P.settlePending(a.id, Date.now() + 5 * DAY) // days later: `needs` and `running` still keep; the card waits in Needs you
  assert.deepEqual(S.pendingOf(a.id).map(p => p.need).sort(), ["need-n", "need-r"])
})

test("a record never waits forever: held over a day and scheduled over a day past its time drop with 'the send never went'; a scheduled one just past its time keeps", () => {
  const a = app(), r = invoice(a), r2 = invoice(a), r3 = invoice(a)
  const past = (ms: number) => new Date(Date.now() - ms).toISOString()
  stub({ "need-h": { status: "held" }, "need-o": { status: "scheduled", runAt: past(2 * DAY) }, "need-j": { status: "scheduled", runAt: past(3600_000) } })
  change(a, r.id, "need-h"); change(a, r2.id, "need-o"); change(a, r3.id, "need-j")
  P.settlePending(a.id, Date.now() + 2 * 3600_000); assert.equal(S.pendingOf(a.id).length, 3 - 1) // r2 is over a day past its time; r is under a day old
  P.settlePending(a.id, Date.now() + 2 * DAY)
  assert.deepEqual(S.pendingOf(a.id).map(p => p.need), [])
  for (const x of [r, r2, r3]) assert.equal(statusOf(a, x.id), "Sent")
  assert.deepEqual(notes(a, r.id), ["Not made: the send never went."]); assert.deepEqual(notes(a, r2.id), ["Not made: the send never went."])
})

test("a send Tasks does not know keeps for 7 days, then drops with a note; Tasks throwing keeps; settling never throws", () => {
  const a = app(), r = invoice(a), r2 = invoice(a)
  stub({}); change(a, r.id, "need-gone")
  P.settlePending(a.id, Date.now() + 6 * DAY); assert.equal(S.pendingOf(a.id).length, 1)
  P.settlePending(a.id, Date.now() + 8 * DAY); assert.equal(S.pendingOf(a.id).length, 0); assert.match(notes(a, r.id)[0], /^Not made: the send is gone/)
  stub({}); change(a, r2.id, "need-boom")
  P.pendingDeps.sendOfNeed = () => { throw new Error("db busy") }
  assert.doesNotThrow(() => P.settlePending(a.id, Date.now() + 9 * DAY)); assert.equal(S.pendingOf(a.id).length, 1)
  S.removeRecord(a.id, r2.id, MEMBER); stub({ "need-boom": { status: "done" } })
  assert.doesNotThrow(() => P.settlePending(a.id)); assert.equal(S.pendingOf(a.id).length, 0) // the record was removed meanwhile: dropped with a note
})

test("the loader finds Tasks' export, or says it is missing; the tool and the member words carry need, within the description limit", async () => {
  P.pendingDeps.sendOfNeed = undefined
  P.pendingDeps.load = async () => ({ sendOfNeed: () => ({ status: "done" }) }); await P.loadSend(); assert.equal(P.canHold(), true)
  P.pendingDeps.sendOfNeed = undefined; P.pendingDeps.load = async () => ({}); await P.loadSend(); assert.equal(P.canHold(), false)
  P.pendingDeps.load = async () => { throw new Error("no") }; await P.loadSend(); assert.equal(P.canHold(), false)
  const t = Apps.recordsTools("agent-x").find(x => x.name === "records_change")!
  assert.ok(JSON.stringify(t.fields).includes('"need"'))
  assert.ok(t.description.length < 1000, String(t.description.length))
  const spec = R.recipeOf("invoices")!.spec, m = spec.crew![0]
  assert.match(Apps.memberInstructionsFor("Invoices", spec, m as never), /pass the same need to records_change too/)
  assert.match(m.duties![0].does, /Reminded with records_change and the send's need id, never before/)
})

test("P70, at records_change: need must be a send that exists, still waits (needs or held) and is this member's own; else refused and nothing kept", () => {
  const a = app(), r = invoice(a)
  stub({ "need-own": { status: "held", owner: "agent-x" } as never, "need-other": { status: "needs", owner: "agent-y" } as never, "need-done": { status: "done", owner: "agent-x" } as never })
  const unknown = ask(a, r.id, "need-made-up"), other = ask(a, r.id, "need-other"), done = ask(a, r.id, "need-done")
  assert.equal(unknown.ok, false); assert.match(String(unknown.error), /No send of yours/)
  assert.equal(other.ok, false); assert.match(String(other.error), /not one of yours/)
  assert.equal(done.ok, false); assert.match(String(done.error), /no longer waiting \(done\)/)
  assert.equal(S.pendingOf(a.id).length, 0); assert.equal(statusOf(a, r.id), "Sent")
  assert.equal(ask(a, r.id, "need-own").ok, true); assert.equal(S.pendingOf(a.id).length, 1)
})

test("deleting the app forgets its pending changes", () => {
  const a = app(), r = invoice(a)
  stub({}); change(a, r.id, "need-z"); assert.equal(S.pendingOf(a.id).length, 1)
  S.forgetApp(a.id); assert.equal(S.pendingOf(a.id).length, 0)
})
