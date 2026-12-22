// Automations' end-to-end journeys, against the hosted app:
// 1. Chief drafts an automation through draft_agent (round trip checked with hookHits) and the plan is real (kind, steps,
//    an AI step); the Build tap makes its flow in viaSocket and runs it once with the latest email (clients are at
//    example.com, so nothing is ever sent); its runs are taken in; Pause and Resume; Chief answers about it. Pass or fail, every
//    Needs you item it caused is answered (declined) and the automation is deleted with its flow (D196: live is the real product).
// 2. Its runs route answers for an unknown automation with 404, not a crash.
import type { Smoke, SmokeJourney } from "@/features/types"
import { CHIEF } from "@/lib/product"
import bench from "./bench"
import { fillSetup } from "./fill"

/** Build it ends as a draft: its flow made, nothing run. Then Make it live, then Run now, and its run. */
async function buildLiveAndRun(t: Parameters<SmokeJourney["run"]>[0], draftId: string, builtId: string) {
  let d: Draft | undefined
  for (let i = 0; i < 40; i++) {
    d = await t.get<Draft>(`agents/drafts/${draftId}`)
    if (d.agent && d.agent.status !== "building") break
    if (d.agent?.build.some(s => s.state === "failed" || s.state === "needs")) break
    await wait(3000)
  }
  t.ok(d?.agent?.build.find(s => s.key === "flow")?.state === "done", `its flow was not made: ${JSON.stringify(d?.agent?.build)}`)
  const draft = await t.get<Agent & { draft?: boolean }>(`agents/${builtId}`)
  t.ok(draft.draft === true && draft.status === "paused" && !draft.runs.length, `Build it did not end as a draft with no run: ${draft.status}, draft ${draft.draft}, ${draft.runs.length} runs`)
  await t.post(`agents/${builtId}/pause`, { paused: false }) // Make it live
  const live = await t.get<Agent & { draft?: boolean }>(`agents/${builtId}`)
  t.ok(live.status === "live" && !live.draft, `Make it live did not make it live: ${live.status}`)
  await t.post(`agents/${builtId}/run`)
  let a = live
  for (let i = 0; i < 70 && !a.runs.some(r => r.why === "now" && r.status !== "running"); i++) { await wait(3000); a = await t.get<Agent & { draft?: boolean }>(`agents/${builtId}`) }
  const run = a.runs.find(r => r.why === "now" && r.status !== "running")
  t.ok(run, "Run now left no finished run in 3.5 minutes")
  return { a, run: run! }
}
/** SMOKE_KEEP=automations keeps what a journey made and prints its id, so a failing run's log can be read (job 1, 20 Nov:
 *  viaSocket took 76 s one time and over 3 minutes the next, standup 19). Its Needs you items are still declined. */
const KEEP = (process.env.SMOKE_KEEP ?? "").split(",").map(x => x.trim()).includes("automations")
async function cleanUp(t: Smoke, id: string, name: string) {
  if (KEEP) {
    // the final sweep (scripts/smoke.ts) skips it too (live, 20 Nov: it was kept here, then swept)
    ;((globalThis as { smokeKept?: Set<string> }).smokeKept ??= new Set()).add(id)
    return void console.log(`[smoke] kept ${name}: ${id} (SMOKE_KEEP=automations; delete it when read)`)
  }
  await t.post(`agents/${id}/delete`).catch(() => {})
}
type Draft = { id: string; kind: string; steps: string[]; asksFirst: string[]; when: string; planning?: { state: string; question?: string; error?: string } | null; agent: { id: string; status: string; build: { key: string; state: string; note?: string }[] } | null }
/** The builder plans after draft_agent answered (harness batch 2): wait until the card is ready, asking or failed (4 min). */
async function planned(t: Parameters<SmokeJourney["run"]>[0], id: string): Promise<Draft> {
  for (let i = 0; i < 80; i++) {
    const d = await t.get<Draft>(`agents/drafts/${id}`)
    if (!d.planning) return d
    // its set-up cards (20 Nov), filled as a person would; the same build carries on
    if (d.planning.state === "asking" && await fillSetup(t, id)) { await wait(3000); continue }
    t.ok(d.planning.state === "working", `the builder stopped: ${d.planning.state} ${d.planning.question ?? d.planning.error ?? ""}`)
    await wait(3000)
  }
  throw new Error("the builder did not finish planning in 4 minutes")
}
type Agent = { id: string; status: string; when: string; runs: { status: string; why: string; recap: string | null; output?: string | null; item: { title: string } | null }[] }
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))
type Need = { id: string; status: string; createdAt: string; chat?: string | null; by?: { id?: string; name?: string } | null; choices: { id: string }[] }

/** Live is the real product: pass or fail, every Needs you item this journey caused is answered (declined, or
 *  its last choice when it has no decline), so nothing a test made stays on the team's Home. */
async function clearNeeds(t: Smoke, since: string, agent: { id?: string; name: string }) {
  const open = (await t.get<Need[]>("needs")).filter(n => n.status === "open" && n.createdAt >= since
    && ((agent.id && n.by?.id === agent.id) || n.by?.name === agent.name || n.chat?.startsWith("chief-smoke")))
  for (const n of open) {
    const choice = n.choices.find(c => /decline|cancel|skip|no|dont|not/i.test(c.id)) ?? n.choices.at(-1)
    if (choice) await t.post(`needs/${n.id}/answer`, { choice: choice.id, note: "Automated check." }).catch(() => {})
  }
}

const journeys = [
  { name: "an unknown automation answers 404", run: async t => {
    let status = 0
    try { await t.post("automations/agent-000000000000/sync") } catch (err) { status = /404/.test(String(err)) ? 404 : 1 }
    t.ok(status === 404, "POST /api/automations/<unknown>/sync did not answer 404")
  } },
  { name: `${CHIEF} drafts an automation, a tap builds it as a draft, Make it live, it runs, pauses and is deleted`, run: async t => {
    // the account a new plan reads and sends with is the newest working one (P93): the send goes to its own address, so it
    // is "to you" whichever Gmail accounts the workspace has (90d4e59's live check: a second Gmail made it ask)
    const me = (await t.get<{ id: number; app: string; status: string; account: string }[]>("connections")).filter(c => c.app === "Gmail" && c.status === "ok").sort((a, b) => b.id - a.id)[0]?.account
    t.ok(me && /@/.test(me), "no working Gmail connection with an address (connect one at /connections)")
    const name = `Smoke ping ${Date.now() % 100000}`, since = new Date().toISOString()
    let builtId: string | undefined
    try {
      const answer = await t.ask(`Make me an automation named "${name}": every new email in Gmail from anyone at @example.com is a client email; write one line on what they want, then send that line to me by Gmail at ${me} (a Send Email step). Draft it now, do not ask me anything first, and make a new one even if a similar automation exists.`)
      t.ok(((await t.hookHits())["/hooks/agents/draft_agent"] ?? "") >= since, "viaSocket never called draft_agent (run this against the hosted app)")
      const draftId = /"id"\s*:\s*"(draft-[a-z0-9]+)"/.exec(answer)?.[1]
      t.ok(draftId, `${CHIEF}'s answer holds no agent_plan widget: ${answer.slice(0, 200)}`)
      const plan = await planned(t, draftId!)
      t.ok(plan.kind === "automation", `${CHIEF} drafted a ${plan.kind}, not an automation`)
      t.ok(plan.steps.some(s => s.includes("(AI)")), `the plan has no AI step: ${JSON.stringify(plan.steps)}`)
      t.ok(plan.asksFirst.some(s => /on its own/.test(s)), `the send to the person is not marked as on its own: ${JSON.stringify(plan.asksFirst)}`)
      builtId = (await t.post<{ id: string }>(`agents/drafts/${draftId}/build`)).id
      const { a, run } = await buildLiveAndRun(t, draftId!, builtId)
      t.ok(run.item?.title, "Run now left no work item")
      t.ok(/mail|message/i.test(a.when), `its "when" does not say what starts it: ${a.when}`)
      await t.post(`automations/${builtId}/sync`)
      await t.post(`agents/${builtId}/pause`, { paused: true })
      t.ok((await t.get<Agent>(`agents/${builtId}`)).status === "paused", "Pause did not pause it")
      await t.post(`agents/${builtId}/pause`, { paused: false })
      const about = await t.ask(`What does my automation ${name} do?`)
      t.ok(/example\.com|client/i.test(about), `${CHIEF} did not answer about the automation: ${about.slice(0, 200)}`)
    } finally {
      await clearNeeds(t, since, { id: builtId, name })
      if (builtId) await cleanUp(t, builtId, name) // deletes its flow in viaSocket too
    }
  } },
  // Job 1 (P43, D233): a read job is checked on its result, not only on "it ran". It reads the check workspace's real mail
  // from the last 7 days (it has some: the Tasks journey reads it), the plan's search was tried on real data, the run
  // found mail and its report names what the trial found, and its chat says the window. The report goes to an
  // example.com address, so it asks first and is declined: nothing is sent.
  { name: "a read job finds the mail that is there and its report lists it (job 1)", run: async t => {
    const name = `Smoke digest ${Date.now() % 100000}`, since = new Date().toISOString()
    let builtId: string | undefined
    try {
      const answer = await t.ask(`Make me an automation named "${name}" that runs only when asked: search my Gmail for every email from the last 7 days, write a short report listing each email's subject, and email that report to report@example.com. Draft it now, do not ask me anything first, and make a new one even if a similar automation exists.`)
      const draftId = /"id"\s*:\s*"(draft-[a-z0-9]+)"/.exec(answer)?.[1]
      t.ok(draftId, `${CHIEF}'s answer holds no agent_plan widget: ${answer.slice(0, 200)}`)
      const plan = await planned(t, draftId!)
      t.ok(plan.kind === "automation", `${CHIEF} drafted a ${plan.kind}, not an automation`)
      t.ok(plan.steps.some(s => /Tried now: found [1-9]/.test(s)), `its search was not tried on real data, or found nothing: ${JSON.stringify(plan.steps)}`)
      t.ok(plan.steps.some(s => /\b(7|seven)[ -]days?\b|168 hours|week/i.test(s)), `the plan shows no window for "the last 7 days": ${JSON.stringify(plan.steps)}`)
      builtId = (await t.post<{ id: string }>(`agents/drafts/${draftId}/build`)).id
      const { run: first } = await buildLiveAndRun(t, draftId!, builtId)
      // what is there: the same search, tried now
      const known = await t.post<{ ok: boolean; count: number | null; titles: string[] }>(`automations/${builtId}/trial`, {})
      t.ok(known.ok && (known.count ?? 0) > 0 && known.titles.length, `the trial found no mail in the check workspace: ${JSON.stringify(known).slice(0, 300)}`)
      t.ok(first?.output && /found [1-9]/.test(first.output), `the run's search found nothing, or its record does not say: ${first?.status} "${first?.recap ?? ""}" ${(first?.output ?? "").slice(0, 400)}`)
      const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()
      const out = norm(first!.output!)
      t.ok(known.titles.some(x => norm(x).length > 3 && out.includes(norm(x).slice(0, 24))), `the run's report names none of the mail that is there (${known.titles.slice(0, 3).join(" | ")})`)
      const chat = await t.post<{ reply: string }>(`agents/${builtId}/chat`, { message: "What time window did your last run search?" })
      t.ok(/\b(7|seven)[ -]days?\b|168|week|after/i.test(chat.reply), `its chat did not say the window: ${chat.reply.slice(0, 200)}`)
    } finally {
      await clearNeeds(t, since, { id: builtId, name })
      if (builtId) await cleanUp(t, builtId, name)
    }
  } },
  // the bench (harness batch 5): only with BENCH=1, each case a journey of its own (2 to 3 minutes of AI credits)
  ...(process.env.BENCH ? bench : []),
] satisfies SmokeJourney[]
/** `BENCH_ONLY=1` with BENCH=1 runs the bench cases alone: the two standing journeys cost about 120 credits a run (9 Dec). */
export default process.env.BENCH && process.env.BENCH_ONLY === "1" ? bench : journeys
