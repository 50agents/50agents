// Reads our own records into the graders' Evidence: the agent and its runs, each run's trace, its Tasks, Needs you items, the
// plan as the draft route shows it. Only GETs; nothing here spends a credit.
import type { Api } from "./client"
import { wait } from "./client"
import type { Draft, Evidence, Need, Run, Step, Task } from "./graders"
import type { CaseId } from "./cases"

type RawRun = { id: number; status: string; why: string; recap: string | null; output?: string | null; item?: Run["item"]; waits?: Run["waits"]; credits?: number | null; startedAt?: string }
type RawAgent = { id: string; name: string; status?: string; apps?: string[]; address?: string | null; runs?: RawRun[] }
export type RawDraft = { id: string; status: string; name: string; job: string; instructions: string; steps?: unknown; apps: string[]; planning: { state: string; question?: string; error?: string } | null; agent: { id: string; build: { key: string; state: string; note?: string }[] } | null; trial?: { state: string; run?: number; item?: Run["item"]; error?: string } | null; setup?: { cards: { app: string; fields: { key: string }[] }[]; answers?: unknown; suggested?: unknown }; places?: { picked: string[] }[] }

const read = async <T>(api: Api, p: string): Promise<T | null> => { const r = await api.raw(p); return r.status < 400 ? r.json() as T : null }
const labelsOf = (x: unknown): string[] => !x || typeof x !== "object" ? [] : Object.values(x as object).flatMap(v => v && typeof v === "object" && "label" in v ? [String((v as { label: unknown }).label)] : labelsOf(v))

export const draftOf = (d: RawDraft): Draft => ({
  apps: d.apps ?? [], text: [d.name, d.job, d.instructions, JSON.stringify(d.steps ?? "")].join("\n"),
  cards: (d.setup?.cards ?? []).map(c => ({ app: c.app, fields: c.fields.map(f => f.key) })),
  picked: [...(d.places ?? []).flatMap(p => p.picked), ...labelsOf(d.setup?.answers), ...labelsOf(d.setup?.suggested)],
  planning: d.planning?.state ?? null,
})
export const getDraft = (api: Api, id: string) => read<RawDraft>(api, `agents/drafts/${id}`)
export const getAgent = (api: Api, id: string) => read<RawAgent>(api, `agents/${id}`)
export const traceOf = async (api: Api, run: number): Promise<{ status: number; steps: Step[] }> => {
  const r = await api.raw(`agents/runs/${run}/trace`)
  return { status: r.status, steps: r.status < 400 ? (r.json().steps ?? []) as Step[] : [] }
}
const running = (runs: RawRun[]) => runs.some(r => r.status === "running")

/** Polls until the agent has at least `min` runs and none is running (up to `ms`); the runs, or null on the time limit. */
export async function settled(api: Api, agent: string, min = 1, ms = 11 * 60_000): Promise<RawRun[] | null> {
  for (const end = Date.now() + ms; Date.now() < end; await wait(4000)) {
    const a = await getAgent(api, agent)
    if (a?.runs && a.runs.length >= min && !running(a.runs)) return a.runs
  }
  return null
}

/** The needs an agent opened since a time (by its id or its name). */
export async function needsOf(api: Api, agent: { id: string; name: string }, since: string): Promise<Need[]> {
  const all = await read<(Need & { by?: { id?: string; name?: string } })[]>(api, "needs?all=1") ?? []
  return all.filter(n => (n.createdAt ?? "") >= since && (n.by?.id === agent.id || n.by?.name === agent.name || n.title.includes(agent.name)))
}
export async function runsOf(api: Api, agent: string): Promise<Run[]> {
  const a = await getAgent(api, agent)
  return Promise.all((a?.runs ?? []).map(async r => ({ id: r.id, status: r.status, why: r.why, recap: r.recap, output: r.output ?? null, item: r.item ?? null, waits: r.waits ?? [], credits: r.credits ?? null, startedAt: r.startedAt, steps: (await traceOf(api, r.id)).steps })))
}
export async function tasksOf(api: Api, runs: Run[]): Promise<Task[]> {
  const ids = [...new Set(runs.flatMap(r => r.waits.map(w => w.taskId)))]
  return (await Promise.all(ids.map(id => read<Task>(api, `tasks/${id}`)))).filter((t): t is Task => !!t)
}
/** Everything the graders read for one agent. `extra` and the draft and trial are the case's own. */
export async function gather(api: Api, id: CaseId, agent: { id: string; name: string }, since: string, more: Partial<Evidence> = {}): Promise<Evidence> {
  const runs = await runsOf(api, agent.id)
  return { id, runs, needs: await needsOf(api, agent, since), tasks: await tasksOf(api, runs), ...more }
}
