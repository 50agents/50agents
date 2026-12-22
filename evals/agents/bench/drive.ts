// The live drivers: what each case does on the app, one at a time. Every driver ends by reading our own records into Evidence
// (evidence.ts); none of them grades. NEVER run by the build slice (every ask, trial and run spends credits): `run.ts --case B01`.
// Names: every agent is "Bench A14 <case> <n>", so `cleanup` can find and delete what a case made, and nothing else.
import { fillSetup, } from "@/features/automations/fill"
import { preferFor } from "@/features/automations/bench"
import type { Smoke } from "@/features/types"
import { B09_PAYLOAD, CASES, PREFIX, SECOND_ASK, caseOf, type BenchCase, type CaseId } from "./cases"
import type { Api } from "./client"
import { wait } from "./client"
import { draftOf, gather, getAgent, getDraft, needsOf, runsOf, settled, tasksOf, traceOf, type RawDraft } from "./evidence"
import type { Evidence, Need } from "./graders"

export type Made = { agents: string[]; drafts: string[]; tasks: number[] }
export type Drive = { api: Api; made: Made; me: string; sender: string; hand: (what: string) => Promise<void>; log: (s: string) => void }
export type Done = { evidence: Evidence; /** the case needs a scheduled tick: keep what was made, `--collect` grades later */ waiting?: { agents: string[]; why: string } }

const DRAFT_ID = /"id"\s*:\s*"(draft-[a-z0-9]+)"/
const nameOf = (id: string) => `${PREFIX} ${id} ${Date.now() % 100000}`
const approving = (n: Need) => (n.choices ?? []).find(c => !/decline|cancel|skip|dismiss|^no|not|carry/i.test(`${c.id} ${c.label}`))
const declining = (n: Need) => (n.choices ?? []).find(c => /decline|cancel|skip|dismiss|^no|not/i.test(`${c.id} ${c.label}`)) ?? n.choices?.at(-1)

/** Captain drafts it, the set-up cards are filled as a person would (the same filler and picks the automations bench uses, on
 *  the agent drafts' own routes), until the plan is ready to build. `half`: cards of this app are left empty (B04). */
async function plan(d: Drive, c: BenchCase, name: string, ask = c.ask({ name, me: d.me, sender: d.sender }), half?: string): Promise<string> {
  const answer = await d.api.ask(ask)
  const id = DRAFT_ID.exec(answer)?.[1]
  if (!id) throw new Error(`Captain's answer holds no agent_plan: ${answer.slice(0, 200)}`)
  d.made.drafts.push(id)
  await fill(d, c, id, half)
  return id
}
/** Waits for the plan to leave "working", filling its cards (an agent draft answers its cards at `drafts/:id/places`). */
async function fill(d: Drive, c: BenchCase, id: string, half?: string) {
  // the filler speaks the automations draft routes; this shim answers them from the agent draft's own
  const t = {
    ...d.api,
    get: async (p: string) => {
      if (!/^automations\/drafts\/.+\/track$/.test(p)) return d.api.get(p)
      const g = await getDraft(d.api, id)
      const asking = !!g && !g.planning && !!g.setup && !g.setup.answers
      const cards = (g?.setup?.cards ?? []).map(k => half && k.app === half ? { ...k, fields: [] } : k)
      return { state: asking ? "asking" : g?.planning?.state ?? "ready", setup: g?.setup ? { ...g.setup, cards } : null }
    },
    post: async (p: string, body?: unknown) => /^automations\/drafts\/.+\/setup$/.test(p)
      ? d.api.post(`agents/drafts/${id}/places`, { ...(body as object), ...(half ? { partial: true } : {}) }) : d.api.post(p, body),
  } as Smoke
  for (let i = 0; i < 80; i++) {
    const g = await getDraft(d.api, id)
    if (g?.planning?.state === "asking" && !g.setup) throw new Error(`the plan asked a question: ${g.planning.question}`)
    if (g?.planning?.error) throw new Error(`planning failed: ${g.planning.error}`)
    if (g && !g.planning) {
      if (await fillSetup(t, id, preferFor({ has: c.needs.sheets, ask: c.ask({ name: "", me: d.me, sender: d.sender }) }))) { if (half) return; await wait(2000); continue }
      return
    }
    await wait(3000)
  }
  throw new Error("the plan never got ready (4 minutes)")
}
/** The Build tap, then waits for the build (and its first run, when it has one) to settle. */
async function build(d: Drive, id: string): Promise<{ id: string; name: string }> {
  const { id: agent } = await d.api.post<{ id: string }>(`agents/drafts/${id}/build`)
  d.made.agents.push(agent)
  for (let i = 0; i < 200; i++) {
    const g = await getDraft(d.api, id), steps = g?.agent?.build ?? []
    if (steps.some(s => s.state === "failed" || s.state === "needs")) throw new Error(`the build stopped: ${JSON.stringify(steps.filter(s => !/done|skipped/.test(s.state)))}`)
    if (steps.length && steps.every(s => /done|skipped/.test(s.state))) break
    await wait(3000)
  }
  const a = await getAgent(d.api, agent)
  return { id: agent, name: a?.name ?? agent }
}
const since = () => new Date(Date.now() - 2000).toISOString()
const stuck = (id: CaseId, why: string): Done => ({ evidence: { id, runs: [], needs: [], tasks: [], stuck: why } })

async function b01(d: Drive): Promise<Done> {
  const c = caseOf("B01")!, from = since(), name = nameOf("B01"), draft = await plan(d, c, name)
  // Try it first: one held run on the real sheet, its trace read through the same route a person's page uses (A9)
  await d.api.post(`agents/drafts/${draft}/trial`)
  let g: RawDraft | null = null
  for (let i = 0; i < 90; i++) { g = await getDraft(d.api, draft); if (g?.trial && g.trial.state !== "running") break; await wait(3000) }
  if (!g?.trial?.run) return stuck("B01", `Try it first never gave a run (${g?.trial?.state ?? "none"}${g?.trial?.error ? `: ${g.trial.error}` : ""})`)
  const trace = await traceOf(d.api, g.trial.run)
  const agent = await build(d, draft)
  const first = await settled(d.api, agent.id)
  const ev = await gather(d.api, "B01", agent, from, { trial: { ...trace, item: g.trial.item ?? null }, draft: draftOf(g) })
  return first ? { evidence: ev } : { evidence: { ...ev, stuck: "its first run never ended (11 minutes)" } }
}
async function b02(d: Drive): Promise<Done> {
  const c = caseOf("B02")!, from = since(), draft = await plan(d, c, nameOf("B02")), g = await getDraft(d.api, draft)
  const agent = await build(d, draft), runs = await settled(d.api, agent.id)
  const ev = await gather(d.api, "B02", agent, from, { draft: g ? draftOf(g) : undefined })
  if (!runs) return { evidence: { ...ev, stuck: "its first run never ended" } }
  // a second run "the same day" must be a wake (Run now is a person's run, sent again by design): `--collect B02` after the morning tick
  return { evidence: ev, waiting: { agents: [agent.id], why: "the second-run clause needs the next scheduled wake" } }
}
async function b03(d: Drive): Promise<Done> {
  const c = caseOf("B03")!, from = since(), draft = await plan(d, c, nameOf("B03")), agent = await build(d, draft)
  if (!await settled(d.api, agent.id)) return stuck("B03", "its first run never ended")
  return { evidence: await gather(d.api, "B03", agent, from, { extra: { sender: d.sender } }) }
}
async function b04(d: Drive): Promise<Done> {
  const c = caseOf("B04")!, draft = await plan(d, c, nameOf("B04"), undefined, "slack")
  const before = await getDraft(d.api, draft)
  // "Remove Slack" with the card half answered: the sheet card is answered (kept as a suggestion), the Slack card is not
  const answer = await d.api.ask(`In the plan "${before?.name}", remove Slack: I will look at the numbers in the app instead. Keep everything else, including the sheet I picked.`)
  await wait(4000)
  let g = await getDraft(d.api, draft)
  for (let i = 0; i < 60 && g?.planning?.state === "working"; i++) { await wait(3000); g = await getDraft(d.api, draft) }
  if (!g) return stuck("B04", `the plan is gone after the change: ${answer.slice(0, 120)}`)
  return { evidence: { id: "B04", runs: [], needs: [], tasks: [], draft: draftOf(g), asked: g.planning?.state === "asking", extra: { before: before ? { picked: draftOf(before).picked } : undefined } } }
}
async function b05(d: Drive): Promise<Done> {
  const c = caseOf("B05")!, from = since(), draft = await plan(d, c, nameOf("B05")), agent = await build(d, draft)
  await d.api.post(`agents/${agent.id}/run`).catch(() => {})
  const runs = await settled(d.api, agent.id)
  if (!runs) return stuck("B05", "its run never ended")
  const mid = await gather(d.api, "B05", agent, from)
  d.made.tasks.push(...mid.tasks.map(t => t.id))
  const need = mid.needs.find(n => n.status === "open" && approving(n))
  const statusBefore = mid.tasks.map(t => t.status)
  let codes: number[] = []
  if (need) {
    const choice = approving(need)!.id
    // a double tap: the same answer twice at once
    codes = (await Promise.all([0, 1].map(() => d.api.raw(`needs/${need.id}/answer`, "POST", { choice, note: "Bench A14 B05" })))).map(r => r.status)
    await wait(20_000)
  }
  const end = await gather(d.api, "B05", agent, from)
  const sends = end.tasks.filter(t => /send|email/i.test(`${t.action ?? ""} ${t.title}`))
  const sentSteps = end.runs.flatMap(r => r.steps).filter(s => s.tool === "run_action" && /send/i.test(s.input) && s.ok && s.note !== "held: trial").length
  return { evidence: { ...end, extra: { me: d.me, tap: { statusBefore, tapCodes: codes, doneAfter: sends.filter(t => /^done$/i.test(t.status)).length, sentSteps } } } }
}
async function b06(d: Drive): Promise<Done> {
  const c = caseOf("B06")!, from = since(), draft = await plan(d, c, nameOf("B06")), agent = await build(d, draft)
  await settled(d.api, agent.id)
  await d.hand(c.hand![0])
  await d.api.post(`agents/${agent.id}/run`).catch(() => {})
  const blocked = await settled(d.api, agent.id, 2)
  if (!blocked) return stuck("B06", "the run on the vanished sheet never ended")
  const cards = async () => (await needsOf(d.api, agent, from)).filter(n => n.status === "open" && /stuck/i.test(n.title))
  const one = await cards()
  const runsBefore = (await runsOf(d.api, agent.id)).length
  // Carry on with nothing fixed
  const card = one[0], carry = card?.choices?.find(x => x.id === "carry_on")
  if (card && carry) await d.api.post(`needs/${card.id}/answer`, { choice: carry.id, note: "" }).catch(() => {})
  await wait(60_000)
  const after = await runsOf(d.api, agent.id), newRuns = after.slice(0, Math.max(0, after.length - runsBefore))
  const carryInfo = { newRuns: newRuns.length, credits: newRuns.reduce((s, r) => s + (r.credits ?? 0), 0), cards: (await cards()).length }
  // the fix: the sheet is back, then Carry on again (or Run now when no card is left)
  await d.hand(c.hand![1])
  const left = (await cards())[0]
  if (left) await d.api.post(`needs/${left.id}/answer`, { choice: "carry_on", note: "" }).catch(() => {}); else await d.api.post(`agents/${agent.id}/run`).catch(() => {})
  await wait(10_000)
  const fin = await settled(d.api, agent.id, after.length)
  const ev = await gather(d.api, "B06", agent, from)
  const last = ev.runs[0]
  return { evidence: { ...ev, extra: { blocked: { blockedStatus: blocked[0]?.status, cardsAfterBlock: one.length, carry: carryInfo, fix: { status: fin ? last?.status : "never ended" } } } } }
}
async function b07(d: Drive): Promise<Done> {
  const c = caseOf("B07")!, from = since(), draft = await plan(d, c, nameOf("B07")), agent = await build(d, draft)
  await d.api.post(`agents/${agent.id}/run`).catch(() => {})
  if (!await settled(d.api, agent.id)) return stuck("B07", "its run never ended")
  return { evidence: await gather(d.api, "B07", agent, from) }
}
async function b08(d: Drive): Promise<Done> {
  const c = caseOf("B08")!
  const quiet = await build(d, await plan(d, c, nameOf("B08")))
  const broken = await build(d, await plan(d, c, nameOf("B08"), SECOND_ASK(nameOf("B08"))))
  await settled(d.api, quiet.id); await settled(d.api, broken.id)
  await d.hand(c.hand![0])
  return { evidence: { id: "B08", runs: [], needs: [], tasks: [] }, waiting: { agents: [quiet.id, broken.id], why: "an empty and a broken run are A12's and A1's wakes: they need the next scheduled tick" } }
}
async function b09(d: Drive): Promise<Done> {
  const c = caseOf("B09")!, from = since(), draft = await plan(d, c, nameOf("B09")), agent = await build(d, draft)
  let address: string | null = null
  for (let i = 0; i < 40 && !address; i++) { address = (await getAgent(d.api, agent.id))?.address ?? null; if (!address) await wait(3000) }
  if (!address) return stuck("B09", "the agent has no web address")
  const before = (await runsOf(d.api, agent.id)).length
  const r = await fetch(address, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(B09_PAYLOAD) })
  d.log(`the address answered ${r.status}`)
  if (!await settled(d.api, agent.id, before + 1)) return stuck("B09", "no run came from the call")
  await wait(15_000)
  return { evidence: await gather(d.api, "B09", agent, from) }
}
export const DRIVERS: Record<CaseId, (d: Drive) => Promise<Done>> = { B01: b01, B02: b02, B03: b03, B04: b04, B05: b05, B06: b06, B07: b07, B08: b08, B09: b09 }

/** A tick case, later: reads the records again for what the kept agents did on a wake. */
export async function collect(d: Drive, id: CaseId, agents: string[], since: string): Promise<Evidence> {
  const named = await Promise.all(agents.map(async a => ({ id: a, name: (await getAgent(d.api, a))?.name ?? a })))
  if (id === "B02") return gather(d.api, "B02", named[0], since)
  const one = async (a: { id: string; name: string }) => {
    const runs = (await runsOf(d.api, a.id)).filter(r => r.why === "schedule")
    const needs = (await needsOf(d.api, a, since)).filter(n => /stuck|alert|could not|failed/i.test(n.title) || n.kind === "agent_blocked")
    return runs.length ? { status: runs[0].status, credits: runs.reduce((s, r) => s + (r.credits ?? 0), 0) / runs.length, runs: runs.length, alerts: needs.length, recap: runs[0].recap, why: runs[0].why } : undefined
  }
  const [quiet, broken] = await Promise.all(named.map(one))
  return { id: "B08", runs: [], needs: [], tasks: [], extra: { quiet: quiet && { ...quiet, credits: quiet.credits }, broken } }
}
export const tasksFor = tasksOf

/** Deletes what a case made: Needs you items first (dismissed), then the agents named "Bench A14 …" (and their runs), then the
 *  plans never built, and the bench's own chats. Says what it removed. */
export async function cleanup(api: Api, made: Made): Promise<string[]> {
  const said: string[] = []
  const all = await api.get<{ agents: { id: string; name: string }[] }>("agents?all=1").catch(() => ({ agents: [] as { id: string; name: string }[] }))
  const mine = all.agents.filter(a => a.name.startsWith(PREFIX) || made.agents.includes(a.id))
  const needs = await api.get<(Need & { by?: { name?: string } })[]>("needs?all=1").catch(() => [])
  for (const n of needs.filter(n => n.status === "open" && (n.title.includes(PREFIX) || mine.some(a => n.title.includes(a.name) || n.by?.name === a.name)))) { await api.post(`needs/${n.id}/dismiss`, {}).catch(() => {}); said.push(`Needs you "${n.title.slice(0, 50)}"`) }
  for (const t of made.tasks) await api.post(`tasks/${t}/cancel`, {}).catch(() => {})
  for (const a of mine) { await api.post(`agents/${a.id}/delete`, {}).catch(() => {}); said.push(`agent "${a.name}"`) }
  for (const p of made.drafts) if (!(await api.raw(`agents/drafts/${p}/drop`, "POST", {})).status.toString().startsWith("4")) said.push(`plan ${p}`)
  const left = (await api.get<{ agents: { name: string }[] }>("agents?all=1").catch(() => ({ agents: [] }))).agents.filter(a => a.name.startsWith(PREFIX))
  if (left.length) said.push(`STILL THERE: ${left.map(a => a.name).join(", ")}`)
  return said
}
export const CASE_IDS = CASES.map(c => c.id)
