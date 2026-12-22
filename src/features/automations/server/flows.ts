// viaSocket flows: the module from https://viasocket.com/docs/automations.md?format=sdk (not in viasocket-apps 0.19 yet).
// Server only. A refused call still answers HTTP 200 with the refusal in its body. Shapes from real calls on 11 Nov 2026.
import { workspace } from "@/server/viasocket"
import { VS } from "@/server/env"

const API = "https://flow-api.viasocket.com"
/** Every call to viaSocket's flow service ends after 20 s with a plain reason (pattern 5). */
const LIMIT = 20_000
const limited = (ms = LIMIT) => AbortSignal.timeout(ms)
const RUN = "https://flow.sokt.io"

async function post<T = Record<string, any>>(fn: string, body: Record<string, unknown>, ms = LIMIT): Promise<T> {
  const res = await fetch(`${RUN}/func/${fn}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: limited(ms) })
  const p = await res.json().catch(() => null) as any
  if (!p || p.status === 400 || p.success === false || p.data?.success === false) throw new Error(p?.data?.message || p?.message || `viaSocket refused (${res.status})`)
  return p as T
}

/** Short-lived; derived for each build, edit or read, never stored. */
export async function flowToken(): Promise<string> {
  const res = await fetch(`${API}/users/register`, { headers: { authorization: await workspace().token() }, signal: limited() })
  const p = await res.json().catch(() => null) as any
  if (!res.ok || !p?.data?.token) throw new Error(p?.message || `viaSocket sign-in for flows failed (${res.status})`)
  return p.data.token
}

export type Trigger =
  | { triggerType: "plugin"; trigger_id: string; auth_id: string; inputData: Record<string, unknown> }
  /** timezone: an IANA zone; left out, viaSocket runs it in the product's own zone, the same for every workspace
   *  (docs/automations.md, skill 2026-11-19), so we always send the workspace's */
  | { triggerType: "cron"; cronStatement: string; timezone?: string }
  | { triggerType: "webhook" }
export type FlowStep = { stepname: string; code: string; service_action_functions: { name: string; auth_id: string; action_id: string }[] }

/** Making a flow sometimes takes viaSocket past 20 s (standup 9: six time-outs on 18 to 20 Nov, a retry worked): it gets 30. */
export const CREATE_MS = 30_000
export const createFlow = async (token: string, title: string, description: string) =>
  (await post<{ data: { script_id: string } }>("scrisgf5H0hN", { title, description, projectId: VS.projectId, proxy_auth_token: token }, CREATE_MS)).data.script_id
export const setTrigger = (token: string, scriptId: string, t: Trigger) => post("scrij2DSRMlP", { scriptId, projectId: VS.projectId, ...t, proxy_auth_token: token })
/** Replaces every step: a step left out is deleted. */
export const saveSteps = (token: string, scriptId: string, steps: FlowStep[]) => post("scrigkyMNOEC", { scriptId, steps, proxy_auth_token: token })
export const readFlow = (token: string, scriptId: string) =>
  post<{ trigger: Record<string, unknown>; steps: FlowStep[] }>("scriiZYPU6I3", { scriptId, env: "prod", proxy_auth_token: token })

/** Starts a run now with `body` as what came in (any flow takes it, an event flow too). Answers the run's id. */
export async function hit(scriptId: string, body: unknown): Promise<string | null> {
  const res = await fetch(`${RUN}/func/${scriptId}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}), signal: limited() })
  const p = await res.json().catch(() => null) as any
  if (!res.ok) throw new Error(p?.message || `viaSocket did not start it (${res.status})`)
  return typeof p?.flowHitId === "string" ? p.flowHitId : null
}

/** One run as viaSocket keeps it (30 days). The raw entry's requestSnapshot holds request headers: never shown. */
export type FlowRun = {
  flowHitId: string; status: "success" | "failed"; createdAt: string
  console: Record<string, string>
  /** creditsUsed: viaSocket's credits for that step (only AI steps carry it; tested 12 Nov). */
  steps: { id: string; ok: boolean; ms: number; creditsUsed: number }[]
  results: Record<string, unknown>
  /** What came in (the event or the call's body), for a hand-off to the agent. Never shown raw. */
  input: unknown
}
export async function runHistory(token: string, scriptId: string, limit = 40): Promise<FlowRun[]> {
  const res = await fetch(`${API}/logs/orgId/${VS.orgId}?projectId=${VS.projectId}&scriptId=${scriptId}&page=1&limit=${limit}`, { headers: { proxy_auth_token: token }, signal: limited() })
  if (!res.ok) throw new Error(`viaSocket run history: ${res.status}`)
  const rows = ((await res.json()) as any)?.data?.finalResponse ?? []
  return (rows as any[]).map(r => {
    let results: Record<string, unknown> = {}
    try { results = JSON.parse(r.responseSnapshot || "{}") } catch { /* kept empty */ }
    let input: unknown = null
    try { const q = typeof r.requestSnapshot === "string" ? JSON.parse(r.requestSnapshot) : r.requestSnapshot; input = q?.body ?? null } catch { /* none */ }
    return {
      flowHitId: String(r.flowHitId), status: r.status === "failed" ? "failed" : "success", createdAt: String(r.createdAt),
      console: r.console && typeof r.console === "object" ? r.console : {},
      steps: (r.stepOrderJsonData ?? []).map((s: any) => ({ id: String(s.id), ok: s.success !== false && s.status !== 400, ms: Number(s.timeTaken) || 0, creditsUsed: Number(s.creditsUsed) || 0 })),
      results, input,
    }
  })
}
