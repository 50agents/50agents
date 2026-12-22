// Prints a saved run's transcripts: npx tsx evals/captain/show.ts <results file> [scenario] [model]
import fs from "node:fs"
const [file, sc, model] = process.argv.slice(2)
for (const r of JSON.parse(fs.readFileSync(file, "utf8"))) {
  if ((sc && r.scenario !== sc) || (model && r.model !== model)) continue
  console.log(`\n===== ${r.model} ${r.scenario} ${Math.round(r.score * 100)}%`)
  for (const c of r.checks) console.log(`${c.pass ? "ok" : "XX"} ${c.name}${c.note ? ` (${c.note})` : ""}`)
  for (const t of r.turns) {
    console.log(`\n> ${t.user}`)
    for (const c of t.calls) console.log(`  [${c.tool}] ${JSON.stringify(c.args).slice(0, 260)}\n     -> ${JSON.stringify(c.answer).slice(0, 200)}`)
    console.log(`< ${t.reply.slice(0, 1500)}${t.error ? `\n  ERROR ${t.error}` : ""}`)
  }
}
