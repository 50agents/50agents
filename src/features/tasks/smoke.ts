// Tasks' end-to-end journeys: the screens' data answers, and Chief reads real mail through run_action, which
// is viaSocket calling our server (only possible on the hosted app).
import type { SmokeJourney } from "@/features/types"
import { CHIEF } from "@/lib/product"

export default [
  { name: "Tasks, Needs you and Activity answer", run: async t => {
    t.ok(Array.isArray(await t.get("tasks")), "GET /api/tasks is not a list")
    t.ok(typeof (await t.get<{ n: number }>("needs/count")).n === "number", "GET /api/needs/count has no count")
    t.ok(Array.isArray((await t.get<{ events: unknown[] }>("activity")).events), "GET /api/activity has no events")
  } },
  { name: `${CHIEF} summarises unread mail through run_action`, run: async t => {
    const since = new Date().toISOString()
    const a = await t.ask("Summarise my unread Gmail from the last day in three short bullets. Use Gmail now; do not ask me anything.")
    const hit = (await t.hookHits())["/hooks/tasks/run_action"]
    t.ok(hit && hit >= since, "viaSocket never called run_action (a local run cannot be reached; run this against the hosted app)")
    t.ok(a.trim().length > 40 && !/not connected/i.test(a), `no summary: ${a.slice(0, 120)}`)
    const read = (await t.get<{ events: { at: string; agent: string; app: string | null; ok: boolean }[] }>("activity")).events.find(e => e.at >= since && e.app === "Gmail")
    t.ok(read?.ok, "no successful Gmail receipt in Activity for the read")
  } },
] satisfies SmokeJourney[]
