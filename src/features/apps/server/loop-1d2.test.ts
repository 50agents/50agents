// Slice 1d-2 (items 4, 7, 8): the plan in checked turns (at most 3 fix rounds, then one question), the plan card's line from the
// trace, and the plan turn's terser ops. The model is stubbed; nothing here touches viaSocket or spends a credit.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "apps-1d2-"))
await (await import("@/test-stubs")).offline() // viaSocket answers nothing in tests (test-guard: no real network)
let S: typeof import("./store"), Apps: typeof import("../server"), AI: typeof import("./ai"), T: typeof import("./trace"), Rec: typeof import("../recipes"), N: typeof import("./appnames"), Core: typeof import("@/server/ai"), O: typeof import("../ops")

before(async () => {
  const { migrate } = await import("@/server/db")
  migrate("agents", (await import("@/features/agents/server/store")).MIGRATIONS)
  ;(await import("@/features/agents/server/deps")).depsForTest({})
  S = await import("./store"); migrate("apps", S.MIGRATIONS)
  Apps = await import("../server"); AI = await import("./ai"); T = await import("./trace"); Rec = await import("../recipes"); N = await import("./appnames"); Core = await import("@/server/ai"); O = await import("../ops")
  N.catalogDeps.lookUp = async () => true // never the network
  await new Promise(r => setTimeout(r, 100)) // the price list loads
})

const planJson = (o: { recipe?: string; ops?: unknown[] } = {}) => JSON.stringify({ recipe: o.recipe ?? "invoices", name: "Invoices", job: "Chase unpaid invoices.", ops: o.ops ?? [] })
const stubModel = (answers: string[], seen: string[] = []) => {
  AI.askDeps.askAI = (async (p: { message: string; threadId: string }, o: { by: never; what: string }) => {
    seen.push(p.message)
    Core.reportUsage({ by: o.by, what: o.what, usage: { input_tokens: 1200, output_tokens: 300, cost: 0.004 }, threadId: p.threadId })
    return answers[Math.min(seen.length - 1, answers.length - 1)]
  }) as unknown as typeof AI.askDeps.askAI
}
const bad = { op: "remove_field", args: ["invoices", "zzz"], because: "" } // no such field: apply() says so in words
const good = { op: "add_field", args: ["invoices", "Phone|phone"], because: "f1" }
const newBuild = () => { const id = S.newBuildId(); S.saveBuild({ id, chat: null, recipe: "invoices", name: "", ask: "chase my unpaid invoices", facts: [], draft: null, status: "understanding", note: null }); return id }

// ---- item 4: checked turns ----

test("a plan failing a check is fixed in round 2, and only the failure is said back", async () => {
  const id = newBuild(), tr = T.tracer(id), seen: string[] = []
  stubModel([planJson({ ops: [bad] }), planJson({ ops: [good] })], seen)
  const p = await AI.planApp("chase my unpaid invoices", "invoices", undefined, ["f1"], [], { tr })
  assert.equal(seen.length, 2)
  assert.match(seen[1], /Your last answer did not work: No field "zzz"/)
  for (const passed of ["Sends ask first", "Schedules read", "Fields a duty reads exist", "Duty apps are real"]) assert.ok(!seen[1].includes(passed), `the round does not mention what passed: ${passed}`)
  assert.ok(p.spec.lists[0].fields.some(f => f.label === "Phone")) // the fixed answer is what is built
  assert.equal(p.asked, false)
  assert.deepEqual(p.changes, [{ what: "Added Phone to Invoices", because: "f1" }])
  const rows = S.traceOf(id), turns = rows.filter(r => r.kind === "turn")
  assert.equal(turns.length, 2) // every round is a trace row: turn, seconds, tokens, credits
  assert.ok(turns.every(r => r.tokensOut === 300 && typeof r.seconds === "number" && typeof r.credits === "number" && r.credits > 0))
  assert.match(T.planLine(rows)!, /1 check fixed/) // "Parts check" failed in round 1 and passes in round 2
})

test("a plan failing 3 fix rounds ends with one plain question on the card and no further call", async () => {
  const id = newBuild(), tr = T.tracer(id), seen: string[] = []
  stubModel([planJson({ ops: [bad] })], seen)
  const p = await AI.planApp("chase my unpaid invoices", "invoices", undefined, [], [], { tr })
  assert.equal(seen.length, 1 + AI.MAX_FIX_ROUNDS) // the answer and 3 fix rounds, never a fifth
  assert.equal(AI.MAX_FIX_ROUNDS, 3)
  assert.equal(p.asked, true)
  assert.equal(p.notes.length, 1) // one question
  assert.match(p.notes[0], /\?$/)
  assert.match(p.notes[0], /No field "zzz"/)
  assert.deepEqual(p.spec, Rec.recipeOf("invoices")!.spec) // the recipe as it is can still be built
  assert.equal(S.traceOf(id).filter(r => r.kind === "turn").length, 4)
  assert.ok(!/—/.test(p.notes[0])) // no em dash
})

test("the rounds stop at once when the answer passes; a value from their data that is no option gets one fix round, then code adds it", async () => {
  const seen: string[] = []
  stubModel([planJson()], seen)
  await AI.planApp("chase my unpaid invoices", "invoices")
  assert.equal(seen.length, 1)
  const sm = { source: "Orders", app: "google-sheets", ok: true, rows: [{ Status: "Chasing" }], words: "Read 1 item." }
  const seen2: string[] = []
  stubModel([planJson()], seen2)
  const p = await AI.planApp("chase my unpaid invoices", "invoices", undefined, [], [], { samples: [sm] })
  assert.equal(seen2.length, 2) // not 4: code can add the value itself
  assert.ok(p.spec.lists[0].fields.find(f => f.key === "status")!.options!.includes("Chasing"))
})

// ---- item 8: terser ops ----

/** The long ops (today's shape) that make a recipe's spec from nothing. */
const longOps = (spec: import("../spec").AppSpec): import("../ops").Op[] => [
  // names and labels are the keys, so the keys the parts and duties point at come out the same from nothing
  ...spec.lists.map(l => ({ op: "add_list" as const, name: l.key, one: l.one, fields: l.fields.map(f => ({ label: f.key, type: f.type, options: f.options ?? null, currency: f.currency ?? null, to: f.to ?? null })) })),
  ...spec.screens.map(s => ({ op: "add_screen" as const, name: s.name, parts: JSON.stringify(s.parts) })),
  { op: "set_overview" as const, numbers: JSON.stringify(spec.overview) },
  ...(spec.crew ?? []).flatMap(m => (m as import("../spec").Member).duties.map(d => ({ op: "add_duty" as const, name: m.name, member: { kind: m.kind, ...d } as never }))),
]
const EMPTY = { lists: [], screens: [], overview: [] } as import("../spec").AppSpec

test("the terser ops expand to the same spec as today's ops, for each recipe, from nothing", () => {
  for (const r of Rec.RECIPES) {
    const long = longOps(r.spec)
    const today = O.apply(EMPTY, long).spec
    const terse = O.apply(EMPTY, O.expandOps(long.map(O.toTerse))).spec
    assert.deepEqual(terse, today, r.key)
    const asJson = JSON.parse(JSON.stringify(long.map(O.toTerse))) // as the model sends it: strings only
    assert.deepEqual(O.apply(EMPTY, O.expandOps(asJson)).spec, today, r.key)
  }
})

test("the terser ops expand to the same spec as today's ops, for every kind of change on a recipe", () => {
  for (const r of Rec.RECIPES) {
    const l = r.spec.lists[0], status = l.fields.find(f => f.type === "choice")
    const duty = (r.spec.crew ?? [])[0]?.duties[0]
    const long: import("../ops").Op[] = [
      { op: "add_field", list: l.key, label: "Price", type: "money", currency: "GBP" },
      { op: "add_field", list: l.key, label: "Kind", type: "choice", options: ["A", "B"] },
      { op: "add_field", list: l.key, label: "Note two", type: "long" },
      { op: "change_field", list: l.key, field: "Price", label: "Cost", currency: "EUR" },
      ...(status ? [{ op: "change_field" as const, list: l.key, field: status.key, options: [...(status.options ?? []), "Parked"] }] : []),
      { op: "remove_field", list: l.key, field: "Note two" },
      { op: "add_list", name: "Notes", one: "Note", fields: [{ label: "Title", type: "text" }, { label: "About", type: "link", to: l.key }] },
      { op: "change_screen", screen: r.spec.screens[0].key, name: "Renamed" },
      { op: "add_screen", name: "Everything", parts: [{ type: "table", list: l.key, columns: [l.title] }] },
      { op: "remove_screen", screen: "Everything" },
      { op: "set_overview", numbers: [{ label: "All", list: l.key }] },
      ...(duty ? [{ op: "change_duty" as const, field: duty.title, member: { title: "Renamed duty" } as never }, { op: "rename_member" as const, field: r.spec.crew![0].name, name: "Pat" }] : []),
    ]
    const today = O.apply(r.spec, long).spec
    assert.deepEqual(O.apply(r.spec, O.expandOps(JSON.parse(JSON.stringify(long.map(O.toTerse))))).spec, today, r.key)
  }
})

test("a terse op as the model writes it: fields as label|type with options, currency or list after", () => {
  const base = Rec.recipeOf("invoices")!.spec
  const ops = O.expandOps([
    { op: "add_field", args: ["invoices", "Stage|choice|New|Won"], because: "f2" },
    { op: "add_field", args: ["invoices", "Fee|money|GBP"], because: "" },
    { op: "add_list", args: ["Clients", "Client", "Name|text", "Email|email"], because: "" },
    { op: "add_field", args: ["invoices", "Client link|link|clients"], because: "" },
  ])
  const f = O.apply(base, ops).spec.lists[0].fields
  assert.deepEqual(f.find(x => x.key === "stage")!.options, ["New", "Won"])
  assert.equal(f.find(x => x.key === "fee")!.currency, "GBP")
  assert.equal(f.find(x => x.key === "client_link")!.to, "clients")
  assert.throws(() => O.apply(base, O.expandOps([{ op: "add_field", args: ["nope", "X|text"], because: "" }])), /No list/) // a bad op says why, in words
  assert.deepEqual(O.expandOps([]), [])
  assert.equal(O.expandOp({ op: "add_field", args: ["invoices", "X|text"], because: "f9" }).because, "f9")
})

test("the plan turn's ops are smaller: three keys an op, not seventeen mostly null", () => {
  const ops: import("../ops").Op[] = [ // what a plan that differs from its recipe by a few small changes looks like
    { op: "add_field", list: "leads", label: "Price", type: "money", currency: "GBP" },
    { op: "add_field", list: "leads", label: "Kind", type: "choice", options: ["Cake", "Cupcakes"] },
    { op: "change_field", list: "leads", field: "stage", options: ["New", "Won"] },
    { op: "remove_field", list: "leads", field: "notes" },
    { op: "rename_member", field: "Keeper", name: "Pat" },
  ]
  const old = JSON.stringify(ops.map(o => ({ list: null, field: null, screen: null, name: null, one: null, label: null, type: null, options: null, currency: null, to: null, fields: null, parts: null, numbers: null, member: null, because: null, ...o })))
  const now = JSON.stringify(ops.map(O.toTerse))
  assert.ok(now.length < old.length * 0.6, `${now.length} against ${old.length}`)
})

// ---- item 7: the plan card line, from the trace ----

test("the plan card says what it read, the checks fixed and about the credits, all from the trace", async () => {
  const id = newBuild(), tr = T.tracer(id)
  tr.read("Orders sheet", 5, 1.2); tr.read("Gmail", 3, 0.8)
  tr.check("Parts check", false); tr.check("Choices fit the options", true)
  tr.check("Parts check", true); tr.check("Choices fit the options", true) // one failed, then passed: fixed
  tr.check("Schedules read", false); tr.check("Schedules read", false) // never fixed: not counted
  tr.turn("Plan an app", 10, { usage: { input_tokens: 10, output_tokens: 5, cost: 0.02 } })
  const rows = S.traceOf(id)
  const line = T.planLine(rows)!
  assert.equal(line, "Read 5 rows from Orders sheet and 3 items from Gmail. 1 check fixed.")
  assert.doesNotMatch(line!, /credit/i, "no credit view on the card")
  assert.ok(T.sumOf(rows).credits > 1)
  assert.equal(T.planLine([]), null)
  assert.ok(!/—/.test(line))
  assert.match(T.planLine([{ kind: "turn", what: "Plan an app", seconds: 1, credits: null, items: null, ok: true }])!, /^No checks needed fixing\.$/) // nothing read, no credits known: only what is true

  // the card gets it from the build: the line comes with the plan once it has a draft
  const draft = S.saveDraft({ name: "Invoices", job: "x", ask: "x", spec: structuredClone(Rec.recipeOf("invoices")!.spec), chat: null, file: undefined })
  S.saveBuild({ ...S.getBuild(id)!, draft, status: "planned" })
  const api = Apps.default.api as { request: (u: string, init?: RequestInit) => Response | Promise<Response> }
  const body = await (await api.request(`/builds/${id}`)).json() as { line: string | null }
  assert.equal(body.line, T.planLine(S.traceOf(id))) // whatever the trace holds now (the card's own calls add to it)
  assert.match(body.line!, /^Read 5 rows from Orders sheet and 3 items from Gmail\. 1 check fixed\.$/)
})

// ---- 1d-2c: the live first-turn failure (26 Nov): a recipe's Source choice cut to the one place they named ----

test("a choice cut to one option (the live failing shape) passes on the first try: the prompt says 2 or more, code adds Other, no fix round", async () => {
  const prompts: string[] = [], seen: string[] = []
  const one = { op: "change_field" as const, args: ["leads", "source", "options=Gmail"], because: "f1" }
  stubModel([planJson({ recipe: "leads", ops: [one] })], seen)
  const wrapped = AI.askDeps.askAI
  AI.askDeps.askAI = (async (p: { prompt: string }, o: never) => { prompts.push(p.prompt); return (wrapped as unknown as (p: unknown, o: unknown) => Promise<string>)(p, o) }) as unknown as typeof AI.askDeps.askAI
  const p = await AI.planApp("track enquiries from my Gmail", "leads", undefined, ["f1"], [])
  assert.match(prompts[0], /A choice always has at least 2 options/)
  assert.equal(seen.length, 1, "one plan call, no fix round")
  assert.equal(p.rounds, 0)
  assert.deepEqual(p.spec.lists[0].fields.find(f => f.key === "source")?.options, ["Gmail", "Other"])
  // the parts check's rule is never relaxed: a flat op with one option still fails apply()
  assert.throws(() => O.apply(Rec.recipeOf("leads")!.spec, [O.expandOp(one)]), /at least 2 options/)
})

test("a choice the plan cuts to one option keeps \"Other\" in code, so the first try passes check()", async () => {
  const { expandOps } = await import("../ops")
  const [a] = expandOps([{ op: "change_field", args: ["Leads", "Source", "options=Gmail"], because: "" }])
  assert.deepEqual(a.options, ["Gmail", "Other"])
  const [b] = expandOps([{ op: "add_field", args: ["Leads", "Channel|choice|Email"], because: "" }])
  assert.deepEqual(b.options, ["Email", "Other"])
  const [c] = expandOps([{ op: "change_field", args: ["Leads", "Source", "options=Gmail|Website"], because: "" }])
  assert.deepEqual(c.options, ["Gmail", "Website"])
})
