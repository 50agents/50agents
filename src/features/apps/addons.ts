// Add-ons (plan round 2: "elements you add on top of an app"): ready pieces from the library, each a few checked ops, so
// adding one can't break the app and comes with Undo. One fits an app when its ops apply cleanly (tested in review.test.ts).
// The library grows here, and from apps that work well (harvesting, later).
import type { Op } from "./ops"
import { apply } from "./ops"
import { normCrew, stagesOf, type AppSpec, type List } from "./spec"

export type Addon = { key: string; name: string; why: string; kind: "field" | "screen" | "crew"; ops: (s: AppSpec) => Op[] | null }

const main = (s: AppSpec): List => s.lists[0]
const stageOf = (s: AppSpec) => { const l = main(s), st = stagesOf(s, l); return st ? { l, st } : null }
const dateFor = (s: AppSpec, re: RegExp) => main(s).fields.find(f => f.type === "date" && re.test(`${f.key} ${f.label}`))
const duties = (s: AppSpec) => normCrew(s.crew).flatMap(m => m.duties)
const has = (l: List, re: RegExp) => l.fields.some(f => re.test(`${f.key} ${f.label}`.toLowerCase()))

export const ADDONS: Addon[] = [
  {
    key: "lost_reasons", name: "Why we lose them", kind: "field",
    why: "A reason on each lost one, and a list of them, so you see what to fix.",
    ops: s => {
      const x = stageOf(s)
      const lost = x?.st.options?.find(o => /lost|cancel|rejected|written off/i.test(o))
      if (!x || !lost || has(x.l, /reason/)) return null
      return [
        { op: "add_field", list: x.l.key, label: "Lost reason", type: "choice", options: ["Price", "Timing", "Went elsewhere", "No reply", "Other"] },
        { op: "add_screen", name: lost, parts: JSON.stringify([{ type: "table", list: x.l.key, columns: [x.l.title, "lost_reason", "notes"].filter(k => k === "lost_reason" || x.l.fields.some(f => f.key === k)), where: [{ field: x.st.key, op: "is", value: lost }], sort: { field: "_updated", desc: true } }]) },
      ]
    },
  },
  {
    key: "due_today", name: "Due today", kind: "screen",
    why: "One list of what needs you today, soonest first.",
    ops: s => {
      const d = dateFor(s, /follow|due|pickup|deadline|answer|next/i), l = main(s)
      if (!d || s.screens.some(sc => /today/i.test(sc.name))) return null
      return [{ op: "add_screen", name: "Due today", parts: JSON.stringify([{ type: "table", list: l.key, columns: [l.title, d.key, ...l.fields.filter(f => f.type === "choice").slice(0, 1).map(f => f.key)], where: [{ field: d.key, op: "by_today" }], sort: { field: d.key } }]) }]
    },
  },
  {
    key: "weekly_summary", name: "Weekly numbers in Slack", kind: "crew",
    why: "Every Monday at 9, a short summary of the week in Slack: what came in, what moved, what's stuck.",
    ops: s => duties(s).some(d => /week/i.test(d.title)) ? null : [{ op: "add_duty", member: JSON.stringify({
      kind: "agent", title: "Posts the week's numbers in Slack", apps: ["slack"], asks: ["Posting in Slack"],
      starts: { on: "schedule", days: ["mon"], time: "09:00" },
      does: `Every Monday, call records_find on ${main(s).name} with since set to the date a week back (YYYY-MM-DD): shown says how many were added or changed this week and counts says how many sit at each stage, both over all of them, so use those numbers and do not page to count. Page only to name a few records that are stuck. Post a short summary in Slack (at most 6 lines), in the channel the person named in memory, else ask in your work item which channel.` }) }],
  },
  {
    key: "score", name: "Score each new one", kind: "crew",
    why: "A score from 1 to 10 on each new one, so you start with the best.",
    ops: s => {
      const l = main(s)
      if (has(l, /score/)) return null
      return [
        { op: "add_field", list: l.key, label: "Score", type: "number" },
        { op: "add_duty", member: JSON.stringify({ kind: "agent", title: `Scores each new ${l.one.toLowerCase()}`, apps: [], asks: [],
          starts: { on: "added", list: l.key },
          does: `For each ${l.one.toLowerCase()} you are given, score it from 1 (unlikely to matter) to 10 (worth your time first) from what it says and what the business told you it wants. Set Score, and note one line on why.` }) },
      ]
    },
  },
  {
    key: "reply_reader", name: "Notice replies", kind: "crew",
    why: "Every weekday at 10, finds replies in your email and moves them on, so nothing waits on you to notice.",
    ops: s => {
      const x = stageOf(s), l = main(s)
      const replied = x?.st.options?.find(o => /repl/i.test(o))
      if (!x || !replied || !l.fields.some(f => f.type === "email") || duties(s).some(d => /repl/i.test(d.title))) return null
      return [{ op: "add_duty", member: JSON.stringify({ kind: "agent", title: "Notices replies", apps: ["gmail"], asks: [],
        starts: { on: "schedule", days: ["mon", "tue", "wed", "thu", "fri"], time: "10:00" },
        does: `Look in Gmail for replies from the last day. For each one from someone in ${l.name} (look them up by email), set ${x.st.label} to ${replied} and note one line on what they said. Never reply.` }) }]
    },
  },
]

/** The add-ons that fit this app: their ops apply cleanly. */
export function addonsFor(s: AppSpec): Addon[] {
  return ADDONS.filter(a => { const ops = a.ops(s); if (!ops) return false; try { apply(s, ops); return true } catch { return false } })
}
export const addonOf = (key: string) => ADDONS.find(a => a.key === key)

/** What adding it changes, in the person's words, before they add it ("handle the whole adding to app ...
 *  properly"): the checked ops' own account, who on the crew takes a job, and what it asks first. Null when it doesn't fit. */
export function addonChanges(s: AppSpec, a: Addon): string[] | null {
  const ops = a.ops(s)
  if (!ops) return null
  try {
    const { did } = apply(s, ops)
    const asks = ops.flatMap(o => { try { return (JSON.parse(String(o.member ?? "{}")).asks ?? []) as string[] } catch { return [] } })
    return [...did.map(d => d.replace(/\bscreen\b/g, "view").replace(/^(Add|Chang|Remov)ed\b/, (_, v: string) => `${v}${v === "Add" ? "" : "e"}s`).replace(" joined the crew", " joins the crew")), ...asks.map(x => `Asks you first: ${x.charAt(0).toLowerCase() + x.slice(1)}`)]
  } catch { return null }
}
