// P34 check: the automation planner, for real (catalog, settings fill, the plan through Captain's model), on the team's run
// with an EMPTY sheet: viaSocket's sample read answers nothing, so it must plan from the sheet's columns.
// `npx tsx evals/captain/planner-check.ts`. Connections are faked (none is real here); nothing is built, run or sent.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "planner-check-"))
process.env.WORKSPACE_ID = "ws-eval-captain-planner"
process.env.CREDITS_OFF = "1"
const vs = await import("viasocket-apps")
const { viasocket } = await import("@/server/viasocket")
const U = vs.UserScope.prototype as unknown as Record<string, unknown>, V = vs.ViaSocket.prototype as unknown as Record<string, unknown>
const sid = { gmail: await viasocket().catalog.serviceIdFor("gmail"), "google-sheets": await viasocket().catalog.serviceIdFor("google-sheets") }
U.listConnections = async () => Object.entries(sid).map(([slug, s]) => ({ id: `eval-auth-${slug}`, service_id: s, type: "Auth2.0", isExpired: false, connection_label: JSON.stringify({ Email: "owner@example.com" }) }))
let sampled: unknown = null
// like viaSocket: no spreadsheet, no read (the live failure, P34); with one, an empty sheet answers no row
V.sampleEvent = async (_t: string, _a: string, _ty: string, input: unknown) => { sampled = input; if (!(input as Record<string, unknown> | null)?.spreadSheet_id) throw new Error("spreadSheet_id is required"); return {} }
const { migrate } = await import("@/server/db")
for (const f of ["connections", "automations"]) { const m = (await import(`@/features/${f}/server`)).default; if (m.migrations) migrate(f, m.migrations) }
const { design } = await import("@/features/automations/server/design")

const sheetId = process.env.TEST_SHEET_ID ?? "YOUR_TEST_SHEET_ID" // a Google Sheet of your own with the columns below
const sheet = `https://docs.google.com/spreadsheets/d/${sheetId}/edit`
const t0 = Date.now()
const d = await design({
  name: "Personalized lead outreach", job: "Emails each new lead a personalised note and tracks it in the sheet",
  steps: ["When a new row is added to Lead Outreach", "Write a personalised email offering our AI and automation services (AI)", "Email the lead"],
  instructions: `Use the Google Sheets spreadsheet ${sheet}, tab Sheet1, columns Name, Email, Company, Personalization notes, Status, Sent at, Thread ID, Last reply, Replied at. When a new row is added, write a short personalised email from the row's Name, Company and Personalization notes offering our AI and automation services, and send it to the row's Email with Gmail.`,
  apps: ["google-sheets", "gmail"], schedule: null, starts: "a new row in the Lead Outreach sheet",
}, { name: "Personalized lead outreach", kind: "automation" })
const secs = ((Date.now() - t0) / 1000).toFixed(0)
if (typeof d === "string") { console.log(`FAIL in ${secs}s: ${d}`); process.exit(1) }
const start = d.plan.starts[0] as { type: string; app?: string; event?: string; inputs?: Record<string, unknown> }
const reads = JSON.stringify(d.plan.steps).match(/event\.values\.[A-Za-z ]+/g) ?? []
const ok = [
  ["starts on a new or changed row", start.type === "event" && start.app === "google-sheets" && start.event === "Row_Added_Or_Updated"],
  ["watches the team's sheet", start.inputs?.spreadSheet_id === sheetId],
  ["the sample read got the sheet", (sampled as Record<string, unknown> | null)?.spreadSheet_id === sheetId],
  ["reads the row by its columns", reads.some(r => /Email/.test(r))],
  ["an AI step and a send", d.plan.steps.some(s => s.type === "ai") && d.plan.steps.some(s => s.type === "action")],
  ["no made-up event kept for Run now", !Object.keys(d.samples).length],
] as const
for (const [name, pass] of ok) console.log(`${pass ? "ok" : "XX"} ${name}`)
console.log(`planned in ${secs}s; when: ${d.when}; steps: ${d.steps.join(" / ")}; reads ${[...new Set(reads)].join(", ")}`)
process.exit(ok.every(([, p]) => p) ? 0 : 1)
