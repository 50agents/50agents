// What a duty run teaches the app's brief (D338, apps 1f-b item 5): code only, no AI. A good run (done, or waits on a send's yes, 1h) that kept its recipe (this run, not an older one) adds
// one line under "What works"; a failed run adds one under "What to avoid". A line holds only the duty's title, the date, app
// and action names and tool names: never a record value, an input, a subject or a model's words (the fenced-data rule).
import { kv } from "@/server/db"
import { agentsApi } from "./agents-api"

type Api = Pick<typeof agentsApi, "appendBrief" | "dutyRecipe" | "failedSteps">
/** A name worth keeping: a slug or action key as viaSocket writes it. Anything else (a model's words in an input) is dropped. */
const NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/
const names = (xs: string[]) => [...new Set(xs.filter(x => NAME.test(x)))]
let logged = false
const downOnce = (why: string) => { if (logged) return; logged = true; console.error(`[apps] brief lines skipped: ${why}`) }

/** After a duty run ends. `agent` is the member, `app` the app that owns the brief, `key` the duty's key (its recipe's name).
 *  kv `apps:works:<agent>:<duty>` and `apps:avoid:<agent>:<duty>` keep the line as last written without its date, so the same
 *  recipe on a later day is not written twice. Memory down or refusing: skipped, logged once, never retried in a loop (the
 *  next run is the next try). Never throws. */
export async function learnFromRun(app: string, agent: string, d: { key: string; title: string }, r: { id: number; status: string; endedAt?: string | null }, api: Api = agentsApi) {
  try {
    const title = d.title.replace(/\s+/g, " ").trim().slice(0, 80), date = (r.endedAt ?? new Date().toISOString()).slice(0, 10)
    const heading = r.status === "done" || r.status === "waits" ? "What works" : r.status === "failed" ? "What to avoid" : null
    if (!heading) return
    const slot = `${heading === "What works" ? "apps:works" : "apps:avoid"}:${agent}:${d.key}`
    let core: string, line: string
    if (heading === "What works") {
      const steps = api.dutyRecipe(agent, d.key, r.id).filter(s => NAME.test(s.app) && NAME.test(s.action)).map(s => `${s.app} ${s.action}`)
      if (!steps.length) return
      core = `${title}: worked with ${steps.join(", ")}`; line = `${title}: worked on ${date} with ${steps.join(", ")}`
    } else {
      const tools = names(api.failedSteps(r.id))
      if (!tools.length) return
      core = `${title}: failed at ${tools.join(", ")}`; line = `${title}: failed on ${date} at ${tools.join(", ")}`
    }
    if (kv.get<string | null>(slot, null) === core) return
    const wrote = await api.appendBrief(app, heading, line)
    if (wrote) kv.set(slot, core)
    else downOnce(wrote === null ? "this copy has no Memory" : "the brief has no such heading or is full")
  } catch (err) { downOnce((err as Error).message) }
}
