// Email waking on a viaSocket flow (H2, 21 Nov): a flow with Gmail's New_Email_Arrives start and a step that only notes what
// came in, made by watchFlow exactly as an agent's would be. Polls the flow's run history, then deletes it. No tunnel needed.
// `WORKSPACE_ID=ws-c10001 DATA_DIR=./data npx tsx evals/agents/flowprobe.ts [minutes]`
const W = await import("@/server/workspace"); const C = await import("@/features/connections/server")
const H = await import("@/features/agents/server/harness/webhook"); const F = await import("@/features/automations/server/flows")
const minutes = Number(process.argv[2] ?? 90)
const w = W.legacy()
const inWs = <X,>(f: () => Promise<X>) => (w ? W.inWorkspace(w, undefined, f) : f())
const auth = await inWs(async () => C.authFor("gmail"))
if (!auth) { console.log("no gmail connection"); process.exit(1) }
const d = await inWs(() => H.liveFlowDeps())
const code = `const b = context?.req?.body ?? null; return { came: !!b, subject: b?.subject ?? null, from: b?.From?.email ?? null, sent: b?.date ?? null };`
const script = await inWs(() => H.watchFlow({ title: "Test agents: email wake probe", app: "gmail", trigger: "New_Email_Arrives", authId: auth, inputData: {}, code }, d))
console.log(new Date().toISOString(), "flow made", script)
const end = async () => { await inWs(() => d.remove(script)).catch(e => console.log("delete failed", (e as Error).message)); console.log("probe flow deleted") }
process.on("SIGINT", async () => { await end(); process.exit(1) })
// logs every run (not just the first): the first check may pick up the newest email already there; a later one is a new email
const seen = new Set<string>()
for (let i = 0; i < minutes; i++) {
  await new Promise(r => setTimeout(r, 60_000))
  const runs = await inWs(async () => F.runHistory(await F.flowToken(), script, 20)).catch(e => { console.log("history:", (e as Error).message); return [] })
  for (const r of runs as any[]) if (!seen.has(r.flowHitId)) { seen.add(r.flowHitId); console.log(new Date().toISOString(), "RUN at", r.createdAt, JSON.stringify(r.results)) }
}
console.log(new Date().toISOString(), `${seen.size} runs in ${minutes} minutes`)
await end()
process.exit(0)
