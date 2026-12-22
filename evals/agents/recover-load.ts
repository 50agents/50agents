// Stage 2b: peak memory while recover() restarts waiting work, with and without its cap. `npx tsx evals/agents/recover-load.ts`
// Real run and Memory (the eval's test users), faked apps. N agents, each with one waiting email and the workspace's facts.
import { boot } from "../captain/harness"
// one mode per process, since RSS never falls back: `recover-load.ts <agents> <cap>` (cap 1000 is the old all-at-once way)
const N = Number(process.argv[2] ?? 10), CAP = Number(process.argv[3] ?? 2), FACTS = 40
const h = await boot()
const W = await import("@/server/workspace")
const S = await import("@/features/agents/server/store")
const I = await import("@/features/agents/server/harness/inbox")
const Mem = await import("@/features/memory/server") as unknown as { remember: (t: string, topic: string, confirmed: boolean) => Promise<unknown> }
const { deps } = await import("@/features/agents/server/deps")

async function round(label: string, cap: number) {
  ;(I as unknown as { setRecoverCapForTest?: (n: number) => void }).setRecoverCapForTest?.(cap)
  const ctx = await h.workspaceFor(["gmail"], `load ${label}`)
  const w = W.getWorkspace(ctx.ws)!
  await W.inWorkspace(w, undefined, async () => {
    for (let i = 0; i < FACTS; i++) await Mem.remember(`Fact ${i + 1}: the ${["north", "south", "east", "west"][i % 4]} store opens at ${8 + (i % 3)}:00.`, "business", true)
    for (let i = 0; i < N; i++) {
      const a = S.createAgent({ kind: "agent", name: `Load ${i}`, face: "writer", job: "Draft replies to customer emails", apps: ["gmail"], wake: { type: "manual" } as never, build: [] })
      await (await deps()).memory?.setInstructions(a.id, "Draft a reply to the customer email you are given. Never send.", "chief")
      S.setStatus(a.id, "live")
      I.addItem(a.id, "event", "A new email arrived", `From: Ravi <ravi@northwind.example>\nSubject: Order ${1000 + i}\nWhere is my order ${1000 + i}?`)
    }
  })
  let peak = 0
  const t = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss) }, 200)
  const t0 = Date.now()
  await W.inWorkspace(w, undefined, async () => {
    I.recover(new Set())
    for (let i = 0; i < 600 && (ctx.sql("SELECT 1 FROM agents_inbox WHERE status IN ('pending', 'working')") as unknown[]).length; i++) await new Promise(r => setTimeout(r, 1000))
  })
  clearInterval(t)
  const runs = ctx.sql("SELECT status FROM agents_run") as { status: string }[]
  console.log(`${label}: cap ${cap}, ${N} agents, ${FACTS} facts: peak RSS ${Math.round(peak / 1048576)} MB, ${Math.round((Date.now() - t0) / 1000)} s, runs ${runs.map(r => r.status).join(",")}`)
}
const base = Math.round(process.memoryUsage().rss / 1048576)
console.log(`baseline RSS after boot ${base} MB`)
await round(CAP >= 1000 ? "all at once (stage 2)" : "capped (stage 2b)", CAP)
h.stop(); process.exit(0)
