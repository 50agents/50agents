// Browser agents' end-to-end journeys, against the hosted app:
// 1. An unknown browser agent answers 404, not a crash (local and hosted).
// 2. Chief drafts a browser agent for a public page through draft_agent (round trip checked with hookHits); the Build tap
//    builds it and its first run opens the page in its own browser; the run's work item has what it read and the pages it
//    visited (kept on our side too); a receipt by it in Activity; Chief answers about it. Then it is deleted, even when a step fails.
//    A match card (Captain offering an existing agent) is accepted: it asks once more for a new one, and passes if offered again.
//    Its watch has a name no run used before, and watches left by an interrupted run are deleted first.
import type { SmokeJourney } from "@/features/types"
import { CHIEF } from "@/lib/product"

type Draft = { id: string; kind: string; agent: { id: string; build: { key: string; state: string; note?: string }[] } | null }
type Run = { id: number; status: string; recap: string | null; item: { title: string; summary: string; body: string } | null }
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))

export default [
  { name: "an unknown browser agent answers 404", run: async t => {
    let status = 0
    try { await t.get("browser/agent-000000000000") } catch (err) { status = /404/.test(String(err)) ? 404 : 1 }
    t.ok(status === 404, "GET /api/browser/<unknown> did not answer 404")
  } },
  { name: `${CHIEF} drafts a browser agent, a tap builds it, it browses a public page and shows the pages it visited`, run: async t => {
    // a name no earlier run used, so it never matches an older watch; anything it builds is deleted even when a step fails
    const name = `Smoke watch ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, since = new Date().toISOString()
    let builtId: string | null = null
    try {
      // a watch left by an interrupted run would make Captain offer it instead of a plan: delete those first
      const old = (await t.get<{ agents: { id: string; name: string }[] }>("agents?all=1").catch(() => ({ agents: [] }))).agents
      for (const a of old.filter(a => /^Smoke watch /.test(a.name))) await t.post(`agents/${a.id}/delete`).catch(() => {})
      const ask = `Make me a browser agent named "${name}": every Monday at 9:00 it opens https://n8n.io/pricing in its browser and tells me the cheapest paid plan and its monthly price. Draft it now, do not ask me anything first.`
      let answer = await t.ask(ask)
      t.ok(((await t.hookHits())["/hooks/agents/draft_agent"] ?? "") >= since, "viaSocket never called draft_agent (run this against the hosted app)")
      // a match card (an agent that may already do it: "Open <name>" / "Make a new one anyway") is a good answer too
      const isMatch = (a: string) => /"type"\s*:\s*"choices"/.test(a) && /Make a new one/i.test(a)
      const planOf = (a: string) => /"id"\s*:\s*"(draft-[a-z0-9]+)"/.exec(a)?.[1]
      if (!planOf(answer) && isMatch(answer)) answer = await t.ask(`${ask} Make a new one anyway, even if a similar agent exists.`)
      const draftId = planOf(answer)
      if (!draftId && isMatch(answer)) return // Captain offered an existing agent again: a good answer, nothing to build
      t.ok(draftId, `${CHIEF}'s answer holds neither an agent_plan nor a match card: ${answer.slice(0, 200)}`)
      t.ok((await t.get<Draft>(`agents/drafts/${draftId}`)).kind === "browser", `${CHIEF} drafted another kind, not a browser agent`)
      const built = await t.post<{ id: string }>(`agents/drafts/${draftId}/build`)
      builtId = built.id
      let run: Run | undefined
      for (let i = 0; i < 80; i++) { // a browser run takes 30 s to a few minutes
        run = (await t.get<{ runs: Run[] }>(`agents/${built.id}`)).runs[0]
        if (run && run.status !== "running") break
        await wait(4000)
      }
      t.ok(run && run.status !== "running", "its first run did not end within 5 minutes")
      t.ok(run!.status !== "failed", `its first run did not work: ${run!.recap}`)
      t.ok(/Pages it visited/.test(run!.item?.body ?? "") && /n8n\.io/.test(run!.item!.body), `its work item does not list the pages it visited: ${run!.item?.body.slice(0, 200)}`)
      const pages = await t.get<{ url: string }[]>(`browser/${built.id}/runs/${run!.id}/pages`)
      t.ok(pages.some(p => /n8n\.io/.test(p.url)), "no page of n8n.io kept with its run")
      const acts = JSON.stringify(await t.get("activity"))
      t.ok(acts.includes(name), "no receipt by it in Activity")
      const about = await t.ask(`What does my browser agent "${name}" do, and which page does it visit?`)
      t.ok(/n8n/i.test(about), `${CHIEF} did not answer about it: ${about.slice(0, 200)}`)
    } finally {
      if (builtId) await t.post(`agents/${builtId}/delete`).catch(() => {})
    }
  } },
] satisfies SmokeJourney[]
