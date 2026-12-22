// Cost step C (D346, product/specs/captain-cost.md): the modules' guides Captain rarely needs stop going into every call.
// Measured live (27 Nov): a plain Captain message is about 12,400 input tokens, almost all our own prompt and tools; every
// 1,000 characters cut saves about 0.35 credits a message. Most module text stays inline because Captain needs it on the
// common asks (Memory's facts, the connected apps, the agents and apps lists, Tasks' run_action rules, Apps' and
// Automations' drafting rules): reading it as a guide would add a model round to nearly every message (speed counts as
// much as credits, the manager, 27 Nov). These five are read on demand with read_guide; each index line carries the one
// rule Captain needs before deciding to read it.
import { tool } from "@/server/tools"

/** Module id -> the index line Captain sees in place of the whole guide (these lines describe other modules: Promises §3). */
export const ON_DEMAND: Record<string, string> = {
  templates: `Playbooks (/playbooks): ready-made things by job. A message ending "Fit it to my business." is a complete ask from one: call draft_agent (or build_app) in this reply, before any question. Read the guide for the list of playbooks, when they ask for ideas, or when draft_agent answers matches.`,
  care: `Care (/care) keeps every agent running and fixes what breaks. Read the guide before answering why something did not work or did the wrong thing, or before fixing one.`,
  settings: `Settings (/settings): credits, spending and what each agent may do alone. Read the guide before answering about credits, spending, plans or settings.`,
  browser: `Browser agents (draft_agent kind "browser") use websites like a person, for sites with no app. Read the guide before drafting or changing one.`,
  onboarding: `This workspace is new, with nothing made yet: read the onboarding guide before your first answer.`,
}

/** The index in place of the on-demand modules' guides (only those whose guide has text right now). */
export function guideIndex(ids: string[]): string {
  const lines = ids.filter(id => ON_DEMAND[id]).map(id => `- ${id}: ${ON_DEMAND[id]}`)
  return lines.length ? `Guides (read_guide with the module's name gives its whole guide; read it when its line says, once a chat is enough):\n${lines.join("\n")}` : ""
}

/** Splits the modules' prompts: inline ones stay; the on-demand ones become one index section, id "guides". */
export function splitGuides<T extends { id: string; text: string }>(sections: T[]): { id: string; text: string }[] {
  const inline = sections.filter(s => !(s.id in ON_DEMAND))
  const index = guideIndex(sections.filter(s => s.id in ON_DEMAND).map(s => s.id))
  return index ? [...inline, { id: "guides", text: index }] : inline
}

export const READ_GUIDE = "read_guide"
export const READ_GUIDE_DESCRIPTION = "Reads one module's whole guide (playbooks, Care, settings, browser agents, onboarding) when its line under Guides says to. The guide is your instructions, as if it were in this prompt."
export const readGuideTool = () => tool("chief", READ_GUIDE, READ_GUIDE_DESCRIPTION,
  { module: { type: "string", description: "The module's name as listed under Guides: templates, care, settings, browser or onboarding" } }, ["module"])

/** read_guide's answer: the module's own prompt text, unchanged, or a plain refusal for a name not under Guides. */
export function readGuide(module: unknown, sections: { id: string; text: string }[]) {
  const id = typeof module === "string" ? module.trim().toLowerCase().replace(/^playbooks?$/, "templates") : ""
  if (!(id in ON_DEMAND)) return { ok: false, error: `There is no guide called "${String(module).slice(0, 40)}". The guides are: ${Object.keys(ON_DEMAND).join(", ")}.` }
  const s = sections.find(x => x.id === id)
  if (!s?.text) return { ok: true, module: id, guide: "Nothing to read for this one right now.", next: "Carry on without it." }
  return { ok: true, module: id, guide: s.text, next: "Follow it as part of your instructions for this chat." }
}

export const LOOK_ELSEWHERE = "look_elsewhere"
export const LOOK_ELSEWHERE_DESCRIPTION = "What happened outside this chat in the last 7 days: AI agents' and automations' changes, Care's fixes and failed runs. Call it when asked what changed, what failed or what Care did."
export const lookElsewhereTool = () => tool("chief", LOOK_ELSEWHERE, LOOK_ELSEWHERE_DESCRIPTION, {}, [])

/** D3: the one line left in the prompt in place of Elsewhere's lines. */
export const elsewhereCount = (n: number) =>
  n ? `\n\nElsewhere in the workspace (last 7 days): ${n} line${n === 1 ? "" : "s"} of changes or failed runs outside this chat. Asked what changed, what failed or what Care did: call look_elsewhere; a failed run there is not a request to fix it.` : ""
