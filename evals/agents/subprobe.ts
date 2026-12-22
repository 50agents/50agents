// Re-test of viaSocket's trigger subscriptions (standup 20): subscribe Gmail New_Email_Arrives with a script that calls our
// local run through the tunnel, wait for viaSocket to call, then delete it. `WORKSPACE_ID=ws-c10001 DATA_DIR=./data PUBLIC_URL=… npx tsx evals/agents/subprobe.ts [minutes]`
const W = await import("@/server/workspace"); const V = await import("@/server/viasocket"); const C = await import("@/features/connections/server"); const T = await import("@/server/tools")
const minutes = Number(process.argv[2] ?? 40), url = process.env.PUBLIC_URL!, probe = `/hooks/agents/wake/agent-subprobe${Date.now() % 10000}`
const w = W.legacy()
const inWs = <X,>(f: () => Promise<X>) => (w ? W.inWorkspace(w, undefined, f) : f())
const auth = await inWs(async () => C.authFor("gmail"))
if (!auth) { console.log("no gmail connection"); process.exit(1) }
const code = `const r = await fetch(${JSON.stringify(url + probe)}, { method: "POST", headers: { "content-type": "application/json", "x-50agents-hook": ${JSON.stringify(T.hookHeader())} }, body: JSON.stringify({ event: context.req.body }) }); return { status: r.status };`
const sub = await inWs(() => V.workspace().subscribe("gmail", "New_Email_Arrives", { authId: auth, inputData: {}, code, description: "Test agents: subscription probe" }))
console.log(new Date().toISOString(), "subscribed", sub.scriptId)
process.on("SIGINT", async () => { await inWs(() => V.workspace().deleteFlow(sub.scriptId)).catch(() => null); process.exit(1) })
let fired = false
for (let i = 0; i < minutes * 2 && !fired; i++) {
  await new Promise(r => setTimeout(r, 30_000))
  const hits = await fetch("http://127.0.0.1:5320/api/harness/hooks").then(r => r.json() as Promise<Record<string, string>>).catch(() => ({} as Record<string, string>)) // the server may be restarting
  if (hits[probe]) { fired = true; console.log(new Date().toISOString(), "FIRED: viaSocket called the probe at", hits[probe]) }
}
if (!fired) console.log(new Date().toISOString(), `no call in ${minutes} minutes`)
await inWs(() => V.workspace().deleteFlow(sub.scriptId)).catch(e => console.log("delete failed", e.message))
console.log("probe subscription deleted")
process.exit(0)
