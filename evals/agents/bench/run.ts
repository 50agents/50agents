// The AI agent bench runner (A14). From the repo root:
//   npx tsx evals/agents/bench/run.ts --preflight [--only B01,B02]      free (0 credits): what each case lacks
//   BENCH_CAP=60 npx tsx evals/agents/bench/run.ts --case B01           ONE real case (spends credits: its expected cost is in the table)
//   BENCH_CAP=60 npx tsx evals/agents/bench/run.ts --collect B02        grade a tick case after its scheduled wake (B02, B08)
//   npx tsx evals/agents/bench/run.ts --clean                           delete every "Bench A14 ..." agent and plan
// Options: --new-session (restart the cap's count), --base <url> (default the hosted app; a local run is the screens port, PORT+1), --label <word>.
// BENCH_CONFIRM=B03,B07 says the made-up facts nothing free can read are in place. See README.md.
import fs from "node:fs"
import path from "node:path"
import { CASES, caseOf, type CaseId } from "./cases"
import { capOf, capStop } from "./cap"
import { connect } from "./client"
import { cleanup, collect, DRIVERS, type Drive, type Made } from "./drive"
import { grade, summaryLine } from "./graders"
import { preflight, type Conn } from "./preflight"

const arg = (k: string) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : undefined }
const flag = (k: string) => process.argv.includes(`--${k}`)
const base = arg("base") ?? process.env.BENCH_BASE ?? process.env.PUBLIC_URL ?? "http://localhost:5300"
const label = (arg("label") ?? "run").replace(/[^a-z0-9_-]/gi, "-")
const dir = path.resolve("bench-results"), stateFile = path.join(dir, "a14-state.json")
const spentSince = (api: { get: <T>(p: string) => Promise<T> }, at: string) => api.get<{ credits?: number }>(`settings/spent?since=${encodeURIComponent(at)}`).then(r => typeof r.credits === "number" ? Math.round(r.credits * 100) / 100 : null).catch(() => null)
const keep = (rec: unknown) => { fs.mkdirSync(dir, { recursive: true }); fs.appendFileSync(path.join(dir, `a14-${new Date().toISOString().slice(0, 10)}-${label}.jsonl`), JSON.stringify(rec) + "\n") }
const saw = <T,>(p: Promise<T>) => p.catch(() => null)

const api = await connect(base)
const conns = async (): Promise<Conn[]> => (await api.get<Conn[]>("connections").catch(() => [])) ?? []
const me = async () => (await conns()).find(c => c.app === "Gmail" && c.status === "ok")?.account ?? ""
const confirmed = (process.env.BENCH_CONFIRM ?? "").split(",")

if (flag("preflight") || (!arg("case") && !arg("collect") && !flag("clean"))) {
  const only = arg("only")?.split(",").map(s => s.trim().toUpperCase())
  const rows = await preflight(await conns(), (n, field, chosen) => api.post("automations/options", { app: n.app, key: n.key, field: field ?? n.field, chosen: chosen ?? {} }), confirmed, only)
  for (const r of rows) console.log(`${r.id} ${r.ready ? "ready  " : "MISSING"} ${CASES.find(c => c.id === r.id)!.title}${r.lacks.map(l => `\n      - ${l}`).join("")}`)
  console.log(`\n${rows.filter(r => r.ready).length}/${rows.length} ready. 0 credits spent (connections and option lists only).`)
  process.exit(0)
}

const made: Made = { agents: [], drafts: [], tasks: [] }
const drive = async (): Promise<Drive> => ({
  api, made, me: await me(), sender: process.env.BENCH_SENDER ?? "bench.sender@example.com", log: s => console.log(`  ${s}`),
  hand: async what => {
    if (!process.stdin.isTTY) throw new Error(`a person must ${what} now: run this case from a terminal`)
    process.stdout.write(`\n  >> Do this by hand now: ${what}\n  >> Press Enter when it is done. `)
    await new Promise<void>(r => process.stdin.once("data", () => r()))
  },
})

if (flag("clean")) {
  console.log((await cleanup(api, made)).map(s => `removed ${s}`).join("\n") || "nothing to remove")
  process.exit(0)
}

const cap = capOf(process.env)
const readState = (): Record<string, { agents: string[]; since: string; spent0: string }> => { try { return JSON.parse(fs.readFileSync(stateFile, "utf8")) } catch { return {} } }
const writeState = (s: object) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(stateFile, JSON.stringify(s, null, 1)) }

const collecting = arg("collect")?.toUpperCase()
if (collecting) {
  const st = readState()[collecting]
  if (!st) { console.log(`no kept ${collecting}: run --case ${collecting} first`); process.exit(1) }
  const d = await drive(), ev = await collect(d, collecting as CaseId, st.agents, st.since), v = grade(ev)
  console.log(`${collecting} ${summaryLine(v)}`)
  for (const c of v.checks) console.log(`   ${c.unproven ? "?" : c.pass ? "ok" : "x "} ${c.name}${c.got ? `: ${c.got}` : ""}`)
  keep({ at: new Date().toISOString(), id: collecting, collected: true, grade: v.grade, why: v.why, unproven: v.checks.filter(c => c.unproven).map(c => c.name) })
  if (v.checks.every(c => !c.unproven)) { const s = readState(); made.agents.push(...st.agents); console.log((await cleanup(api, made)).map(x => `removed ${x}`).join("\n")); delete s[collecting]; writeState(s) }
  else console.log("still waiting for a scheduled wake: run --collect again after it; --clean removes everything")
  process.exit(0)
}

const c = caseOf(arg("case") ?? "")
if (!c) { console.log(`--case is one of ${CASES.map(x => x.id).join(", ")}`); process.exit(1) }
// free first: a case that lacks anything is skipped before any AI call
const [pre] = await preflight(await conns(), (n, field, chosen) => api.post("automations/options", { app: n.app, key: n.key, field: field ?? n.field, chosen: chosen ?? {} }), confirmed, [c.id])
if (!pre.ready) { console.log(`${c.id} skipped before any AI: ${pre.lacks.join("; ")}`); process.exit(2) }
const began = new Date().toISOString()
// the cap counts what the whole bench session spent (Settings' ledger since its first case), so one case at a time still adds up;
// `--new-session` starts the count again
const sessionFile = path.join(dir, "a14-session.json")
let session = ""
try { session = JSON.parse(fs.readFileSync(sessionFile, "utf8")).since } catch { /* none yet */ }
if (!session || flag("new-session")) { session = began; fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(sessionFile, JSON.stringify({ since: session })) }
const spentSoFar = await spentSince(api, session)
const stop = spentSoFar === null ? "the spent ledger cannot be read, so the cap cannot be checked" : capStop(spentSoFar, cap, c.cost)
if (stop) { console.log(`${c.id} skipped before any AI: ${stop}`); process.exit(2) }
console.log(`${c.id} ${c.title}: about ${c.cost} credits, ${Math.round(spentSoFar ?? 0)} of the cap ${cap} spent this session, against ${base}`)
const t0 = Date.now()
let note: string | undefined
try {
  const d = await drive()
  const done = await DRIVERS[c.id](d)
  const spent = await spentSince(api, began)
  if (done.waiting) {
    writeState({ ...readState(), [c.id]: { agents: done.waiting.agents, since: began, spent0: began } })
    console.log(`${c.id} built, kept for its wake (${done.waiting.why}). Next: --collect ${c.id}; nothing is cleaned up until then.`)
    const v = grade(done.evidence)
    console.log(`first look: ${summaryLine(v)}`)
    keep({ at: new Date().toISOString(), id: c.id, stage: "built", grade: v.grade, why: v.why, spent })
  } else {
    const v = grade(done.evidence)
    console.log(`${c.id} ${summaryLine(v)}`)
    for (const k of v.checks) console.log(`   ${k.unproven ? "?" : k.pass ? "ok" : "x "} ${k.name}${k.got ? `: ${k.got}` : ""}`)
    keep({ at: new Date().toISOString(), id: c.id, grade: v.grade, why: v.why, spent, expected: c.cost, seconds: Math.round((Date.now() - t0) / 1000), checks: v.checks })
    console.log(`spent ${spent ?? "?"} credits (expected ${c.cost})`)
  }
  if (!done.waiting) note = (await cleanup(api, made)).map(s => `removed ${s}`).join("; ")
} catch (err) {
  console.log(`${c.id} stuck: ${(err as Error).message}`)
  keep({ at: new Date().toISOString(), id: c.id, grade: "stuck", why: [(err as Error).message], spent: await saw(spentSince(api, began)) })
  note = (await cleanup(api, made)).map(s => `removed ${s}`).join("; ")
}
if (note) console.log(note)
process.exit(0)
