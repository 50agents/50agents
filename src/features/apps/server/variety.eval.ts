// The variety test (1 Dec: "are we creating useless apps or the same looking apps?"): plans 12 different asks through the real
// planner and prints, per app, its recipe, lists, screens with each block's type and look, record layouts and crew; then how many
// apps look alike (the same screens of the same block types) and which blocks the planner actually picks. It spends AI credits (about
// 11 a plan), so it is not part of `npm test`. Run: `npx tsx src/features/apps/server/variety.eval.ts` (the D323 breaker applies).
import { randomUUID } from "node:crypto"
import { planApp } from "./ai"
import { check, flatParts, normCrew, type Part } from "../spec"
import type { Tracer } from "./trace"

const { creditsForAi } = await import("@/features/settings/pricing") as { creditsForAi: (usd: number) => number }
const ASKS = [
  "I run a hair salon with 4 stylists and need to manage appointments",
  "Help me hire: track candidates through interviews",
  "Keep track of what is in stock in my shop and what to reorder",
  "I sell cakes: track customer orders from request to delivery",
  "I rent out cameras and equipment: who has what and when it is due back",
  "Chase my unpaid invoices",
  "Track my team's projects and who is doing what",
  "Plan my content calendar for social media",
  "Manage registrations for my workshops and events",
  "Track my business expenses and get them approved",
  "A support desk for customer requests",
  "Keep a directory of my volunteers and their availability",
]
const sig = (parts: Part[]) => flatParts(parts).map(p => `${p.type}${(p as { look?: string }).look ? `:${(p as { look?: string }).look}` : ""}`)
// P176 (2 Dec): the blocks each ask should get, counted on its screens and record pages (the Overview's numbers are counted apart, below)
const WANT: Record<string, string[]> = { "Chase my unpaid invoices": ["numbers", "chart"], "Track my business expenses and get them approved": ["numbers", "chart"], "Manage registrations for my workshops and events": ["form"], "A support desk for customer requests": ["form"], "Track my team's projects and who is doing what": ["progress"] }
const rows: { ask: string; overview: number; types: string[]; screens: string[][]; record: number; crew: number; lists: number; credits: number; problems: string[] }[] = []
for (const ask of ASKS) {
  let credits = 0
  const tr: Tracer = { turn: (_w, _s, o) => { if (typeof o?.usage?.cost === "number") credits += creditsForAi(o.usage.cost) }, read: () => {}, check: () => {}, step: () => {} }
  try {
    const p = await planApp(ask, undefined, undefined, [], [], { tr, seed: randomUUID() })
    const s = p.spec, screens = s.screens.map(sc => sig(sc.parts)), types = [...new Set([...screens.flat().map(x => x.split(":")[0]), ...s.lists.flatMap(l => flatParts(l.record ?? []).map(x => x.type))])]
    rows.push({ ask, overview: s.overview?.length ?? 0, types, screens, record: s.lists.filter(l => l.record?.length).length, crew: normCrew(s.crew).length, lists: s.lists.length, credits, problems: [...check(s), ...p.notes] })
    console.log(`\n${ask}\n  recipe ${s.recipe ?? "none"}; ${s.lists.length} lists (${s.lists.map(l => `${l.name} ${l.fields.length}f`).join(", ")}); crew ${normCrew(s.crew).length}; record layouts ${s.lists.filter(l => l.record?.length).length}; ${credits.toFixed(1)} credits`)
    for (const sc of s.screens) console.log(`  - ${sc.name}: ${sig(sc.parts).join(", ")}`)
    for (const l of s.lists) if (l.record?.length) console.log(`  - ${l.one} page: ${sig(l.record).join(", ")}`)
    if (rows[rows.length - 1].problems.length) console.log(`  PROBLEMS: ${rows[rows.length - 1].problems.join("; ")}`)
  } catch (err) { console.log(`\n${ask}\n  FAILED ${(err as Error).message}`) }
}
const shape = (r: (typeof rows)[number]) => r.screens.map(x => x.map(y => y.split(":")[0]).join("+")).join(" | ")
const distinct = new Set(rows.map(shape)), count: Record<string, number> = {}
for (const r of rows) for (const t of r.types) count[t] = (count[t] ?? 0) + 1
console.log(`\n=== ${rows.length} apps: ${distinct.size} different screen shapes; ${rows.filter(r => r.record).length} with a record page; ${rows.filter(r => r.crew).length} with a crew; ${rows.filter(r => r.problems.length).length} with problems`)
console.log("blocks used by how many apps:", Object.entries(count).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(", "))
console.log("never picked:", ["board", "table", "numbers", "cards", "calendar", "chart", "form", "filter", "needs", "crew", "activity", "text", "section", "columns", "tabs", "record_header", "file_list", "comments", "progress", "gallery", "buttons"].filter(t => !count[t]).join(", ") || "none")
const missed = rows.filter(r => WANT[r.ask] && !WANT[r.ask].some(t => r.types.includes(t)))
console.log(`wanted blocks: ${Object.keys(WANT).length - missed.length} of ${Object.keys(WANT).length} asks got theirs${missed.length ? `; missed: ${missed.map(r => `${r.ask} (wanted ${WANT[r.ask].join(" or ")})`).join("; ")}` : ""}`)
console.log(`apps with numbers on the Overview: ${rows.filter(r => r.overview).length} of ${rows.length}`)
console.log(`credits used: ${rows.reduce((n, r) => n + r.credits, 0).toFixed(1)}`)
process.exit(0)
