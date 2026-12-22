// The recipe test (plan round 2: "tested every night"): every recipe's sample asks are planned by the small model, and each
// plan must pass check() with the expected recipe, a stage board and a crew. Costs a few AI calls, so it is not part of
// `npm test`. Run: `npx tsx src/features/apps/server/recipes.eval.ts` (it prints a line per ask and the pass rate).
import { planApp } from "./ai"
import { RECIPES } from "../recipes"
import { check } from "../spec"

const rows: string[] = []
let pass = 0, total = 0
for (const r of RECIPES) for (const ask of r.asks) {
  total++
  const t = Date.now()
  try {
    const p = await planApp(ask)
    const wrong = [...check(p.spec), ...(p.spec.recipe === r.key ? [] : [`recipe ${p.spec.recipe ?? "none"}, wanted ${r.key}`]),
      ...(p.spec.screens.some(s => s.parts.some(x => x.type === "board")) ? [] : ["no board"]), ...p.notes]
    if (!wrong.length) pass++
    rows.push(`${wrong.length ? "FAIL" : "PASS"} ${r.key} "${ask}" ${((Date.now() - t) / 1000).toFixed(0)}s ${wrong.join("; ")}`)
  } catch (err) { rows.push(`FAIL ${r.key} "${ask}" ${(err as Error).message}`) }
}
console.log(rows.join("\n"))
console.log(`${pass} of ${total} passed`)
