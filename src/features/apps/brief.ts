// The app brief (D338, slice 1b): what an app is for, written by code (no AI) from the build session at Build it, or from the
// spec and job line for an app built before this. Kept in the app's Memory space as one doc note; every crew run, the app's chat,
// Captain and Care read it first. Pure. The slots stages 2 and 3 fill (people, theme) are read when there; nothing here needs them.
import { flatParts, listOf, sendsOut, normCrew, type AppSpec } from "./spec"
import type { Fact, Need } from "./build"

/** The most a brief holds (Memory keeps the same cap). */
export const BRIEF_MAX = 3000

/** What goes in: the person's words, what was settled, where items come from. A session gives all of them; an older app only its job line. */
export type BriefInput = { name: string; spec: AppSpec; /** the person's own words (their ask), or the app's job line */ forWhat: string; facts?: Fact[]; sources?: Need[] }

/** One line: no new lines, no heading marks, so what a person typed never makes a section of its own. */
const line = (t: string, n = 300) => t.replace(/\s+/g, " ").replace(/^#+\s*/, "").trim().slice(0, n)
export const HEADINGS = { for: "What it is for", who: "Who uses it", record: "What a record is", stages: "Stages", from: "Where items come from", out: "What goes out", asked: "What was asked and answered", works: "What works", avoid: "What to avoid" } as const

export function briefText(i: BriefInput): string {
  const { spec } = i
  const record = spec.lists.map(l => `- A ${line(l.one, 40).toLowerCase()} (in ${line(l.name, 40)}) has: ${l.fields.map(f => line(f.label, 40)).join(", ")}.`)
  const stages: string[] = []
  for (const sc of spec.screens) for (const p of flatParts(sc.parts)) if (p.type === "board") {
    const f = listOf(spec, p.list)?.fields.find(x => x.key === p.group)
    if (f?.options?.length) stages.push(`- ${line(listOf(spec, p.list)!.one, 40)}: ${f.options.map(o => line(o, 40)).join(", ")}.`)
  }
  const duties = normCrew(spec.crew).flatMap(m => m.duties.map(d => ({ m, d })))
  const out = duties.filter(x => sendsOut(x.d) || x.d.asks.length).map(x => `- ${line(x.m.name, 40)}: ${line(x.d.title, 80)}, ${x.d.asks.length ? "asks you first" : "on its own"}.`)
  const from = (i.sources ?? []).map(n => `- ${line(n.name, 60)}: ${line(n.how, 200)}`)
  // an answer taken from "the usual" says so: it is Assumed, not something the person said (1c)
  const asked = (i.facts ?? []).map(f => `- ${f.from === "usual" ? "Assumed: " : ""}${line(f.text)} (${f.from === "you" ? "you said" : f.from === "evidence" ? `seen in ${line(f.source ?? "your apps", 60)}` : "the usual"})`)
  const assumedWho = (i.facts ?? []).some(f => f.slot === "people" && f.from === "usual")
  const who = spec.people?.map(p => `- ${assumedWho ? "Assumed: " : ""}${line(p.name, 40)}${p.sees ? `: sees ${line(p.sees, 120)}` : ""}`)
  const sections = (asks: string[]) => [
    `# ${line(i.name, 60)}`,
    `## ${HEADINGS.for}\n${line(i.forWhat, 500) || "Not said."}`,
    `## ${HEADINGS.who}\n${who?.length ? who.join("\n") : "Not said yet."}`,
    `## ${HEADINGS.record}\n${record.join("\n")}`,
    `## ${HEADINGS.stages}\n${stages.join("\n") || "None."}`,
    `## ${HEADINGS.from}\n${from.join("\n") || "Not recorded."}`,
    `## ${HEADINGS.out}\n${out.join("\n") || "Nothing is sent to people outside."}`,
    `## ${HEADINGS.asked}\n${asks.join("\n") || "Not recorded (built before this was kept)."}`,
    `## ${HEADINGS.works}`,
    `## ${HEADINGS.avoid}`,
  ].join("\n\n") + "\n"
  // over the cap: the least needed goes first (the oldest answers), never the headings the crew fills later
  let keep = asked.slice(), text = sections(keep)
  while (text.length > BRIEF_MAX && keep.length) { keep = keep.slice(0, -1); text = sections(keep) }
  return text.length > BRIEF_MAX ? sections([]).replace(/\n\n## What works[\s\S]*$/, "").slice(0, BRIEF_MAX - 40) + `\n\n## ${HEADINGS.works}\n\n## ${HEADINGS.avoid}\n` : text
}
