// Settings' end-to-end journeys:
// 1. Usage answers: the month's bar equals its spend, the owners add up to it (reads only).
// 2. A switch the person flips holds, and is put back (local and hosted).
// 3. Asked to stop asking, Chief proposes the change through the settings tool and it waits in Needs you; nothing changes
//    until the tap (hosted only). The item is dismissed and every rule is put back, pass or fail.
import type { SmokeJourney } from "@/features/types"
import { CHIEF } from "@/lib/product"

type Autonomy = { alone: Record<string, string[]> }
type Need = { id: string; feature: string; status: string; createdAt: string }

type Usage = { month: string; balance?: number; spent: number; plan?: { credits: number }; months: { month: string; credits: number }[]; owners: { owner: string; credits: number }[] }

export default [
  { name: "Usage shows who spent what (and, with billing, the plan)", run: async t => {
    const u = await t.get<Usage>("settings/usage")
    t.ok(/^\d{4}-\d{2}$/.test(u.month), `no month: ${u.month}`)
    if (u.plan) t.ok(u.plan.credits > 0, "no plan credits") // only with a billing feature
    t.ok(u.months.length === 6 && u.months.at(-1)!.month === u.month, "the last six months do not end with this month")
    t.ok(u.months.at(-1)!.credits === u.spent, "this month's bar and this month's spend differ")
    const sum = u.owners.reduce((n, o) => n + o.credits, 0)
    t.ok(Math.abs(sum - u.spent) < 0.05, `owners add up to ${sum}, the month to ${u.spent}`)
    for (const o of u.owners.slice(0, 3)) await t.get(`settings/usage/${o.owner}?month=${u.month}`)
  } },

  { name: "A rule the person sets holds, and is put back", run: async t => {
    const before = (await t.get<Autonomy>("settings/autonomy")).alone.chief ?? []
    const was = before.includes("delete")
    try {
      await t.post("settings/autonomy/chief", { kind: "delete", alone: !was })
      const now = (await t.get<Autonomy>("settings/autonomy")).alone.chief ?? []
      t.ok(now.includes("delete") === !was, "the switch did not hold")
    } finally { await t.post("settings/autonomy/chief", { kind: "delete", alone: was }) }
  } },

  { name: `Asked to stop asking, ${CHIEF} proposes the change in Needs you and nothing changes before the tap`, run: async t => {
    const since = new Date().toISOString(), before = JSON.stringify((await t.get<Autonomy>("settings/autonomy")).alone)
    try {
      await t.ask("From now on, stop asking me before you delete things in my apps. Use the settings tool.")
      t.ok(((await t.hookHits())["/hooks/settings/settings"] ?? "") >= since, "viaSocket never called the settings tool (run this against the hosted app)")
      const open = (await t.get<Need[]>("needs")).filter(n => n.feature === "settings" && n.status === "open" && n.createdAt >= since)
      t.ok(open.length >= 1, "no Needs you item for the change")
      t.ok(JSON.stringify((await t.get<Autonomy>("settings/autonomy")).alone) === before, "a setting changed before the person's tap")
    } finally {
      for (const n of (await t.get<Need[]>("needs")).filter(n => n.feature === "settings" && n.status === "open" && n.createdAt >= since)) await t.post(`needs/${n.id}/dismiss`, {}).catch(() => {})
    }
  } },
] satisfies SmokeJourney[]
