// P101's check on the real model: where items come from, never the app's own name or where results go out. Costs a few
// small AI calls, so it is not part of `npm test`. Run: `npx tsx src/features/apps/server/sources.eval.ts`.
import { sourcesIn } from "./ai"

const CASES: { said: string; name: string; want: RegExp[]; never: RegExp[] }[] = [
  { said: "Test captain solution: track my enquiries in an app called Test captain enquiries, and every Friday at 5pm send me a Slack DM with a summary of that week's enquiries.\nNone yet\nI add them by hand\nNo, I'll reply myself", name: "Test captain enquiries", want: [], never: [/test captain/i, /slack/i] },
  { said: "Track leads that come in from Instagram DMs and my website form, and post a weekly report to Slack.", name: "Leads", want: [/instagram/i, /form/i], never: [/slack/i] },
  { said: "Orders come in by email to Gmail; keep them in an app called Cake orders.", name: "Cake orders", want: [/gmail|email/i], never: [/cake orders/i] },
]
let pass = 0
for (const c of CASES) {
  const got = await sourcesIn(c.said, c.name).catch(err => { console.log("ERROR", (err as Error).message); return [] })
  const names = got.map(x => x.name).join(", ")
  const ok = c.want.every(w => got.some(x => w.test(x.name))) && !got.some(x => c.never.some(n => n.test(x.name)))
  if (ok) pass++
  console.log(`${ok ? "PASS" : "FAIL"} ${c.name}: ${names || "none"}`)
}
console.log(`${pass} of ${CASES.length} passed`)
process.exit(0)
