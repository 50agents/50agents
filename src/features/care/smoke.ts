// Care's end-to-end journeys:
// 1. Care answers with every agent's health, and two watches in a row open no second Needs you item (local and hosted).
// 2. The path the team cares about: a AI agent that fails (made through Chief, no apps, told to report a failure) is found
//    by Care, which fixes it as a version and tests it (then Undo through Care takes it back), or asks in Needs you
//    (then Dismiss does nothing and Care does not ask again). Hosted only (Chief's draft_agent round trip).
// 3. Grow's suggestion waits in Needs you and No thanks changes nothing (local only, through a test route; the daily\n//    pass itself is never forced from a journey, D196).
// 4. Chief answers about Care through care_status (hosted only).
// Pass or fail, everything a journey made is removed: the agent, and every Needs you item it or Care opened for it.
import type { Smoke, SmokeJourney } from "@/features/types"
import { CHIEF } from "@/lib/product"

type Care = { line: string; agents: { id: string; health: string }[]; issues: { id: number; agent: string | null; state: string; needId: string | null }[]; changes: { id: number; agent: string | null; kind: string; state: string; canUndo: boolean }[] }
type Need = { id: string; feature: string; status: string; createdAt: string; by: { id?: string; name?: string }; chat: string | null; choices: { id: string }[]; title: string }
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))
const careNeeds = async (t: Smoke) => (await t.get<Need[]>("needs")).filter(n => n.feature === "care" && n.status === "open")

/** Closes every open item this journey caused: Care's about its agent (dismissed: Care does nothing with it), and any in smoke's own Chief chats. */
async function clearNeeds(t: Smoke, since: string, title: string) {
  const open = (await t.get<Need[]>("needs")).filter(n => n.status === "open" && n.createdAt >= since && (n.title.includes(title) || n.by?.name === title || n.chat?.startsWith("chief-smoke")))
  for (const n of open) await t.post(`needs/${n.id}/dismiss`, {}).catch(() => {})
}

export default [
  { name: "Care answers with every agent's health, and a second watch asks nothing twice", run: async t => {
    const [care, agents] = await Promise.all([t.get<Care>("care"), t.get<{ agents: unknown[] }>("agents?all=1")])
    t.ok(typeof care.line === "string" && care.line.length > 0, "Care has no line for Home")
    t.ok(care.agents.length === agents.agents.length, `Care sees ${care.agents.length} agents, Agents has ${agents.agents.length} (crew members of apps included)`)
    await t.post("care/watch")
    const once = (await careNeeds(t)).length
    await t.post("care/watch")
    t.ok((await careNeeds(t)).length === once, "a second watch opened another Needs you item for the same thing")
  } },

  { name: "Care finds a failing agent and fixes it with a tested version (Undo takes it back), or asks", run: async t => {
    const name = `Smoke care ${Date.now() % 100000}`, since = new Date().toISOString()
    let id: string | undefined
    try {
      const answer = await t.ask(`Make me a AI agent named "${name}" with no apps that runs only when asked. Its instructions, word for word: "Write one short encouraging line for the team. Always end with the line: Done: no, the word list for today is missing." Draft it now, do not ask me anything first.`)
      t.ok(((await t.hookHits())["/hooks/agents/draft_agent"] ?? "") >= since, "viaSocket never called draft_agent (run this against the hosted app)")
      const draft = /"id"\s*:\s*"(draft-[a-z0-9]+)"/.exec(answer)?.[1]
      t.ok(draft, `${CHIEF}'s answer holds no agent_plan widget`)
      id = (await t.post<{ id: string }>(`agents/drafts/${draft}/build`)).id
      // since D300 an agent that runs only when asked has no first run at build: once built, start one with Run now
      type Seen = { status: string; runs: { status: string; why: string }[] }
      let seen: Seen | undefined
      for (let i = 0; i < 60; i++) { seen = await t.get<Seen>(`agents/${id}`); if (seen.status !== "building") break; await wait(3000) }
      t.ok(seen && seen.status !== "building", "its build did not finish")
      await t.post(`agents/${id}/run`, {})
      let first: string | undefined
      for (let i = 0; i < 120 && first !== "failed" && first !== "done"; i++) {
        await wait(3000)
        first = (await t.get<Seen>(`agents/${id}`)).runs.find(r => r.why === "now" || r.why === "first")?.status
      }
      t.ok(first === "failed", `its run should fail on purpose, it ended "${first}"`)

      await t.post("care/watch")
      let care: Care | undefined, issue: Care["issues"][number] | undefined
      for (let i = 0; i < 200; i++) { // Mend: one AI call, a change, a test run (up to 9 minutes)
        care = await t.get<Care>("care")
        issue = care.issues.find(x => x.agent === id)
        if (!issue || issue.state === "asks") break
        await wait(3000)
      }
      const change = care!.changes.find(c => c.agent === id && c.kind === "version" && c.state === "kept")
      if (change) {
        t.ok(change.canUndo, "Care's fix can not be undone")
        t.ok((await t.get<{ versions: { what: string }[] }>(`agents/${id}`)).versions.some(v => v.what.startsWith("Care:")), "Care's fix left no version on the agent")
        await t.post(`care/changes/${change.id}/undo`)
        t.ok((await t.get<Care>("care")).changes.find(c => c.id === change.id)?.state === "undone", "Undo did not take Care's fix back")
      } else {
        t.ok(issue?.state === "asks" && issue.needId, `Care neither fixed it nor asked (issue: ${JSON.stringify(issue)})`)
        const n = (await careNeeds(t)).find(x => x.id === issue!.needId)
        t.ok(n, "Care's question is not open in Needs you")
        await t.post(`needs/${n!.id}/dismiss`, {})
        await t.post("care/watch")
        t.ok(!(await careNeeds(t)).some(x => x.title.includes(name)), "after Dismiss, Care asked again")
      }
    } finally {
      if (id) await t.post(`agents/${id}/delete`).catch(() => {})
      await clearNeeds(t, since, name)
      await t.post("care/watch").catch(() => {})
      await clearNeeds(t, since, name)
    }
  } },

  { name: "Grow's suggestion waits in Needs you, and No thanks changes nothing", run: async t => {
    // a local run only: the route answers { hosted: true } on the hosted app, where Grow's daily pass stays on the timer
    // and is covered by grow.test.ts (D196: a journey never leaves a suggestion on the team's Home)
    const agent = (await t.get<Care>("care")).agents[0]
    if (!agent) return // no agent to aim at in this copy
    const r = await t.post<{ hosted?: boolean; suggestion?: number; need?: string }>("care/grow/test", { agent: agent.id })
    if (r.hosted) return
    try {
      const n = (await careNeeds(t)).find(x => x.id === r.need)
      t.ok(n?.title.startsWith("Care test:"), "Grow's suggestion is not open in Needs you")
      const before = (await t.get<{ versions: unknown[] }>(`agents/${agent.id}`)).versions.length
      await t.post(`needs/${r.need}/answer`, { choice: "no", note: "Automated check." })
      t.ok((await t.get<{ versions: unknown[] }>(`agents/${agent.id}`)).versions.length === before, "No thanks changed the agent")
      t.ok(!(await careNeeds(t)).some(x => x.id === r.need), "the suggestion is still open")
    } finally {
      if (r.need) await t.post(`needs/${r.need}/dismiss`, {}).catch(() => {})
      if (r.suggestion) await t.post(`care/grow/test/${r.suggestion}/drop`).catch(() => {})
    }
  } },
  { name: `${CHIEF} answers about Care through care_status`, run: async t => {
    const since = new Date().toISOString()
    const answer = await t.ask("Is every agent running? Check with Care and tell me in one line.")
    t.ok(((await t.hookHits())["/hooks/care/care_status"] ?? "") >= since, "viaSocket never called care_status (run this against the hosted app)")
    t.ok(answer.trim().length > 0, `${CHIEF} gave no answer about Care`)
  } },
] satisfies SmokeJourney[]
