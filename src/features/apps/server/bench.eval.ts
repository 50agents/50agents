// The apps 1g tier-1 bench (product/specs/apps-1g-bench.md): 10 asks x 3 runs = 30 plans through the builder's REAL server path,
// the way Captain drives it: a build session opened by the build_app route, every open card question answered with its first choice
// through the card's own route (a tap), then the plan runs on its own (sample reads, checked turns, fix rounds) until the plan card
// or a failure. It never taps Build it. Each plan is read from the build's own trace. Not part of `npm test`.
//
// Run (REAL model, real credits, costs about 14 credits a plan, so about 420 for the 30; needs the manager's go-ahead):
//   WORKSPACE_ID=ws-c10001 PORT=5350 npx tsx src/features/apps/server/bench.eval.ts --runs 3
// Options: --runs N (default 3)  --asks 1,5,7 (pick asks)  --cap <credits> (default 450, the tier's hard stop)
//          --plan-cap <credits> (default 20, a plan past it is cut off from the count and FAILS as "over plan cap")  --dry
//          --no-keep (delete every build at the end)  --clean <results file> (delete the kept builds that file lists)
// --dry: the model, viaSocket's calls and the catalog are stubbed, on a throwaway data folder: no network and no credit.
// It runs in this process (no server is started, PORT is only the spec's habit): the card's routes are called in-process.
// Output: a markdown table printed and written to evals/apps/results/<date-time>-bench.md, then 3 of 3 lines and the pass bar.
// A plan that overruns the 180 s limit is counted as a FAIL but cannot be cancelled: the bench waits for it to settle (up to 60 s
// more) before cleaning up, and says so if one is still running.
// KEEP IS THE DEFAULT (--no-keep deletes at the end, as before): the run still leaves every build (so nothing keeps spending) and waits
// for plans still going, but keeps each build, its trace and its draft, and the results file lists them under "Kept builds". Why: a cost
// question needs the trace (1g tier 1 lost ask 9's trace to the end-of-run delete). Delete them later, with no model call:
//   npx tsx src/features/apps/server/bench.eval.ts --clean evals/apps/results/<date-time>-bench.md
// --clean deletes exactly the builds listed in that file's "Kept builds" section, and only those named "Test 1g ..."; it prints what
// it deleted and what it skipped (missing, or not a bench build), and exits 0.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"

/** The 10 asks, word for word (spec "The 10 asks"). `recipe` is the closest recipe Captain would pass to build_app (none for 7 to 10). */
export const ASKS: { n: number; ask: string; recipe?: string }[] = [
  { n: 1, ask: "Track sales leads that come in to my Gmail and follow up until they reply", recipe: "leads" },
  { n: 2, ask: "I need a simple CRM for my sales", recipe: "leads" },
  { n: 3, ask: "I want a simple ticket desk for support emails", recipe: "requests" },
  { n: 4, ask: "Track complaints until they're solved", recipe: "requests" },
  { n: 5, ask: "Chase my unpaid invoices", recipe: "invoices" },
  { n: 6, ask: "Remind clients before invoices are due", recipe: "invoices" },
  { n: 7, ask: "My salon: clients book appointments, my 4 stylists see their day, clients get a reminder the day before" },
  { n: 8, ask: "Track hiring: candidates, interview stages, and a note after each interview" },
  { n: 9, ask: "Orders from my Shopify store: packed, shipped, delivered, and tell me when one is stuck" },
  { n: 10, ask: "Track the equipment we rent out: who has it, when it is due back, and chase late returns" },
]

export const PLAN_LIMIT_S = 180
const POLL_MS = 1500
const SETTLE_S = 60

export type Opts = { runs: number; asks: number[]; cap: number; planCap: number; dry?: boolean; out?: string
  /** Keep every build, trace and draft at the end (default true; false deletes them). */
  keep?: boolean }
export type Row = {
  ask: number; run: number; pass: boolean; skipped?: boolean; failed: string[]; fixRounds: number; questions: number; seconds: number; credits: number
  build?: string; draft?: string | null
}
export type Result = { rows: Row[]; perAsk: { ask: number; passed: number; of: number; ok: boolean }[]; totals: { plans: number; passed: number; credits: number; seconds: number }
  stoppedBy: string | null; verdict: "PASS" | "FAIL" | "partial"; md: string; left: string[]; kept: { build: string; draft: string | null }[]; file?: string }
export type Deps = {
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  /** Credits the workspace's ledger shows spent since `iso`, when reachable; null when not. */
  ledger?: (iso: string) => number | null
  /** Automatic spend in the breaker's hour, when reachable: the bench paces itself under it, never bypasses it. */
  hour?: () => number | null
  /** The card's routes, in-process; default the apps feature's own api. */
  request?: (url: string, init?: RequestInit) => Response | Promise<Response>
}

/** The apps feature's own routes, in-process: build_app is its tool hook (what viaSocket calls for Captain), everything else the card's api. */
export async function routes() {
  type H = { request: (u: string, init?: RequestInit) => Response | Promise<Response> }
  const f = (await import("../server")).default as unknown as { api: H; hooks: H }
  return (url: string, init?: RequestInit) => (url.startsWith("/build_app") ? f.hooks : f.api).request(url, init)
}

/** Pacing under D323's breaker: wait past PACE_HIGH automatic credits in the hour, go on under PACE_LOW, looking every PACE_POLL_MS. */
export const PACE_HIGH = 270, PACE_LOW = 150, PACE_POLL_MS = 60_000
const round = (n: number) => Math.round(n * 100) / 100

type Caller = <T,>(method: "GET" | "POST", url: string, body?: unknown) => Promise<T>
/** Leave the build (the card's own route) and wait up to SETTLE_S for a plan still going; true when it is still planning. */
async function leaveAndSettle(call: Caller, sleep: (ms: number) => Promise<void>, build: string): Promise<boolean> {
  await call("POST", `/builds/${build}/leave`)
  for (let t = 0; t < SETTLE_S * 1000 / POLL_MS; t++) {
    const c = await call<{ planning: boolean }>("GET", `/builds/${build}`).catch(() => null)
    if (!c || !c.planning) break
    await sleep(POLL_MS)
  }
  const c = await call<{ planning: boolean }>("GET", `/builds/${build}`).catch(() => null)
  return !!c?.planning
}

/** The build ids a results file lists under "Kept builds" (and only there). */
export function keptIn(md: string): string[] {
  const at = md.indexOf("## Kept builds"); if (at < 0) return []
  const rest = md.slice(at + "## Kept builds".length), end = rest.search(/\n## /)
  const ids: string[] = []
  for (const line of (end < 0 ? rest : rest.slice(0, end)).split("\n")) { const m = line.match(/^- (build-[a-z0-9]+)\b/); if (m && !ids.includes(m[1])) ids.push(m[1]) }
  return ids
}

/** --clean: delete exactly the builds the file's "Kept builds" section lists, and only the ones named "Test 1g ...". No model call. */
export async function clean(file: string, deps: Pick<Deps, "sleep" | "request"> = {}): Promise<{ deleted: string[]; skipped: { build: string; why: string }[] }> {
  const S = await import("./store")
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>(r => setTimeout(r, ms)))
  const request = deps.request ?? (await routes())
  const call: Caller = async <T,>(method: "GET" | "POST", url: string, body?: unknown): Promise<T> =>
    (await request(url, method === "GET" ? undefined : { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) })).json() as Promise<T>
  const deleted: string[] = [], skipped: { build: string; why: string }[] = []
  for (const id of keptIn(fs.readFileSync(file, "utf8"))) {
    const b = S.getBuild(id)
    if (!b) { skipped.push({ build: id, why: "missing" }); continue }
    if (!b.name.startsWith("Test 1g")) { skipped.push({ build: id, why: `not a bench build (named "${b.name}")` }); continue }
    if (await leaveAndSettle(call, sleep, id)) { skipped.push({ build: id, why: "still planning" }); continue }
    S.forgetBuild(id); deleted.push(id)
  }
  return { deleted, skipped }
}

export async function bench(opts: Opts, deps: Deps = {}): Promise<Result> {
  const S = await import("./store"), { sumOf } = await import("./trace"), apps = await import("../server")
  const now = deps.now ?? Date.now, sleep = deps.sleep ?? ((ms: number) => new Promise<void>(r => setTimeout(r, ms)))
  const request = deps.request ?? (await routes())
  const ledger = deps.ledger ?? (() => null), hour = deps.hour ?? (() => null)
  const call = async <T,>(method: "GET" | "POST", url: string, body?: unknown): Promise<T> =>
    (await request(url, method === "GET" ? undefined : { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) })).json() as Promise<T>

  type Card = { id: string; draft: string | null; failed: boolean; planning: boolean; note: string | null; asked?: string
    open: { key: string; choices: string[] }[]; connect: string[]; asks?: { source: string }[] }
  const chosen = ASKS.filter(a => opts.asks.includes(a.n))
  const startedIso = new Date(now()).toISOString()
  const rows: Row[] = [], made: { build: string; draft: string | null }[] = []
  let spent = 0, stoppedBy: string | null = null

  const traceSpent = () => round(rows.reduce((n, r) => n + r.credits, 0))
  const spentNow = () => Math.max(traceSpent(), round(ledger(startedIso) ?? 0))

  for (const a of chosen) for (let run = 1; run <= opts.runs; run++) {
    // pacing (manager, 27 Nov): the bench is automatic spend, so D323's breaker (300 an hour) applies; past PACE_HIGH it waits
    // until the hour's automatic spend is under PACE_LOW (the breaker clears at 150), and says so
    if (!stoppedBy && (hour() ?? 0) > PACE_HIGH) {
      console.log(`bench: waiting, ${hour()} automatic credits in the last hour (over ${PACE_HIGH}); going on under ${PACE_LOW}`)
      while ((hour() ?? 0) >= PACE_LOW) await sleep(PACE_POLL_MS)
      console.log(`bench: going on, ${hour()} automatic credits in the last hour`)
    }
    // spend guard: the next plan could cost up to plan-cap, so stop when that could pass the tier's cap
    spent = spentNow()
    if (!stoppedBy && spent + opts.planCap > opts.cap) stoppedBy = `cap: ${spent} credits spent, the next plan could pass ${opts.cap} (plan cap ${opts.planCap})`
    if (stoppedBy) { rows.push({ ask: a.n, run, pass: false, skipped: true, failed: ["not run (cap)"], fixRounds: 0, questions: 0, seconds: 0, credits: 0 }); continue }

    const t0 = now(), failed: string[] = [], seenKeys = new Map<string, number>()
    const started = await call<{ session?: string; error?: string }>("POST", "/build_app", { ask: a.ask, said: a.ask, name: `Test 1g ${a.n}-${run}`, ...(a.recipe ? { recipe: a.recipe } : {}) })
    const id = started.session
    if (!id) { rows.push({ ask: a.n, run, pass: false, failed: [`build_app: ${started.error ?? "no session"}`], fixRounds: 0, questions: 0, seconds: 0, credits: 0 }); continue }
    let card: Card
    for (;;) {
      card = await call<Card>("GET", `/builds/${id}`)
      if (card.draft) break
      if (card.failed) { failed.push(`plan failed: ${(card.note ?? "").slice(0, 120)}`); break }
      if ((now() - t0) / 1000 > PLAN_LIMIT_S) { failed.push(`timeout (${PLAN_LIMIT_S} s)`); break }
      if (card.open.length) { // a tap on the first choice of each open question, as the card's own route takes it
        const stuck = card.open.find(o => (seenKeys.get(o.key) ?? 0) >= 3)
        if (stuck) { failed.push(`question "${stuck.key}" not accepted`); break }
        for (const o of card.open) seenKeys.set(o.key, (seenKeys.get(o.key) ?? 0) + 1)
        await call("POST", `/builds/${id}`, { answers: Object.fromEntries(card.open.map(o => [o.key, o.choices[0]])) })
        continue
      }
      if (card.connect?.length) { await call("POST", `/builds/${id}`, { skip: card.connect }); continue } // an app not connected: Skip for now
      if (card.asks?.length) { await call("POST", `/builds/${id}`, { skipPick: card.asks.map(x => x.source) }); continue } // a pick the bench cannot make: Skip for now
      await sleep(POLL_MS)
    }
    // the build's own trace
    const trace = S.traceOf(id), sum = sumOf(trace)
    const last = new Map<string, boolean>()
    for (const r of trace) if (r.kind === "check") last.set(r.what, r.ok !== false)
    for (const [name, ok] of last) if (!ok) failed.push(name)
    const fixRounds = Math.max(0, trace.filter(r => r.kind === "turn" && r.what === "Plan an app").length - 1)
    const built = S.getBuild(id)
    if (card.draft && built?.asked) failed.push(`fix rounds ran out (asked a question after ${fixRounds})`)
    if (sum.credits > opts.planCap) failed.push("over plan cap")
    rows.push({ ask: a.n, run, pass: failed.length === 0, failed, fixRounds, questions: seenKeys.size, seconds: round(sum.seconds), credits: sum.credits, build: id, draft: card.draft })
    made.push({ build: id, draft: card.draft })
    console.log(`bench: ask ${a.n} run ${run} ${failed.length ? "FAIL" : "PASS"} ${sum.credits} credits ${round(sum.seconds)}s, ${spentNow()} spent so far${failed.length ? ` (${failed.join("; ")})` : ""}`)
  }

  // clean up: leave each build (the card's own route) and wait for a plan still going, so nothing keeps spending; then, unless kept
  // (the default), delete what the bench made
  const keep = opts.keep !== false
  const left: string[] = [], kept: { build: string; draft: string | null }[] = []
  for (const m of made) {
    const planning = await leaveAndSettle(call, sleep, m.build)
    if (planning) { left.push(m.build); continue }
    if (keep) { kept.push({ build: m.build, draft: S.getBuild(m.build)?.draft ?? m.draft }); continue }
    const d = S.getBuild(m.build)?.draft
    S.forgetBuild(m.build)
    if (d && S.getDraft(d)) left.push(d)
  }

  const perAsk = chosen.map(a => { const mine = rows.filter(r => r.ask === a.n), passed = mine.filter(r => r.pass).length; return { ask: a.n, passed, of: opts.runs, ok: passed === opts.runs } })
  const full = chosen.length === ASKS.length && opts.runs >= 3
  const okAsks = perAsk.filter(p => p.ok).length
  const verdict: Result["verdict"] = !full ? "partial" : okAsks >= 9 ? "PASS" : "FAIL"
  const totals = { plans: rows.filter(r => !r.skipped).length, passed: rows.filter(r => r.pass).length, credits: round(traceSpent()), seconds: round(rows.reduce((n, r) => n + r.seconds, 0)) }
  const md = render(opts, rows, perAsk, totals, stoppedBy, verdict, okAsks, left, new Date(now()), keep ? kept : [])
  const result: Result = { rows, perAsk, totals, stoppedBy, verdict, md, left, kept: keep ? kept : [] }
  if (opts.out) { fs.mkdirSync(opts.out, { recursive: true }); result.file = path.join(opts.out, `${new Date(now()).toISOString().slice(0, 16).replace(/[:T]/g, (c) => (c === "T" ? "-" : ""))}-bench.md`); fs.writeFileSync(result.file, md) }
  return result
}

function render(o: Opts, rows: Row[], perAsk: Result["perAsk"], t: Result["totals"], stoppedBy: string | null, verdict: Result["verdict"], okAsks: number, left: string[], at: Date, kept: { build: string; draft: string | null }[] = []) {
  const cell = (r: Row) => `| ${r.ask} | ${r.run} | ${r.skipped ? "SKIP" : r.pass ? "PASS" : "FAIL"} | ${r.failed.join("; ").replace(/\|/g, "/") || "none"} | ${r.fixRounds} | ${r.questions} | ${r.seconds} | ${r.credits} | ${r.build ?? "none"} |`
  return [
    `# Apps 1g tier-1 bench, ${at.toISOString().slice(0, 16).replace("T", " ")} UTC${o.dry ? " (DRY: stubbed model, not a real result)" : ""}`,
    "",
    `Runs per ask ${o.runs}, asks ${o.asks.join(",")}, cap ${o.cap} credits, plan cap ${o.planCap} credits, plan limit ${PLAN_LIMIT_S} s.`,
    "",
    "| ask | run | pass | failed checks | fix rounds | questions | seconds | credits | build |",
    "|---|---|---|---|---|---|---|---|---|",
    ...rows.map(cell),
    "",
    ...perAsk.map(p => `- Ask ${p.ask}: ${p.passed} of ${p.of}${p.ok ? "" : " (below 3 of 3)"}`),
    "",
    `Totals: ${t.passed} of ${t.plans} plans passed, ${t.credits} credits, ${t.seconds} seconds (the trace's own, turns and reads can overlap).`,
    stoppedBy ? `Stopped early, by ${stoppedBy}.` : "",
    left.length ? `Left behind (still planning when the bench ended): ${left.join(", ")}.` : "",
    `Pass bar: at least 9 of 10 asks 3 of 3. This run: ${okAsks} of ${perAsk.length} asks ${o.runs} of ${o.runs}. Verdict: ${verdict === "partial" ? "partial run (not all 10 asks x 3 runs), no verdict" : verdict}.`,
    "",
    "Asks:",
    ...ASKS.filter(a => o.asks.includes(a.n)).map(a => `${a.n}. ${a.ask}`),
    ...(kept.length ? [`\n## Kept builds\n\n${kept.map(k => `- ${k.build}${k.draft ? ` (draft ${k.draft})` : ""}`).join("\n")}\n\nDelete them with: npx tsx src/features/apps/server/bench.eval.ts --clean <this results file>`] : []),
  ].filter(x => x !== "").join("\n").replace(/\n(\| ask)/, "\n\n$1").replace(/\|\n- Ask/, "|\n\n- Ask")
}

// ---------- the model, stubbed (--dry) ----------

/** What --dry puts in place of every model and viaSocket call: plans fit the recipe as it is, choices and sources come back empty,
 *  each answer reports a small usage so credits show. Nothing touches the network. */
export async function dryStubs() {
  const AI = await import("./ai"), Core = await import("@/server/ai"), N = await import("./appnames"), apps = await import("../server")
  await (await import("@/test-stubs")).offline()
  N.catalogDeps.lookUp = async () => true
  apps.sourceDeps.early = false
  AI.askDeps.askAI = (async (p: { threadId: string; jsonSchema?: { name?: string } }, o: { by: never; what: string }) => {
    Core.reportUsage({ by: o.by, what: o.what, usage: { input_tokens: 1200, output_tokens: 300, cost: 0.004 }, threadId: p.threadId })
    const n = p.jsonSchema?.name
    return JSON.stringify(n === "app_plan" ? { recipe: "invoices", name: "Dry plan", job: "A stubbed plan.", ops: [] } : n === "question_choices" ? { fields: [] } : { sources: [] })
  }) as unknown as typeof AI.askDeps.askAI
}

// ---------- the command ----------

async function loadFeatures() {
  const { migrate } = await import("@/server/db"), { features } = await import("@/server/registry")
  const dir = path.resolve("src/features")
  for (const id of fs.readdirSync(dir).sort()) {
    const file = path.join(dir, id, "server.ts"); if (!fs.existsSync(file)) continue
    const f = (await import(pathToFileURL(file).href)).default ?? {}
    if (f.migrations) migrate(id, f.migrations)
    features.push({ id, ...f })
  }
}

async function main() {
  const arg = (k: string) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : undefined }
  const dry = process.argv.includes("--dry")
  const cleanFile = arg("clean")
  if (process.argv.includes("--clean") && !cleanFile) throw new Error("usage: --clean <results file>")
  if (cleanFile) { // no model call: only the builds the file lists, and only "Test 1g" ones; the data folder is the real one
    if (!process.env.WORKSPACE_ID) throw new Error("Set WORKSPACE_ID (the same one the run used).")
    await loadFeatures()
    const r = await clean(path.resolve(cleanFile))
    for (const id of r.deleted) console.log(`bench clean: deleted ${id}`)
    for (const k of r.skipped) console.log(`bench clean: skipped ${k.build} (${k.why})`)
    console.log(`bench clean: ${r.deleted.length} deleted, ${r.skipped.length} skipped`)
    process.exit(0)
  }
  const opts: Opts = {
    runs: Number(arg("runs") ?? 3), cap: Number(arg("cap") ?? 450), planCap: Number(arg("plan-cap") ?? 20), dry,
    asks: (arg("asks")?.split(",").map(Number) ?? ASKS.map(a => a.n)).filter(n => ASKS.some(a => a.n === n)),
    out: path.resolve("evals/apps/results"), keep: !process.argv.includes("--no-keep"),
  }
  if (!(opts.runs >= 1) || !opts.asks.length || !(opts.cap > 0) || !(opts.planCap > 0)) throw new Error("usage: --runs N --asks 1,5,7 --cap <credits> --plan-cap <credits> [--dry] [--no-keep] | --clean <results file>")
  if (dry) { process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "apps-bench-dry-")); process.env.WORKSPACE_ID ||= "ws-bench-dry-never-real"; process.env.CREDITS_OFF = "1" }
  else if (!process.env.WORKSPACE_ID) throw new Error("Set WORKSPACE_ID (the real run is for ws-c10001 only).")
  await loadFeatures()
  if (dry) await dryStubs()
  const deps: Deps = {}
  if (!dry) {
    const spentSince = (await import("@/features/settings/server")).spentSince; deps.ledger = iso => { try { return spentSince(iso) } catch { return null } }
    const { hourSpend } = await import("@/features/settings/server/breaker"); deps.hour = () => { try { return hourSpend().credits } catch { return null } }
  }
  console.log(`bench: ${opts.asks.length} asks x ${opts.runs} runs${dry ? " (DRY)" : " (REAL model: credits are spent)"}, cap ${opts.cap}, plan cap ${opts.planCap}`)
  const r = await bench(opts, deps)
  console.log(r.md)
  if (r.file) console.log(`\nWritten to ${r.file}`)
  process.exit(r.verdict === "FAIL" ? 1 : 0)
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(err => { console.error(err); process.exit(2) })
