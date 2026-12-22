// The tier-1 bench's core (`bench.eval.ts`, slice apps-1g) run --dry-style: 2 asks x 2 runs with the model, the choices call, the
// sources call and the catalog all stubbed. Nothing here touches viaSocket or spends a credit (fetch is made to throw and counted).
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "apps-bench-"))
await (await import("@/test-stubs")).offline() // viaSocket answers nothing in tests (test-guard: no real network)
let fetches = 0
globalThis.fetch = (async () => { fetches++; throw new Error("bench test: no network") }) as typeof fetch
let S: typeof import("./store"), Apps: typeof import("../server"), B: typeof import("./bench.eval"), Price: typeof import("@/features/settings/pricing"), RECIPES: typeof import("../recipes").RECIPES

before(async () => {
  const { migrate } = await import("@/server/db")
  migrate("agents", (await import("@/features/agents/server/store")).MIGRATIONS)
  ;(await import("@/features/agents/server/deps")).depsForTest({})
  S = await import("./store"); migrate("apps", S.MIGRATIONS)
  Apps = await import("../server"); B = await import("./bench.eval"); Price = await import("@/features/settings/pricing"); RECIPES = (await import("../recipes")).RECIPES
  ;(await import("./appnames")).catalogDeps.lookUp = async () => true // never the network
  Apps.sourceDeps.early = false
  Apps.sourceDeps.sourcesIn = (async () => []) as typeof Apps.sourceDeps.sourcesIn // the sources call
  ;(await import("./ai")).askDeps.askAI = (async () => { throw new Error("bench test: the model is stubbed off") }) as unknown as typeof import("./ai").askDeps.askAI // any call not stubbed fails loudly
  Apps.choiceDeps.chooseFor = (async () => []) as typeof Apps.choiceDeps.chooseFor // the plain choices
  await new Promise(r => setTimeout(r, 100)) // the price list loads
})

/** A stand-in plan that costs `credits` in the build's own trace and notes the words it was given. */
const stubPlan = (credits: number, briefs: string[] = []) => {
  Apps.planDeps.planApp = (async (words: string, _h: unknown, _f: unknown, _ids: string[], _s: string[], ctx: { tr?: { turn: (w: string, s: number, o: unknown) => void } }) => {
    briefs.push(words)
    ctx.tr?.turn("Plan an app", 1, { usage: { input_tokens: 1000, output_tokens: 200, cost: credits / Price.creditsForAi(1) } })
    return { name: "Bench plan", job: "Stub.", spec: structuredClone(RECIPES[0].spec), notes: [], gaps: [], changes: [] }
  }) as unknown as typeof Apps.planDeps.planApp
}
const tick = (ms = 5) => new Promise<void>(r => setTimeout(r, ms)) // a real macrotask, so the plan's own timers run
const fast = { sleep: () => tick() }
const opts = (o: Partial<import("./bench.eval").Opts> = {}) => ({ runs: 2, asks: [5, 7], cap: 450, planCap: 20, keep: false, ...o }) // keep:false: most tests check the delete; the keep tests say so

test("2 asks x 2 runs: a row each, questions answered with their first choice, every plan passes, nothing left behind", async () => {
  const briefs: string[] = [], posts: { url: string; body: { answers?: Record<string, string> } }[] = [], cards: { open: { key: string; choices: string[] }[] }[] = []
  stubPlan(2, briefs)
  const route = await B.routes()
  const request = async (url: string, init?: RequestInit) => {
    const res = await route(url, init)
    if (init?.method === "POST") posts.push({ url, body: JSON.parse(String(init.body)) })
    else if (/^\/builds\/build-[a-z0-9]+$/.test(url)) cards.push(await res.clone().json())
    return res
  }
  const r = await B.bench(opts(), { ...fast, request })
  assert.equal(r.rows.length, 4)
  assert.deepEqual(r.rows.map(x => [x.ask, x.run]), [[5, 1], [5, 2], [7, 1], [7, 2]])
  assert.ok(r.rows.every(x => x.pass && x.failed.length === 0 && x.credits > 0 && x.questions >= 1), JSON.stringify(r.rows))
  assert.deepEqual(r.perAsk, [{ ask: 5, passed: 2, of: 2, ok: true }, { ask: 7, passed: 2, of: 2, ok: true }])
  assert.equal(r.verdict, "partial") // not 10 asks x 3 runs: no verdict
  // every answer posted is the first choice of the card's open question
  const answered = posts.filter(p => p.body.answers)
  assert.ok(answered.length >= 4)
  const firstChoice = new Map<string, string>()
  for (const c of cards) for (const o of c.open) if (!firstChoice.has(o.key)) firstChoice.set(o.key, o.choices[0])
  for (const p of answered) for (const [k, v] of Object.entries(p.body.answers!)) assert.equal(v, firstChoice.get(k))
  assert.ok(briefs.every(b => b.includes("Just me") || b.includes("Me and my team") || /people/i.test(b))) // the answers reached the plan
  assert.ok(briefs.some(b => b.includes("I add them by hand")))
  assert.ok(!r.md.includes("\u2014")) // no em dash
  assert.match(r.md, /\| ask \| run \| pass \| failed checks \| fix rounds \| questions \| seconds \| credits \|/)
  assert.match(r.md, /Ask 5: 2 of 2/)
  // cleaned up: no build, no draft, no trace
  assert.deepEqual(r.left, [])
  for (const x of r.rows) { assert.equal(S.getBuild(x.build!), undefined); assert.equal(S.getDraft(x.draft!), undefined); assert.equal(S.traceOf(x.build!).length, 0) }
  assert.equal(fetches, 0)
})

test("the cap stops the run before a plan that could pass it; the rest are not run", async () => {
  stubPlan(8)
  const r = await B.bench(opts({ cap: 30, planCap: 20 }), fast)
  // plan 1: 0 + 20 <= 30 runs; plan 2: 8 + 20 <= 30 runs; plan 3: 16 + 20 > 30 stops
  assert.deepEqual(r.rows.map(x => !!x.skipped), [false, false, true, true])
  assert.match(r.stoppedBy ?? "", /^cap: 16 credits spent/)
  assert.ok(r.rows.filter(x => x.skipped).every(x => !x.pass && x.failed[0] === "not run (cap)"))
  assert.equal(r.perAsk.find(p => p.ask === 7)!.ok, false)
  assert.match(r.md, /Stopped early/)
  assert.equal(r.totals.credits, 16)
  assert.equal(r.left.length, 0)
  assert.equal(fetches, 0)
})

test("the ledger counts too: a workspace that already spent past the cap stops the first plan", async () => {
  stubPlan(1)
  const r = await B.bench(opts({ cap: 30, planCap: 20, runs: 1 }), { ...fast, ledger: () => 25 })
  assert.ok(r.rows.every(x => x.skipped))
  assert.match(r.stoppedBy ?? "", /25 credits spent/)
})

test("a plan whose own credits pass the plan cap is a FAIL, 'over plan cap'", async () => {
  stubPlan(8)
  const r = await B.bench(opts({ planCap: 5, cap: 450, runs: 1, asks: [5] }), fast)
  assert.equal(r.rows.length, 1)
  assert.equal(r.rows[0].pass, false)
  assert.ok(r.rows[0].failed.includes("over plan cap"))
  assert.equal(r.perAsk[0].ok, false)
  stubPlan(2)
  const ok = await B.bench(opts({ planCap: 5, runs: 1, asks: [5] }), fast)
  assert.equal(ok.rows[0].pass, true)
})

test("a plan that never lands is a FAIL by the 180 s limit on the injected clock, and its drafts are cleaned", async () => {
  let t = 1_000_000
  Apps.planDeps.planApp = (async () => { throw new Error("the model is down.") }) as unknown as typeof Apps.planDeps.planApp
  const r = await B.bench(opts({ runs: 1, asks: [5] }), { now: () => t, sleep: async () => { t += 60_000; await tick() } })
  assert.equal(r.rows[0].pass, false)
  assert.match(r.rows[0].failed.join(";"), /plan failed|timeout/)
  assert.equal(S.getBuild(r.rows[0].build!), undefined)
})

test("the asks are the spec's ten, word for word", () => {
  assert.equal(B.ASKS.length, 10)
  assert.equal(B.ASKS[4].ask, "Chase my unpaid invoices")
  assert.equal(B.ASKS[3].ask, "Track complaints until they're solved")
  assert.equal(B.ASKS[8].ask, "Orders from my Shopify store: packed, shipped, delivered, and tell me when one is stuck")
  assert.ok(B.ASKS.every(a => !a.ask.includes("\u2014")))
})

test("pacing: past 270 automatic credits in the hour it waits, says so, and goes on under 150 (never bypasses the breaker)", async () => {
  let t = Date.now(), h = 290, slept = 0
  const logs: string[] = [], orig = console.log
  console.log = (...x: unknown[]) => { logs.push(x.join(" ")) }
  try {
    const r = await B.bench(opts({ runs: 1, asks: [5] }), { now: () => t, hour: () => h, sleep: async () => { slept++; t += 60_000; h = slept >= 2 ? 120 : 200; await tick() } })
    assert.equal(r.rows.length, 1)
  } finally { console.log = orig }
  assert.ok(slept >= 2, "it waited until the hour fell under 150")
  assert.ok(logs.some(l => /waiting, 290 automatic credits/.test(l)) && logs.some(l => /going on, 120/.test(l)))
})

test("keep (the default): builds, traces and drafts stay, the file lists every build id and the clean line", async () => {
  stubPlan(2)
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "apps-bench-out-"))
  const r = await B.bench({ runs: 2, asks: [5], cap: 450, planCap: 20, out }, fast) // no keep given: the default keeps
  assert.equal(r.rows.length, 2)
  assert.deepEqual(r.left, [])
  assert.deepEqual(r.kept.map(k => k.build), r.rows.map(x => x.build))
  for (const x of r.rows) { assert.ok(S.getBuild(x.build!)); assert.ok(S.getDraft(x.draft!)); assert.ok(S.traceOf(x.build!).length > 0) }
  const md = fs.readFileSync(r.file!, "utf8")
  assert.match(md, /## Kept builds/)
  for (const x of r.rows) { assert.ok(md.includes(`| ${x.build} |`), "row has its build id"); assert.ok(md.includes(`- ${x.build} (draft ${x.draft})`)) }
  assert.match(md, /Delete them with: npx tsx src\/features\/apps\/server\/bench\.eval\.ts --clean <this results file>/)
  assert.deepEqual(B.keptIn(md), r.rows.map(x => x.build))
  assert.ok(!md.includes("\u2014"))
  await B.clean(r.file!) // tidy up
})

test("--no-keep deletes as before: nothing kept, no Kept builds section", async () => {
  stubPlan(2)
  const r = await B.bench(opts({ runs: 1, asks: [5], keep: false }), fast)
  assert.deepEqual(r.kept, [])
  assert.doesNotMatch(r.md, /Kept builds/)
  assert.equal(S.getBuild(r.rows[0].build!), undefined)
  assert.equal(S.getDraft(r.rows[0].draft!), undefined)
})

test("--clean deletes only the listed Test 1g builds; skips a listed one not named Test 1g, a missing one, and never touches one not listed", async () => {
  stubPlan(2)
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "apps-bench-out-"))
  const r = await B.bench({ runs: 3, asks: [5], cap: 450, planCap: 20, out }, fast)
  const [a, b, c] = r.rows.map(x => x.build!)
  // b is listed but renamed (not a bench build); c is not listed; a is listed and a bench build; one listed id does not exist
  const sess = S.getBuild(b)!; S.saveBuild({ ...sess, name: "My real app" })
  const file = path.join(out, "edited-bench.md")
  fs.writeFileSync(file, `# bench\n\n## Kept builds\n\n- ${a} (draft x)\n- ${b}\n- build-doesnotexist\n\nDelete them with: ...\n\n## Other\n\n- ${c}\n`)
  const before = fetches
  const res = await B.clean(file, fast)
  assert.deepEqual(res.deleted, [a])
  assert.deepEqual(res.skipped.map(k => k.build), [b, "build-doesnotexist"])
  assert.match(res.skipped[0].why, /not a bench build/)
  assert.equal(res.skipped[1].why, "missing")
  assert.equal(S.getBuild(a), undefined)
  assert.ok(S.getBuild(b)); assert.ok(S.getBuild(c)) // the renamed one and the unlisted one stay
  assert.equal(fetches, before) // no model, no network
  await B.clean(r.file!) // tidy up: deletes c (and skips the renamed b)
  S.forgetBuild(b)
})
