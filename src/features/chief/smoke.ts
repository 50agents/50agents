// Chief's end-to-end journeys: it answers, and it puts a widget in an answer that the screen can draw.
import { mdTable, parse } from "@/widgets/parse"
import type { SmokeJourney } from "@/features/types"

/** What the person sees (ticket b, 27 Nov): the table widget, or a markdown table, which Rich.tsx draws as that same widget.
 *  Scoring only the widget failed about 1 run in 10 on a table the person saw all the same (captain-plan.md, 21 Nov). */
export const drawsTable = (answer: string) => parse(answer).some(p => ("widget" in p && p.widget.type === "table")
  || ("text" in p && p.text.split(/\n{2,}/).some(b => { const ls = b.split("\n"), at = ls.findIndex(l => l.trim().startsWith("|")); return at >= 0 && !!mdTable(ls.slice(at).join("\n")) })))

export default [
  { name: "answers a plain question", run: async t => {
    const a = await t.ask("Reply with just the word ready, nothing else.")
    t.ok(/ready/i.test(a), `answer was: ${a.slice(0, 80)}`)
  } },
  { name: "answers with a table the screen can draw", run: async t => {
    const a = await t.ask("Show a table of three primary colours with one column, name. From what you know, no browsing.")
    t.ok(drawsTable(a), `no table the screen draws in: ${a.slice(0, 120)}`)
  } },
] satisfies SmokeJourney[]
