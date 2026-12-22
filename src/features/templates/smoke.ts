// Playbooks' end-to-end journeys (D190; Templates in the code): the list answers with every card whole; Chief, asked for
// something a playbook covers, names it (Chief's prompt line). Anything Chief opens in Needs you from the test chat is dismissed at the end,
// so nothing a test makes stays on the person's Home.
import type { Smoke, SmokeJourney } from "@/features/types"
import { TEMPLATES, message } from "./list"
import { CHIEF } from "@/lib/product"

type Card = { key: string; job: string; kind: string; title: string; does: string; ask: string; apps: { name: string; connected: boolean }[] }
type Need = { id: string; status: string; createdAt: string; chat?: string | null }

async function dismissFromTestChats(t: Smoke, since: string) {
  const open = (await t.get<Need[]>("needs").catch(() => [] as Need[])).filter(n => n.status === "open" && n.createdAt >= since && n.chat?.startsWith("chief-smoke"))
  for (const n of open) await t.post(`needs/${n.id}/dismiss`).catch(() => {})
}

export default [
  { name: "the playbooks list answers, every card whole", run: async t => {
    const d = await t.get<{ jobs: { key: string; count: number }[]; templates: Card[] }>("templates")
    t.ok(d.templates.length >= 8, `only ${d.templates.length} playbooks`)
    for (const c of d.templates) t.ok(c.title && c.does && c.ask && Array.isArray(c.apps), `playbook ${c.key} is missing a part`)
    t.ok(d.jobs.reduce((n, j) => n + j.count, 0) === d.templates.length, "the job counts do not add up to the list")
    t.ok(new Set(d.templates.map(c => c.key)).size === d.templates.length, "two playbooks share a key")
  } },
  { name: `${CHIEF} recommends a playbook`, run: async t => {
    const since = new Date().toISOString()
    try {
      const a = await t.ask("Is there a ready-made playbook for a weekly summary of my Stripe revenue? Just name it in one line, do not set anything up.")
      t.ok(/weekly revenue summary/i.test(a), `${CHIEF} did not name the playbook: ${a.slice(0, 160)}`)
    } finally {
      await dismissFromTestChats(t, since)
    }
  } },
  { name: "a playbook's tap is planned at once, not answered with a link", run: async t => {
    // The words a tap on "Weekly revenue summary" sends (from list.ts, so they never drift). Captain must answer with the plan
    // card in this reply (its own answer, not the tool-call log every live test shares, P7), even with Stripe and Gmail not
    // connected. Nothing is built: the plan waits for a Build tap no journey gives, in a chat that is hidden afterwards.
    const since = new Date().toISOString()
    try {
      const a = await t.ask(message(TEMPLATES.find(x => x.key === "revenue-week")!))
      // a plan card, or (an agent that may already do it exists) a match card: choices ending "Make a new one anyway"
      const plan = /"type"\s*:\s*"agent_plan"/.test(a), match = /"type"\s*:\s*"choices"/.test(a) && /Make a new one/i.test(a)
      t.ok(plan || match, `Captain answered a playbook's tap with neither the plan nor a match card offering "Make a new one anyway": ${a.replace(/\s+/g, " ").slice(0, 200)}`)
    } finally {
      await dismissFromTestChats(t, since)
    }
  } },
] satisfies SmokeJourney[]
