// Onboarding's end-to-end journeys. The hosted workspace has work in it, so it reads "old" and the block never
// shows there; the journeys check the state is sound everywhere, and the new-workspace paths wherever the state is new
// (a fresh local run). Each puts back what it changed: a skip is undone, Needs you items from its chats are dismissed.
import type { Smoke, SmokeJourney } from "@/features/types"
import { CHIEF } from "@/lib/product"

type View = { status: string; show: boolean; steps: Record<string, boolean> | null; starts: { key: string; ask: string }[] }
type Need = { id: string; status: string; chat: string | null; createdAt: string }
const STATUSES = ["new", "live", "closed", "skipped", "old"]

async function clearNeeds(t: Smoke, since: string) {
  const open = (await t.get<Need[]>("needs")).filter(n => n.status === "open" && n.createdAt >= since && n.chat?.startsWith("chief-smoke"))
  for (const n of open) await t.post(`needs/${n.id}/dismiss`).catch(() => {})
}

export default [
  { name: "the Start here state is sound, and Skip with its Undo leaves it as it was", run: async t => {
    const v = await t.get<View>("onboarding")
    t.ok(STATUSES.includes(v.status), `unknown onboarding state: ${v.status}`)
    t.ok(v.show === (v.status === "new" || v.status === "live"), `shows "${v.show}" in state ${v.status}`)
    if (v.status !== "new") return
    t.ok(v.starts.length >= 3, "fewer than 3 starts on a new workspace")
    try {
      const s = await t.post<View>("onboarding/skip", { skipped: true })
      t.ok(s.status === "skipped" && !s.show, `Skip left it ${s.status}`)
    } finally {
      const back = await t.post<View>("onboarding/skip", { skipped: false })
      t.ok(back.status === "new" || back.status === "live", `Undo left it ${back.status}`)
    }
  } },
  { name: `on a new workspace, ${CHIEF} gives a first step (never the welcome while it is off) and asks for no business details`, run: async t => {
    const v = await t.get<View>("onboarding")
    if (v.status !== "new") return // Chief is told about onboarding only while the workspace is new
    const on = (await t.get<{ on: boolean }>("onboarding/first")).on
    const since = new Date().toISOString()
    try {
      const a = await t.ask("I just signed up. Where do I start?")
      if (on) t.ok(/start here|home|email|website|competitor|lead/i.test(a), `${CHIEF} did not point to a start: ${a.slice(0, 160)}`)
      else t.ok(!/start here|welcome/i.test(a), `${CHIEF} pointed to the welcome or Start here while it is off: ${a.slice(0, 160)}`)
      t.ok(!/(what is|what's) (your|the) (business|company) (name|called)/i.test(a), `${CHIEF} asked for the business name: ${a.slice(0, 160)}`)
    } finally {
      await clearNeeds(t, since).catch(() => {})
    }
  } },
  { name: "the welcome answers its state, and the quick look is bounded", run: async t => {
    const v = await t.get<View & { welcome?: boolean }>("onboarding")
    t.ok(typeof v.welcome === "boolean", "no welcome flag")
    // D240: with the server setting off, no one is sent to the welcome and Home shows the first-timer line instead
    const f = await t.get<{ welcome: boolean; on: boolean }>("onboarding/first")
    t.ok(typeof f.on === "boolean", "no setting flag")
    if (!f.on) t.ok(!f.welcome && !v.welcome, "the welcome is due while it is off")
    else t.ok(!(v as { firstTimer?: boolean }).firstTimer, "the first-timer line shows while the welcome is on")
    const l = await t.get<{ sources: unknown[]; found: { findings: { kind: string }[] } | null }>("onboarding/welcome/look")
    t.ok(Array.isArray(l.sources), "the look has no sources list")
    t.ok(!l.found || l.found.findings.length <= 3, "more than 3 findings")
    t.ok(!l.found || l.found.findings.every(f => ["normal", "browser", "automation", "app"].includes(f.kind)), "a finding of an unknown kind")
  } },
] satisfies SmokeJourney[]
