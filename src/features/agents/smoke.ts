// Agents' end-to-end journeys, against the hosted app:
// 1. Chief drafts an agent through draft_agent and shows its plan (round trip checked with hookHits); the Build tap (the API the card calls) builds it; the
//    first run reads Gmail and calls run_action as itself (round trip checked with hookHits); a send it wants waits in Needs you and is declined (nothing is sent on every deploy); the receipt
//    is in Activity; its chat changes it (a version, and a lesson in its Memory) and Undo brings it back; Chief answers about it. Then it is deleted.
// 2. The list the sidebar and Home read comes back in shape.
import type { Smoke, SmokeJourney } from "@/features/types"
import { CHIEF } from "@/lib/product"

type Draft = { id: string; status: string; kind: string; name: string; planning: { state: string; question?: string; error?: string } | null; agent: { id: string; status: string; build: { key: string; state: string; note?: string }[] } | null }
type Agent = { id: string; name: string; when: string; runs: { status: string; why: string; recap: string | null; waits: { needId: string | null; status: string }[] }[]; versions: { n: number; undone: boolean }[] }
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))
/** A read that one gateway answer does not fail (25 Nov: GET /drafts/:id answered 502 at 149 s while the app stayed up and
 *  the agent's run went on and finished; the check's own reader tries a GET again only when no answer came). A 502, 503 or
 *  504 is read again twice, 3 s apart. Reads only: a POST is never sent twice. */
async function read<T>(t: Smoke, p: string): Promise<T> {
  for (let i = 0; ; i++) {
    try { return await t.get<T>(p) } catch (err) {
      if (i >= 2 || !/: 50[234]\b/.test((err as Error).message)) throw err
      await wait(3000)
    }
  }
}
type Need = { id: string; status: string; chat: string | null; createdAt: string; by: { id?: string; name?: string }; choices: { id: string; label: string }[] }

/** Nothing a test makes stays on the team's Home: every open Needs you item this journey caused (by its agent, or in
 *  one of smoke's own Chief chats since it began) is declined, or given its last answer when it has no decline. */
async function clearNeeds(t: Smoke, since: string, agent: { id?: string; name: string }) {
  const open = (await read<Need[]>(t, "needs")).filter(n => n.status === "open" && n.createdAt >= since
    && ((agent.id && n.by?.id === agent.id) || n.by?.name === agent.name || n.chat?.startsWith("chief-smoke")))
  for (const n of open) {
    const choice = (n.choices ?? []).find(c => /decline|cancel|skip|no|dont|not/i.test(c.id)) ?? n.choices?.at(-1)
    if (choice) await t.post(`needs/${n.id}/answer`, { choice: choice.id, note: "Automated check." }).catch(() => {})
  }
}

export default [
  { name: "the agents list answers", run: async t => {
    const r = await read<{ agents: unknown[] }>(t, "agents")
    t.ok(Array.isArray(r.agents), "GET /api/agents did not answer a list")
  } },
  { name: `${CHIEF} drafts an agent, a tap builds it, its send waits in Needs you, its chat changes it`, run: async t => {
    const me = (await read<{ app: string; status: string; account: string }[]>(t, "connections")).find(c => c.app === "Gmail" && c.status === "ok")?.account
    t.ok(me && /@/.test(me), "no working Gmail connection with an address (connect one at /connections)")
    const name = `Smoke mail ${Date.now() % 100000}`, since = new Date().toISOString()
    let builtId: string | undefined, planId: string | undefined
    try {
      const answer = await t.ask(`Make me an AI agent named "${name}": every weekday at 9, read my unread mail and send me a summary at ${me}. Draft it now, do not ask me anything first, and make a new one even if a similar agent exists.`)
      t.ok(((await t.hookHits())["/hooks/agents/draft_agent"] ?? "") >= since, "viaSocket never called draft_agent (run this against the hosted app)")
      const draftId = /"id"\s*:\s*"(draft-[a-z0-9]+)"/.exec(answer)?.[1]
      t.ok(draftId, `${CHIEF}'s answer holds no agent_plan widget`)
      planId = draftId
      // a person taps Build it once the card is ready (26 Nov: posted at once, a plan still being worked out answered 409
      // "It is still being planned" twice in a row); its planning is null once ready. Up to 3 minutes, then the state it was in.
      let plan = await read<Draft>(t, `agents/drafts/${draftId}`)
      for (let i = 0; i < 60 && plan.planning && plan.planning.state === "working"; i++) { await wait(3000); plan = await read<Draft>(t, `agents/drafts/${draftId}`) }
      t.ok(!plan.planning, `its plan never got ready to build: ${JSON.stringify(plan.planning)} (kind ${plan.kind})`)
      // this journey proves an AI agent's build and first run; asked for one by name, Captain must draft that kind
      t.ok(plan.kind === "agent", `${CHIEF} drafted a ${plan.kind}, not the AI agent asked for`)
      const built = await t.post<{ id: string }>(`agents/drafts/${draftId}/build`)
      builtId = built.id
      let d: Draft | undefined
      for (let i = 0; i < 180; i++) { // the first run reads mail and asks to send: up to 9 minutes (a run may take 8, plus its build)
        d = await read<Draft>(t, `agents/drafts/${draftId}`)
        // its agent was removed under the journey (25 Nov: a check run alongside removed every "Smoke …" agent, and this
        // waited 9 minutes to say "undefined"): say so at once
        t.ok(d.agent, `its agent ${built.id} is gone from the plan while it was built (is another check running at the same time? its sweep removes every "Smoke …" agent)`)
        const first = d.agent?.build.find(s => s.key === "first")
        if (first && (first.state === "done" || first.state === "failed")) break
        if (d.agent?.build.some(s => s.state === "failed" || s.state === "needs")) break
        await wait(3000)
      }
      {
        const first = d?.agent?.build.find(s => s.key === "first")
        t.ok(first?.state === "done", `the first run did not finish: ${JSON.stringify(d?.agent?.build.filter(s => s.state !== "done"))}`)
        // its run reached Tasks' tools as itself, through viaSocket (D194: proven only on the live app)
        const hits = await t.hookHits()
        t.ok((hits[`/hooks/tasks/a/${built.id}/run_action`] ?? "") >= since, "viaSocket never called the agent's run_action (its Gmail read and send)")
        const a = await read<Agent>(t, `agents/${built.id}`)
        const run = a.runs.find(r => r.why === "first")
        // D268: a send to the person's own address runs on its own (done); a send to anyone else waits in Needs you
        const need = run?.waits.find(w => w.status === "needs" && w.needId)
        const sent = run?.waits.find(w => w.status === "done" || w.status === "running" || w.status === "held")
        t.ok(need || sent, `the first run neither sent the summary to the owner nor left it waiting in Needs you (run: ${JSON.stringify(run)})`)
        if (need) await t.post(`needs/${need.needId}/answer`, { choice: "decline", note: "Automated check." })
        // its work item
        const done = (await read<Agent>(t, `agents/${built.id}`)).runs.find(r => r.why === "first") as unknown as { id: number; item: { title: string } | null }
        t.ok(done?.item?.title, "the first run delivered no work item")
        const receipt = (await read<{ events: { at: string; agent: string }[] }>(t, "activity")).events.find(e => e.at >= since && e.agent === name)
        t.ok(receipt, "no receipt by the agent in Activity")
        // its chat: a change leaves a version, Undo brings it back
        const c = await t.post<{ version: number | null }>(`agents/${built.id}/chat`, { message: "Run at 8:30 instead." })
        t.ok(c.version, "changing the time in its chat left no version")
        t.ok((await read<Agent>(t, `agents/${built.id}`)).when.includes("8:30"), "the time did not change")
        await t.post(`agents/${built.id}/undo`, { n: c.version })
        t.ok((await read<Agent>(t, `agents/${built.id}`)).when.includes("9:00"), "Undo did not bring 9:00 back")
        // judging is ours: a correction to how it works becomes a lesson in its Memory (a schedule change is only a version)
        const fix = await t.post<{ version: number | null }>(`agents/${built.id}/chat`, { message: "From now on, put anything from Stripe at the top of the summary." })
        t.ok(fix.version, "a correction to how it works left no version")
        let lessons = 0
        for (let i = 0; i < 30 && !lessons; i++) { lessons = (await read<{ lessons: unknown[] }>(t, `memory/owners/${built.id}`)).lessons.length; if (!lessons) await wait(3000) }
        t.ok(lessons > 0, "the correction in its chat left no lesson in its Memory (90 s)")
        // Chief knows it
        const about = await t.ask(`What does my agent ${name} do, and when does it run?`)
        t.ok(/9/.test(about) && /mail/i.test(about), `${CHIEF} did not answer about the agent: ${about.slice(0, 200)}`)
      }
    } finally {
      // pass or fail: delete it first (a run still going stops and can open nothing more), then answer what it left in
      // Needs you, and look once more after a moment for anything that landed while it stopped
      if (builtId) await t.post(`agents/${builtId}/delete`).catch(() => {})
      // a plan it never built is dropped, so no open "Smoke mail" plan is left behind (26 Nov: three were, each asking on its card)
      else if (planId) await t.post(`agents/drafts/${planId}/drop`).catch(() => {})
      await clearNeeds(t, since, { id: builtId, name }).catch(() => {})
      await wait(15_000)
      await clearNeeds(t, since, { id: builtId, name }).catch(() => {})
    }
    // reached only when the journey passed: its cleanup must have held
    t.ok(!(await read<{ agents: { id: string }[] }>(t, "agents")).agents.some(a => a.id === builtId), `the test agent ${builtId} is still there after its delete`)
    t.ok(!(await read<Need[]>(t, "needs")).some(n => n.status === "open" && n.createdAt >= since && (n.by?.id === builtId || n.by?.name === name)), "the test agent left something open in Needs you")
  } },
] satisfies SmokeJourney[]
