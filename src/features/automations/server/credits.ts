// Credits for a flow run. viaSocket runs the flow, so its AI steps and app actions never pass through askAI: each
// run taken in is charged here, once. Settings is loaded by path, so Automations works without it (nothing is charged).
// `chargesOf` is pure, tested in credits.test.ts.
import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"
import type { Requester } from "@/server/feature"
import type { FlowRun } from "./flows"
import { webHostOf, type Plan } from "./plan"
import * as S from "./store"
import { appInfo } from "./design"
import { draftOfAgent } from "@/features/agents/server"
import { allTools } from "@/features/agents/server/harness/custom"

/** `app`: the app's own name (Gmail), for Settings' every-charge log; an AI step is "AI". */
export type FlowCharge = { by: Requester; what: string; flowCredits: number; app?: string } | { by: Requester; what: string; action: "read" | "change"; app?: string }
type Settings = { charge: (c: FlowCharge) => number; actKindOf: (key: string, o?: { toSelf?: boolean }) => string; spentBy?: (owner: string, fromIso: string, toIso?: string) => number; spentByWhat?: (owner: string, fromIso: string, whats: string[], toIso?: string) => number }

/** What one run costs: each AI step by viaSocket's own creditsUsed (only AI steps carry it, tested 12 Nov), and each app
 *  action that ran (not one that waited on the person or was skipped, filtered or failed) as a read or a change. */
export function chargesOf(plan: Plan, fr: FlowRun, by: Requester, kindOf: (key: string) => string, appName: (slug: string) => string = s => s, _toolMethod: (tool: string) => string | undefined = () => undefined): FlowCharge[] {
  const out: FlowCharge[] = [], R = fr.results as Record<string, Record<string, unknown> | undefined>
  for (const s of plan.steps) {
    const step = fr.steps.find(x => x.id === s.name)
    if (!step) continue
    if (s.type === "ai" && step.creditsUsed > 0) out.push({ by, what: `AI step: ${s.say}`.slice(0, 80), flowCredits: step.creditsUsed, app: "AI" })
    // a page or address read that ran is one read, "Web" (never a change; a skipped or failed one costs nothing)
    if (s.type === "api" && step.ok) {
      const r = R[s.name]
      // with `each` (P179) one read for every address that was read, ones that failed included only when a page came back
      const times = s.each ? Math.max(0, (Number(r?.count) || 0) - (Number(r?.failed) || 0)) : 1
      if (r && !r.skipped && r.error === undefined) for (let i = 0; i < times; i++) out.push({ by, what: `Read ${webHostOf(s.url) || "a web page"}`.slice(0, 80), action: "read", app: "Web" })
    }
    // a tool step is charged by our route when its call goes out, by the tool's method then, whatever it answered (api-b L4,
    // 30 Nov; before, a call answered 4xx or 5xx failed the step and was never charged), and an approved one when approved
    if (s.type === "action" && step.ok) {
      const r = R[s.name]
      if (!r || r.skipped || r.ask || r.error !== undefined) continue
      // a step done for each item ran once per item that worked (sends that asked first are charged when approved)
      const times = s.each ? Math.max(0, (Number(r.count) || 0) - (Number(r.failed) || 0) - (Array.isArray(r.asks) ? r.asks.length : 0)) : 1
      for (let i = 0; i < times; i++) out.push({ by, what: s.action.replace(/_/g, " "), action: kindOf(s.action) === "read" ? "read" : "change", app: appName(s.app) })
    }
  }
  return out
}

let cache: Promise<Settings | null> | undefined
const settings = () => (cache ??= (async () => {
  const file = path.join(import.meta.dirname, "../../settings/server.ts")
  if (!fs.existsSync(file)) return null
  try { return (await import(pathToFileURL(file).href)) as Settings } catch (err) { console.error("[automations] settings did not load", err); return null }
})())

/** What setting this automation up cost: every credit the ledger charged to the plan it was built from (planning, its
 *  tests and checks, P49), read from our server's record, so a refresh or another screen never resets it ( *  "it gets reset on any screen change or when refreshed"). Null without Settings or a plan. Changes later are charged to
 *  the automation itself and show in its month like any work. */
export async function setupCredits(agent: string): Promise<number | null> {
  const st = await settings(), draft = draftOfAgent(agent)
  if (!st?.spentBy || !draft) return null
  try { return Math.round(st.spentBy(draft, "2000-01-01T00:00:00.000Z") * 10) / 10 } catch { return null }
}

/** Every credit the ledger charged to one plan while it was built (operator diagnostics). Null without Settings. */
export async function draftCredits(draft: string): Promise<number | null> {
  const st = await settings()
  if (!st?.spentBy) return null
  try { return Math.round(st.spentBy(draft, "2000-01-01T00:00:00.000Z") * 10) / 10 } catch { return null }
}

/** What a build's own AI calls are charged as (the builder's turns and the card designer, the judge, the test's AI steps). */
export const BUILD_WHATS = ["Plan", "Plan check", "Plan test"]
/** One build's own spend: its owner's build charges since it was made, never the automation's runs or Care's work
 *  (credits burn review, 24 Nov). Two builds of one owner at once still count each other's (the day cap only stops sooner).
 *  Null without Settings. */
export async function buildCredits(owner: string, sinceIso: string): Promise<number | null> {
  const st = await settings()
  if (!st?.spentByWhat) return null
  try { return Math.round(st.spentByWhat(owner, sinceIso, BUILD_WHATS) * 10) / 10 } catch { return null }
}

/** Charges one run once (however often it is seen). Without Settings it charges nothing. */
export async function chargeRun(a: { id: string; name: string; face: string }, plan: Plan, fr: FlowRun) {
  const st = await settings()
  if (!st || !S.claimCharge(fr.flowHitId)) return
  const by: Requester = { name: a.name, kind: "automation", id: a.id, crew: [a.face] }
  const names = new Map<string, string>()
  for (const s of plan.steps) if (s.type === "action" && !names.has(s.app)) names.set(s.app, (await appInfo(s.app).catch(() => null))?.name ?? s.app)
  const methods = new Map(allTools().map(t => [t.id, t.method]))
  for (const c of chargesOf(plan, fr, by, k => st.actKindOf(k), slug => names.get(slug) ?? slug, t => methods.get(t))) try { st.charge(c) } catch (err) { console.error("[automations] charge", (err as Error).message) }
}

/** An approved send that asked first ran outside the flow: charged as its kind of action. */
export async function chargeAction(by: Requester, key: string, app?: string) {
  const st = await settings()
  if (st) try { st.charge({ by, what: key.replace(/_/g, " "), action: st.actKindOf(key) === "read" ? "read" : "change", ...(app ? { app } : {}) }) } catch (err) { console.error("[automations] charge", (err as Error).message) }
}

/** A call to the person's own API (a tool step): one charge, named by the tool, a read for a GET and a change otherwise. */
export async function chargeTool(by: Requester, name: string, action: "read" | "change") {
  const st = await settings()
  if (st) try { st.charge({ by, what: `Call ${name}`.slice(0, 80), action, app: name }) } catch (err) { console.error("[automations] charge", (err as Error).message) }
}
