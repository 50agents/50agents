// Connections' end-to-end journeys: the workspace has a working connection, and Chief reaches it through
// the list_connections and find_apps tools, which is viaSocket calling our server (only possible on the hosted app).
import type { Smoke, SmokeJourney } from "@/features/types"
import { CHIEF } from "@/lib/product"

type Need = { id: string; status: string; chat: string | null; createdAt: string }
/** Nothing a test makes stays on the team's Home: every open Needs you item from smoke's own Chief chats since `since` is dismissed. */
async function clearNeeds(t: Smoke, since: string) {
  const open = (await t.get<Need[]>("needs")).filter(n => n.status === "open" && n.createdAt >= since && n.chat?.startsWith("chief-smoke"))
  for (const n of open) await t.post(`needs/${n.id}/dismiss`).catch(() => {})
}

export default [
  { name: "lists a working connection", run: async t => {
    const list = await t.get<{ app: string; status: string }[]>("connections")
    t.ok(list.some(c => c.status === "ok"), "no working connection (connect one at /connections)")
  } },
  { name: `${CHIEF} reads connections through viaSocket`, run: async t => {
    const app = (await t.get<{ app: string; status: string }[]>("connections")).find(c => c.status === "ok")?.app ?? "Gmail"
    const since = new Date().toISOString()
    const a = await t.ask("Which of my apps are connected right now? Check with your tool and name them.")
    t.ok(a.toLowerCase().includes(app.toLowerCase()), `${CHIEF} did not name ${app}: ${a.slice(0, 120)}`)
    const hit = (await t.hookHits())["/hooks/connections/list_connections"]
    t.ok(hit && hit >= since, "viaSocket never called list_connections (a local run cannot be reached; run this against the hosted app)")
  } },
  { name: `${CHIEF} finds an app that is not connected`, run: async t => {
    const since = new Date().toISOString()
    try {
      const a = await t.ask("I want an agent that adds new Shopify orders to a sheet. Which apps would it need, and are they connected? Look them up.")
      t.ok(/shopify/i.test(a), `${CHIEF} did not name Shopify: ${a.slice(0, 120)}`)
      const hit = (await t.hookHits())["/hooks/connections/find_apps"]
      t.ok(hit && hit >= since, "viaSocket never called find_apps (a local run cannot be reached; run this against the hosted app)")
    } finally {
      // Chief may ask a follow-up in Needs you ("Where should new orders be added?"): close it
      await clearNeeds(t, since).catch(() => {})
    }
  } },
] satisfies SmokeJourney[]
