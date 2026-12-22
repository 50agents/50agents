// The Captain eval: `npx tsx evals/captain/run.ts` (from app/). Options:
//   --models openai:gpt-6.1-terra,anthropic:claude-sonnet-5-5   (default: Captain's model)
//   --only S01,S03   --runs 2 (each scenario this many times)   --concurrency 3   --label before
//   --set quick   (D352: the 17 sensitive scenarios (SY1 only with AUTOMATIONS_SYSTEMS=1), QUICK in scenarios.ts, for a routing or core-rule change; about 8 minutes)
// D352: copies of one scenario, and scenarios that seed the same AI agent id, never run at the same time (locksOf below),
// so any concurrency is safe (before: K3 and E4 failed when copies overlapped).
// Needs .env (viaSocket keys) and cloudflared. Writes evals/captain/results/<date>-<label>.json and prints the scores.
import fs from "node:fs"
import path from "node:path"
import { boot } from "./harness"
import { QUICK, SCENARIOS, locksOf, type Check } from "./scenarios"
import type { Turn } from "./harness"

const arg = (k: string) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : undefined }
const { MODEL, SERVICE } = await import("@/features/chief/prompt")
const models = (arg("models") ?? `${SERVICE}:${MODEL}`).split(",").map(s => { const [service, id] = s.split(":"); return { service, id } })
const only = arg("only")?.split(",") ?? (arg("set") === "quick" ? QUICK : undefined)
// a scenario with `env` runs only when that variable is "1" (SY1 needs AUTOMATIONS_SYSTEMS=1 on the command line)
const skipped = SCENARIOS.filter(s => s.env && process.env[s.env] !== "1")
if (skipped.length && only) for (const s of skipped.filter(s => only.includes(s.id))) console.log(`skipping ${s.id}: set ${s.env}=1 to run it`)
const scenarios = SCENARIOS.filter(s => (!only || only.includes(s.id)) && !skipped.includes(s))
const conc = Number(arg("concurrency") ?? 3), label = arg("label") ?? "run", reps = Number(arg("runs") ?? 1)

const h = await boot()
console.log(`tunnel ${h.url}; ${scenarios.length} scenarios x ${models.length} models`)
type Result = { model: string; ran: string[]; scenario: string; title: string; checks: Check[]; score: number; cost: number; seconds: number; calls: number; tokensIn: number; tokensOut: number; cached: number; turns: Turn[] }
const results: Result[] = []

async function one(model: { service: string; id: string }, s: typeof SCENARIOS[number]): Promise<Result> {
  const ctx = await h.workspaceFor(s.apps, `${s.id} ${model.id}`)
  ctx.planFails = s.planFails ?? 0
  ctx.accounts = s.accounts
  ctx.role = s.role
  ctx.failFirst = s.failFirst
  if (s.seed) h.seed(ctx, () => s.seed!(ctx))
  const turns: Turn[] = []
  for (const [i, step] of s.steps.entries()) {
    if (step.tap) h.approveAll(ctx)
    if (step.build) {
      h.buildAll(ctx, s.built)
      // D348: as /send, a build with nothing else for Captain to do is said by our server itself, with no Captain turn
      const lines = await h.quietBuild(ctx)
      if (lines) { turns.push({ user: "[built: said by our server]", reply: lines.join("\n"), calls: [], seconds: 0, cost: 0 }); continue }
      if (!(await h.stepAllowed(ctx))) break // as the server: no step when nothing is left or something waits on the person
    }
    ctx.turn = i
    if (step.newChat) ctx.thread = `${ctx.thread.slice(0, 80)}n${i}`
    // a step goes with the server's own fixed words (STEP_WORDS), as /send sends it
    // a cut step is sent as the server does after viaSocket cuts an answer off; unlike build it is not gated by the ledger,
    // since the scenario makes the cut itself (the answer before it was whole)
    const words = step.cut || step.build ? (await import("@/features/chief/server/steps")).STEP_WORDS[step.cut ? "cut" : "built"] : step.say
    const t = await h.send(ctx, words, model, step.card)
    turns.push(t)
    if (!step.build && !step.cut) await h.knowBuilds(ctx) // as /send: the person's turn sets which builds are already known
    if (t.error) break
  }
  let checks: Check[]
  try { checks = s.judge(turns, ctx) } catch (err) { checks = [{ name: "judge", pass: false, note: (err as Error).message }] }
  const score = checks.filter(c => c.pass).length / checks.length
  const r: Result = { model: model.id, ran: [...new Set(turns.map(t => t.model).filter(Boolean) as string[])], scenario: s.id, title: s.title, checks, score, cost: turns.reduce((a, t) => a + t.cost, 0), seconds: turns.reduce((a, t) => a + t.seconds, 0), calls: turns.reduce((a, t) => a + t.calls.length, 0),
    tokensIn: turns.reduce((a, t) => a + (t.tokens?.in ?? 0), 0), tokensOut: turns.reduce((a, t) => a + (t.tokens?.out ?? 0), 0), cached: turns.reduce((a, t) => a + (t.tokens?.cached ?? 0), 0), turns }
  console.log(`${model.id} ${s.id} ${(score * 100).toFixed(0)}% $${r.cost.toFixed(4)} ${r.seconds.toFixed(0)}s ${r.calls} calls ${Math.round(r.tokensIn / 1000)}k in ${checks.filter(c => !c.pass).map(c => `x ${c.name}${c.note ? ` (${c.note})` : ""}`).join("; ")}`)
  return r
}

const jobs = models.flatMap(m => scenarios.flatMap(s => Array.from({ length: reps }, () => ({ locks: locksOf(s), run: () => one(m, s) }))))
const held = new Set<string>()
await Promise.all(Array.from({ length: conc }, async () => {
  while (jobs.length) {
    const i = jobs.findIndex(j => j.locks.every(l => !held.has(l)))
    if (i < 0) { await new Promise(r => setTimeout(r, 300)); continue } // every job left waits on a lock another worker holds
    const [j] = jobs.splice(i, 1)
    j.locks.forEach(l => held.add(l))
    try { results.push(await j.run()) } finally { j.locks.forEach(l => held.delete(l)) }
  }
}))

const out = path.resolve("evals/captain/results")
fs.mkdirSync(out, { recursive: true })
const file = path.join(out, `${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}-${label}.json`)
fs.writeFileSync(file, JSON.stringify(results, null, 1))
console.log(`\nper scenario (mean of ${reps} run${reps > 1 ? "s" : ""}):`)
for (const m of models) console.log(`${m.id}: ${scenarios.map(s => { const rs = results.filter(r => r.model === m.id && r.scenario === s.id); return `${s.id} ${Math.round(rs.reduce((a, r) => a + r.score, 0) / rs.length * 100)}` }).join("  ")}`)
console.log("\nscenario | score (min-max) | calls | k tokens in | % cached | s | $")
for (const m of models) for (const sc of scenarios) {
  const rs = results.filter(r => r.model === m.id && r.scenario === sc.id); if (!rs.length) continue
  const mean = (f: (r: Result) => number) => rs.reduce((a, r) => a + f(r), 0) / rs.length
  const pct = rs.map(r => Math.round(r.score * 100))
  console.log(`${sc.id} ${sc.title.slice(0, 44).padEnd(44)} | ${Math.round(mean(r => r.score) * 100)}% (${Math.min(...pct)}-${Math.max(...pct)}) | ${mean(r => r.calls).toFixed(1)} | ${(mean(r => r.tokensIn) / 1000).toFixed(1)} | ${Math.round(mean(r => r.cached) / Math.max(1, mean(r => r.tokensIn)) * 100)}% | ${mean(r => r.seconds).toFixed(0)} | ${mean(r => r.cost).toFixed(3)}`)
}
console.log("\nmodel | ran as | score | checks passed | $ per answer | s per answer")
for (const m of models) {
  const rs = results.filter(r => r.model === m.id), answers = rs.reduce((a, r) => a + r.turns.length, 0)
  const passed = rs.flatMap(r => r.checks).filter(c => c.pass).length, total = rs.flatMap(r => r.checks).length
  console.log(`${m.id} | ${[...new Set(rs.flatMap(r => r.ran))].join(",")} | ${(rs.reduce((a, r) => a + r.score, 0) / rs.length * 100).toFixed(0)}% | ${passed}/${total} | ${(rs.reduce((a, r) => a + r.cost, 0) / answers).toFixed(4)} | ${(rs.reduce((a, r) => a + r.seconds, 0) / answers).toFixed(0)}`)
}
console.log(`saved ${path.relative(process.cwd(), file)}`)
h.stop()
process.exit(0)
