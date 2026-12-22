// The crew test (D386, P161): does the planner give an app a crew only when the ask has work for it? Plans a few plain asks (a
// tracker, a list: no crew expected) and a few crew asks (a follow-up by email each morning: a crew expected) through the real
// planner and prints each one's recipe, crew, credits and seconds. It spends AI credits (about 14 a plan), so it is not part of
// `npm test`. Run: `npx tsx src/features/apps/server/crew-gate.eval.ts [plain|crew|all]` (default all). The D323 breaker applies.
import { planApp } from "./ai"
import { check, normCrew } from "../spec"
import type { Tracer } from "./trace"

const { creditsForAi } = await import("@/features/settings/pricing") as { creditsForAi: (usd: number) => number }
const ASKS = {
  plain: ["Make me an app to track my leads", "I want a simple list of what is in stock in my shop"],
  crew: ["Follow up with my leads by email every morning", "Remind my clients about unpaid invoices by email every Monday"],
}
const which = (process.argv[2] ?? "all") as "plain" | "crew" | "all"
const todo = [...(which !== "crew" ? ASKS.plain.map(a => ["plain", a]) : []), ...(which !== "plain" ? ASKS.crew.map(a => ["crew", a]) : [])]
let total = 0
for (const [kind, ask] of todo) {
  let credits = 0
  const tr: Tracer = { turn: (_w, _s, o) => { if (typeof o?.usage?.cost === "number") credits += creditsForAi(o.usage.cost) }, read: () => {}, check: () => {}, step: () => {} }
  const t = Date.now()
  try {
    const p = await planApp(ask, undefined, undefined, [], [], { tr })
    const crew = normCrew(p.spec.crew)
    const wrong = check(p.spec)
    console.log(`${kind.toUpperCase()} "${ask}" -> recipe ${p.spec.recipe ?? "none"}, crew ${crew.length} [${crew.map(m => `${m.name}: ${m.duties.map(d => d.title).join(" / ")}`).join("; ")}], ${credits.toFixed(1)} credits, ${((Date.now() - t) / 1000).toFixed(0)}s${wrong.length ? `, check: ${wrong.join("; ")}` : ""}`)
  } catch (err) { console.log(`${kind.toUpperCase()} "${ask}" FAILED ${(err as Error).message}`) }
  total += credits
}
console.log(`credits used: ${total.toFixed(1)}`)
process.exit(0)
