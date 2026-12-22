// Playbooks (Templates in the code; "Playbooks" wherever people see it): the curated list (list.ts), with which apps are connected and whether app templates can be made here, and a
// line in Chief's instructions so it can recommend one. No tools of its own: a template is started by sending its ask to
// Chief, which plans it like anything else (draft_agent, build_app), with nothing built before the person's Build tap.
// Reads other features only through their exported helpers, loaded by path, so Templates runs (with less) without them.
import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { Hono } from "hono"
import type { Feature } from "@/server/feature"
import { JOBS, KIND_WORD, TEMPLATES, type Template } from "./list"

type Agents = { kindOf: (k: string) => unknown }
type Connections = { connected: () => Promise<{ name: string; status: string }[]> }

const here = import.meta.dirname
async function load<T>(rel: string): Promise<T | null> {
  const file = path.join(here, "..", rel)
  if (!fs.existsSync(file)) return null
  try { return (await import(pathToFileURL(file).href)) as T } catch (err) { console.error(`[templates] ${rel} did not load`, (err as Error).message); return null }
}
let mods: Promise<{ agents: Agents | null; connections: Connections | null }> | undefined
const deps = () => (mods ??= Promise.all([load<Agents>("agents/server.ts"), load<Connections>("connections/server.ts")]).then(([agents, connections]) => ({ agents, connections })))

/** The kinds this copy of 50agents can make. A template whose kind is missing (apps before the Apps slice) is left out. */
const KIND_OF: Record<Template["kind"], string | null> = { normal: "agent", browser: "browser", automation: "automation", app: "app", once: null }
async function available(): Promise<Template[]> {
  const { agents } = await deps()
  return TEMPLATES.filter(t => { const k = KIND_OF[t.kind]; return !k || k === "agent" || !!agents?.kindOf(k) })
}

const api = new Hono()

/** The templates this workspace can start, each app marked connected (working) or not. */
api.get("/", async c => {
  const { connections } = await deps()
  const conns = (await connections?.connected().catch(() => [])) ?? []
  const works = new Set(conns.filter(x => x.status === "works").map(x => x.name.toLowerCase()))
  const list = await available()
  return c.json({
    jobs: JOBS.map(j => ({ ...j, count: list.filter(t => t.job === j.key).length })),
    templates: list.map(({ start, recipe, ...t }) => ({ ...t, apps: t.apps.map(a => ({ ...a, connected: works.has(a.name.toLowerCase()) })) })),
  })
})

export default {
  api,
  // D302 (23 Nov): budget 800 characters; Captain's prompt must stay under viaSocket's 50,000. Titles only; details live on /playbooks.
  prompt: async () => {
    const list = await available()
    return `Playbooks (/playbooks): ready-made things by job. A tap sends their ask ending "Fit it to my business.": a complete ask, so call draft_agent (or build_app) in this reply before any question, even with apps not connected (plan first, then a connect card per missing app); ask under the plan only what only they know. A direct ask is planned at once, never answered with only a link. A browsing ask ("ideas for my shop?"): name the fitting playbooks. If draft_agent answers matches: say which, then choices "Open <name>" for each and "Make a new one anyway" (draft again with new_anyway: true). Say "playbook", never "template". The playbooks: ${list.map(t => t.title).join("; ")}.`
  },
} satisfies Feature
