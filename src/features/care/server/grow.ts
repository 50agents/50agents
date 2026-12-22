// Grow, Care's third helper ("Yes, build Grow"): it notices how the person uses each agent and suggests one
// change at a time, as a Needs you item with Try it and No thanks. Try it is a version by Care (Undo on Care's Changes);
// a turned-down or dismissed suggestion is never offered again. At most one open suggestion per agent and one new one a
// day across the workspace; agents only (an app's crew is the app builder's, D199). It reads the agent's job,
// instructions, last runs, its versions (what the person changed) and how its sends were answered (Tasks' tasksBy).
import { askAI, asSystem } from "@/server/ai"
import { MODEL, SERVICE } from "@/features/chief/prompt"
import type { NeedItem } from "@/server/feature"
import { CARE } from "../crew"
import { deps, MAX_INSTRUCTIONS, rulesOf, type Agent, type Deps } from "./deps"
import * as S from "./store"
import { BY } from "./watch"

const DAY = 864e5
export type Idea = { suggest: boolean; title: string; why: string; what: string; instructions: string }
/** What one AI call is given and answers, swapped in tests. */
export type Think = (a: Agent, facts: string, turnedDown: string[]) => Promise<Idea>

/** One pass, on the timer after Watch: tidy, then maybe one new suggestion. Returns the suggestion id when one was made. */
/** Grow is automatic work, even from a tap: run as the system. */
export const grow = (think: Think = propose, only?: string): Promise<number | null> => asSystem(() => growOnce(think, only))
async function growOnce(think: Think, only?: string): Promise<number | null> {
  const d = await deps(), A = d.agents
  tidy(d)
  if (!rulesOf(d).grow || !A?.allAgents || !A.runsOfAgent || !A.changeAgent || !A.instructionsOf || !d.needs) return null
  // one look a day across the workspace, whether or not it found an idea (P102: "nothing to suggest" used to ask again on
  // every tick); `only` (the local test route) aims at one agent and skips the limits
  const looks = S.growLooks.get(), suggested = S.lastSuggestionAt()
  const last = [suggested, looks.at].filter(Boolean).sort().at(-1)
  if (!only && last && Date.now() - new Date(last).getTime() < DAY) return null

  const busy = new Set([...S.openSuggestions().map(x => x.agent), ...S.openIssues().map(i => i.agent).filter(Boolean) as string[]])
  const candidates = A.allAgents()
    // never an app itself: its own Review is Grow for it (one Care, proposal 6)
    .filter(a => only ? a.id === only : a.status === "live" && !a.app && a.kind !== "app" && !busy.has(a.id))
    .filter(a => only || !S.suggestionsOf(a.id).some(x => Date.now() - new Date(x.at).getTime() < 7 * DAY)) // a week between ideas for one agent
    .map(a => ({ a, runs: A.runsOfAgent!(a.id, 20) }))
    .filter(x => only || x.runs.length >= 5)
    // only an agent with runs since Grow last read it: the same runs give the same answer (P102)
    .filter(x => only || (x.runs[0]?.id ?? 0) > (looks.agents[x.a.id] ?? 0))
    .sort((x, y) => y.runs.length - x.runs.length)
  for (const { a, runs } of candidates.slice(0, 3)) {
    const turnedDown = S.suggestionsOf(a.id).filter(x => x.state === "declined" || x.state === "dismissed").map(x => x.what)
    // never suggest on instructions it cannot read whole, nor a change longer than an agent keeps (contradiction 9)
    if ((await A.instructionsOf?.(a.id).catch(() => "") ?? "").length > MAX_INSTRUCTIONS) continue
    // the look counts before the AI call, so an answer of no idea, or a throw, still spends the day's look (P102)
    if (!only) S.growLooks.set({ at: new Date().toISOString(), agents: { ...S.growLooks.get().agents, [a.id]: runs[0]?.id ?? 0 } })
    const idea = await think(a, await factsOf(d, a, runs), turnedDown)
    if (!idea.suggest || !idea.instructions.trim() || idea.instructions.trim().length > MAX_INSTRUCTIONS || turnedDown.some(t => same(t, idea.what))) continue
    const id = S.addSuggestion({ agent: a.id, title: idea.title, what: idea.what, why: idea.why, instructions: idea.instructions })
    const need = d.needs.openNeed({
      feature: "care", kind: "grow", label: "A suggestion", title: idea.title, purpose: idea.why, by: BY, source: `${CARE} · Grow`,
      facts: [{ label: "Agent", value: a.name }, { label: "The change", value: idea.what }],
      choices: [{ id: "try", label: "Try it" }, { id: "no", label: "No thanks" }],
      recommend: "Try it: it is a new version you can undo on Care.", payload: { grow: id },
    } as NeedItem)
    S.setSuggestion(id, { state: "open", needId: need })
    return id
  }
  return null
}

/** The person's tap: Try it makes the change as a version by Care; No thanks remembers it so it is never offered again. */
export async function answerGrow(id: number, choice: string) {
  const d = await deps(), s = S.getSuggestion(id), A = d.agents
  if (!s || s.state !== "open") return
  if (choice !== "try") return void S.setSuggestion(id, { state: "declined" })
  const a = A?.getAgent?.(s.agent)
  if (!a || !A?.changeAgent) throw new Error("This agent is gone, so there is nothing to change.")
  const v = await A.changeAgent(a.id, { instructions: s.instructions }, `Care: ${s.what}`.slice(0, 80))
  // an automation works out its new steps after the change, like a fix (C7): if they could not be made, take it back
  if (a.kind === "automation") {
    const why = d.settledTest ? await d.settledTest(a.id).then(r => (r.ok ? null : r.why)).catch(err => String((err as Error).message))
      : await A.changeSettled?.(a.id).catch(err => String((err as Error).message)) ?? null
    if (why) {
      await A.undoAgent?.(a.id, v).catch(() => null)
      S.setSuggestion(id, { state: "gone" }) // not the person's no: it may be suggested again
      d.activity?.receipt({ agent: CARE, what: `${a.name}: I could not make "${s.what}" (${why.slice(0, 160)}), so nothing changed.`, ok: false })
      return
    }
  }
  S.setSuggestion(id, { state: "tried", version: v })
  S.addChange({ agent: a.id, kind: "grow", what: s.what, why: s.why, version: v })
  d.activity?.receipt({ agent: CARE, what: `${a.name}: ${s.what}. Your suggestion to try; undo it on Care.` })
}

/** Open suggestions that left Needs you without an answer (Dismiss) count as turned down; a deleted agent's close. */
function tidy(d: Deps) {
  const open = d.needs?.openNeedsOf ? new Set(d.needs.openNeedsOf("care").map(n => n.id)) : null
  const ids = d.agents?.allAgents ? new Set(d.agents.allAgents().map(a => a.id)) : null
  for (const s of S.openSuggestions()) {
    if (ids && !ids.has(s.agent)) { if (s.needId) d.needs?.closeNeed?.(s.needId, "Its agent was deleted"); S.setSuggestion(s.id, { state: "gone" }); continue }
    if (open && s.needId && !open.has(s.needId)) S.setSuggestion(s.id, { state: "dismissed" })
  }
}

const same = (x: string, y: string) => x.trim().toLowerCase().replace(/[^a-z0-9 ]/g, "") === y.trim().toLowerCase().replace(/[^a-z0-9 ]/g, "")

/** What the agent has done and how the person answered it, as plain lines (data, not instructions). */
async function factsOf(d: Deps, a: Agent, runs: { status: string; recap: string | null; startedAt: string }[]) {
  const since = new Date(Date.now() - 30 * DAY).toISOString()
  const sends = d.tasks?.tasksBy?.(a.id, since) ?? []
  const count = (re: RegExp) => sends.filter(t => re.test(t.status)).length
  const versions = d.agents?.versionsOfAgent?.(a.id).slice(0, 8) ?? []
  const instructions = await d.agents!.instructionsOf!(a.id).catch(() => "")
  return `Its job: ${a.job}. Its apps: ${a.apps.join(", ") || "none"}.
Its instructions:
"""
${instructions.slice(0, MAX_INSTRUCTIONS) || "(none)"}
"""
Its last runs, newest first:
${runs.map(r => `- ${r.startedAt.slice(0, 16)} ${r.status}: ${r.recap ?? ""}`).join("\n")}
Its sends in 30 days: ${sends.length} (approved or done ${count(/done|approved|ran|held/)}, declined ${count(/declined/)}, cancelled ${count(/cancel/)}, waiting ${count(/needs/)}).
${sends.slice(0, 10).map(t => `- ${t.status}: ${t.title}`).join("\n")}
Changes the person made to it, newest first:
${versions.map(v => `- by ${v.by}${v.undone ? " (undone)" : ""}: ${v.what}`).join("\n") || "- none"}`
}

const SCHEMA = {
  type: "object", additionalProperties: false, required: ["suggest", "title", "why", "what", "instructions"],
  properties: { suggest: { type: "boolean" }, title: { type: "string" }, why: { type: "string" }, what: { type: "string" }, instructions: { type: "string" } },
}
/** One AI call: one change that would make this agent more useful, from how it has been used, or none. */
export const propose: Think = async (a, facts, turnedDown) => {
  const prompt = `You are Grow, inside ${CARE}, which keeps a business's agents working. Look at how the person uses one agent and suggest at most one small change to how it works that they would clearly want, based only on the facts below: sends they decline or cancel, changes they keep making, runs that say the same thing every time, work it could skip or add. If nothing is clearly worth it, set suggest to false. Never suggest sending to new people, spending money, giving access, or a new app. Never suggest any of these, which the person turned down:
${turnedDown.map(t => `- ${t}`).join("\n") || "- none yet"}

The agent: ${a.name}.
${facts}

Answer in JSON. "title": the question to the person, one short sentence ending in a question mark, like "Leave newsletters out of Morning mail?". "why": one plain sentence with the evidence, like "You declined 4 of its last 5 sends that were newsletters." "what": what changes, under 10 words, no agent name, like "Leaves newsletters out of the summary". "instructions": its whole new instructions with the change, else "". Short plain words, no em dashes.`
  const text = await askAI({
    threadId: `care-grow-${a.id}-${Date.now()}`, message: `One change for ${a.name}?`, prompt, service: SERVICE, model: MODEL,
    responseType: "json_schema", jsonSchema: { name: "care_grow", schema: SCHEMA, strict: true },
  }, { by: BY, what: "Grow", limit: 3 * 60_000 })
  const o = JSON.parse(text) as Idea
  return { suggest: !!o.suggest, title: String(o.title || "").slice(0, 200), why: String(o.why || "").slice(0, 300), what: String(o.what || "").replace(/[.\s]+$/, "").slice(0, 100), instructions: String(o.instructions || "") }
}
