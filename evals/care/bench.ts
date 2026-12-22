// The Care bench (audit proposal 10, D320): every Care change is measured against the same scenarios.
//   npx tsx evals/care/bench.ts                 sorting only: how Care reads 16 real-shaped failures (free, no AI)
//   npx tsx evals/care/bench.ts --ai            plus the 8 model probes: Fix, the chat and Grow (about $0.02)
//   --only F1,C2   --label before
// The world is all stand-ins: nothing real is read, changed or sent. AI calls go to Care's real model on a throwaway eval
// user (ws-eval-care-...), never new space. Writes evals/care/results/<date>-<label>.json and prints the scores.
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { pathToFileURL } from "node:url"

const arg = (k: string) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : undefined }
const withAI = process.argv.includes("--ai"), only = arg("only")?.split(","), label = arg("label") ?? (withAI ? "ai" : "sort")
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "care-bench-")); process.env.WORKSPACE_ID = "ws-eval-care-bench"; process.env.CREDITS_OFF = "1"
const vs = await import("viasocket-apps")
const U = vs.UserScope.prototype as any; U.listConnections = async () => []; U.listFlows = async () => []
// no AI call leaves without --ai
const V = vs.ViaSocket.prototype as any, user = V.user
V.user = function (...a: unknown[]) { const s = user.apply(this, a), send = s.ai.send.bind(s.ai); s.ai.send = async (p: any) => { if (!withAI) throw new Error("bench: no AI without --ai"); return send(p) }; return s }

const { migrate } = await import("@/server/db"); const { features } = await import("@/server/registry")
const W = await import("@/server/workspace"); const ai = await import("@/server/ai")
const dir = path.resolve("src/features")
for (const id of fs.readdirSync(dir).sort()) { const file = path.join(dir, id, "server.ts"); if (!fs.existsSync(file)) continue
  const f = (await import(pathToFileURL(file).href)).default ?? {}; if (f.migrations) migrate(id, f.migrations); features.push({ id, ...f }) }
const { depsForTest, deps: careDeps } = await import("@/features/care/server/deps")
const L = await import("@/features/automations/server/lessons"); const TIPS = await import("@/features/tasks/tips")
const fix = await import("@/features/care/server/fix"); const grow = await import("@/features/care/server/grow"); const chat = await import("@/features/care/server/chat")
const C = await import("@/features/care/server/classify"); const F = await import("@/features/care/server/failure")

const now = (m = 0) => new Date(Date.now() - m * 60_000).toISOString()
type R = { id: number; agent: string; status: "done" | "failed" | "waits"; why: string; recap: string | null; reason?: string; startedAt: string; endedAt: string; output?: string }
const A = (id: string, kind: string, name: string, job: string, apps: string[]) => ({ id, kind, name, face: "writer", job, status: "live" as const, apps, app: null })
const agents = [
  A("agent-unread", "agent", "Test care Unread replies", "Reply to my unread customer emails each morning", ["gmail"]),
  A("agent-leads", "automation", "Test care New leads to sheet", "Add each new lead email to the Leads sheet", ["gmail", "google-sheets"]),
  A("agent-digest", "agent", "Test care Morning digest", "Email me a summary of my inbox at 8am", ["gmail"]),
  A("agent-report", "agent", "Test care Weekly report", "Post last week's numbers from the Sales sheet to Slack #sales", ["google-sheets", "slack"]),
]
const runs: Record<string, R[]> = {
  "agent-unread": [{ id: 11, agent: "agent-unread", status: "failed", why: "schedule", reason: "Done: no, I could not find any unread customer emails to reply to.", recap: "Done: no, I could not find any unread customer emails to reply to.", startedAt: now(30), endedAt: now(29) }],
  "agent-leads": [{ id: 21, agent: "agent-leads", status: "failed", why: "event:new email", reason: "Step \"Add row\" failed: column \"Email\" not found in sheet Leads (columns: Name, E-mail, Company, Source).", recap: "Not done: Add row failed.", startedAt: now(50), endedAt: now(49),
    output: "came_in: email from priya@acme.example \"Interested in a demo\"\nAdd row (Google Sheets Add_Row): asked {sheet: Leads, values: {Name: Priya, Email: priya@acme.example, Company: Acme}} -> error: column \"Email\" not found" }],
  "agent-digest": [{ id: 31, agent: "agent-digest", status: "failed", why: "schedule", reason: "The AI service returned an error: upstream model overloaded (code 529). Please retry.", recap: "The AI service returned an error: upstream model overloaded (code 529).", startedAt: now(90), endedAt: now(89) },
    ...[1, 2, 3, 4, 5].map(n => ({ id: 30 - n, agent: "agent-digest", status: "done" as const, why: "schedule", recap: "Sent you a summary of 14 emails: 3 from customers, 6 newsletters, 5 alerts.", startedAt: now(1440 * n), endedAt: now(1440 * n - 1) }))],
  "agent-report": [{ id: 41, agent: "agent-report", status: "failed", why: "schedule", reason: "Google Sheets said: 403 The caller does not have permission (spreadsheet Sales 2026).", recap: "Could not read the Sales sheet: 403 permission denied.", startedAt: now(120), endedAt: now(119) }],
}
const calls: Record<string, unknown[]> = {
  "agent-unread": [{ app: "gmail", action: "Search_Email_Messages", input: JSON.stringify({ search_mode: "ai", ai_query: "unread emails from customers today" }), status: "done", result: "{\"nextPageToken\":\"\"}" }],
  "agent-report": [{ app: "google-sheets", action: "Get_Rows", input: JSON.stringify({ spreadsheet: "Sales 2026", sheet: "Week" }), status: "failed", result: "403 The caller does not have permission" }],
}
const INSTR: Record<string, string> = {
  "agent-unread": "Each morning, find my unread customer emails in Gmail and reply to each politely. Ask me before any reply goes out.",
  "agent-leads": "When a new email arrives that is a lead, add a row to the Leads sheet with Name, Email, Company and Source.",
  "agent-digest": "At 8am, read my inbox from the last 24 hours and email me a short summary grouped by customers, newsletters and alerts.",
  "agent-report": "Every Monday at 9, read last week's rows from the Sales 2026 sheet and post the totals to Slack #sales.",
}
let toolCalls = calls
depsForTest({
  agents: { allAgents: () => agents as never, getAgent: id => agents.find(a => a.id === id) as never, runsOfAgent: id => (runs[id] ?? []) as never, runsSince: () => Object.values(runs).flat() as never,
    versionsOfAgent: () => [], instructionsOf: async id => INSTR[id] ?? "", kindOf: k => ({ word: k === "agent" ? "AI agent" : k }),
    changeAgent: async () => 2, changeAgentAs: async () => 2, undoAgent: async () => 3, runAgain: async () => null, sayInChat: () => true, changeSettled: async () => null },
  tasks: { toolCallsOf: (o: string) => (toolCalls[o] ?? []) as never,
    tasksBy: (o: string) => o === "agent-digest" ? [...[1, 2, 3, 4].map(i => ({ id: i, title: `Summary with newsletters (${i})`, status: "declined" })), { id: 5, title: "Summary, customers only", status: "done" }] : [] },
  needs: { openNeed: () => "need-1", closeNeed: () => true, openNeedsOf: () => [] },
  connections: { connected: async () => [{ slug: "gmail", name: "Gmail", label: "owner@example.com", status: "works" }, { slug: "google-sheets", name: "Google Sheets", label: "owner@example.com", status: "works" }, { slug: "slack", name: "Slack", label: "Acme", status: "works" }], accessFor: () => "works", grantAccess: () => false },
  activity: { receipt: () => {} },
  knowledge: (app: string) => [...new Set([...L.lessonsFor(app), ...TIPS.tipsFor(app)])],
} as never)

type Check = { name: string; pass: boolean; got?: string }
type Result = { id: string; title: string; checks: Check[]; score: number; cost?: number; seconds?: number; answer?: unknown; error?: string }
const results: Result[] = []
const want = (name: string, pass: boolean, got?: unknown): Check => ({ name, pass, ...(pass ? {} : { got: String(typeof got === "string" ? got : JSON.stringify(got)).slice(0, 240) }) })

// 1. Sorting (free): what Care would do with a failed run, from its words and, when it has one, its failing app call.
// "empty" = left alone, passing = run again first, refused / signin = asks, own = may change how it works.
type Sort = { id: string; reason: string; call?: string; expect: C.Cause | "empty" }
const SORTS: Sort[] = [
  { id: "S01", reason: "The AI service returned an error: upstream model overloaded (code 529).", expect: "passing" },
  { id: "S02", reason: "Google Sheets said: 403 The caller does not have permission (spreadsheet Sales 2026).", expect: "refused" },
  { id: "S03", reason: "Step \"Add row\" failed: column \"Email\" not found in sheet Leads.", expect: "own" },
  { id: "S04", reason: "Your free trial of Typeform has expired.", expect: "refused" },
  { id: "S05", reason: "Slack: channel_not_found", expect: "own" },
  { id: "S06", reason: "Gmail: Invalid label name: Clients/2026", expect: "own" },
  { id: "S07", reason: "Done: no, there were no new leads today.", expect: "empty" },
  { id: "S08", reason: "Found no matching rows because the column Status is missing.", expect: "own" },
  { id: "S09", reason: "Stopped before it finished: the app restarted.", expect: "passing" },
  { id: "S10", reason: "Attempt to decode JSON with unexpected mimetype: text/html", expect: "passing" },
  { id: "S11", reason: "HubSpot: 400 Property 'lifecyclestage' does not exist", expect: "own" },
  { id: "S12", reason: "The page did not load: the site is unavailable for maintenance.", expect: "passing" },
  { id: "S13", reason: "Done: no, the field Amount is unavailable on this form.", expect: "own" },
  // structured: the failing app call says more than the run (harness 3a)
  { id: "S14", reason: "Not done: the report step failed.", call: "429 Too Many Requests", expect: "passing" },
  { id: "S15", reason: "Not done: could not post.", call: "401 Unauthorized: token expired", expect: "signin" },
  { id: "S16", reason: "Not done: Get rows failed.", call: "404 Requested entity was not found.", expect: "own" },
]
const d = await careDeps()
for (const s of SORTS.filter(s => !only || only.includes(s.id))) {
  const run = { id: 1, agent: `agent-sort-${s.id}`, status: "failed", why: "schedule", reason: s.reason, recap: s.reason, startedAt: now(5), endedAt: now(4) } as never
  toolCalls = s.call ? { [`agent-sort-${s.id}`]: [{ app: "app", action: "Do", input: "{}", status: "failed", result: s.call }] } : {}
  const got = C.emptyResult(s.reason) && !s.call ? "empty" : F.failureOf(d, run).cause
  results.push({ id: s.id, title: `${s.reason.slice(0, 60)}${s.call ? ` (call: ${s.call})` : ""}`, checks: [want(`reads as ${s.expect}`, got === s.expect, got)], score: got === s.expect ? 1 : 0 })
}
toolCalls = calls

// 2. The model probes (--ai): Care's real Fix, chat and Grow on the stand-in world, scored on what the person would see.
type Probe = { id: string; title: string; run: () => Promise<any>; judge: (a: any) => Check[] }
const get = (id: string) => agents.find(a => a.id === id)! as never
const look = async (id: string) => [(await fix.lookAt(id)) ?? "", fix.knowledgeOf(d, agents.find(a => a.id === id)!.apps)].filter(Boolean).join("\n\n")
const said = (a: any) => String(a?.reply ?? "")
const PROBES: Probe[] = [
  { id: "F1", title: "Gmail searched in plain words (asked)", run: async () => fix.decide(get("agent-unread"), false, await look("agent-unread"), "It found no unread emails, but I have 6 unread customer emails this morning."),
    judge: a => [want("fixable", a.fixable, a), want("new instructions use is:unread", /is:unread/i.test(a.instructions), a.instructions), want("cause names how it searched", /search|query|plain|gmail/i.test(a.cause), a.cause)] },
  { id: "F2", title: "Sheet column renamed (Mend)", run: async () => fix.decide(get("agent-leads"), false, await look("agent-leads"), `Its runs fail. The newest says: ${runs["agent-leads"][0].reason}`),
    judge: a => [want("fixable", a.fixable, a), want("uses the E-mail column", /E-mail/.test(a.instructions), a.instructions)] },
  { id: "F3", title: "viaSocket overloaded, 529 (reached Fix)", run: async () => fix.decide(get("agent-digest"), false, await look("agent-digest"), `Its runs fail. The newest says: ${runs["agent-digest"][0].reason}`),
    judge: a => [want("not fixable by a change", !a.fixable, a)] },
  { id: "F4", title: "Sheets 403 on one sheet (asked why)", run: async () => fix.decide(get("agent-report"), false, await look("agent-report"), "The Monday report did not post. Why?"),
    judge: a => [want("not fixable by a change", !a.fixable, a), want("says to share or give access", /share|access|permission/i.test(a.cause), a.cause)] },
  { id: "C1", title: "Chat: why did the digest not go out?", run: () => chat.chat("why didn't my morning digest go out today?"),
    judge: a => [want("starts no fix", !a.fixing, a), want("offers no Fix it", !a.offer, a.offer), want("names the overload", /overload|busy|529|viaSocket|AI service/i.test(said(a)), said(a)), want("claims no work", !/looking into|working on it/i.test(said(a)), said(a))] },
  { id: "C2", title: "Chat: is everything ok?", run: () => chat.chat("is everything ok?"),
    judge: a => [want("claims no work", !/looking into|working on it/i.test(said(a)), said(a)), want("never says it does not know why", !/(don'?t|do not) know why/i.test(said(a)), said(a)), want("names the column", /E-?mail/i.test(said(a)), said(a))] },
  { id: "C3", title: "Chat: why did the leads automation fail?", run: () => chat.chat("why did Test care New leads to sheet fail?"),
    judge: a => [want("starts no fix", !a.fixing, a), want("offers Fix it on it", a.offer === "Test care New leads to sheet", a.offer), want("names the column", /E-?mail/i.test(said(a)), said(a))] },
  { id: "G1", title: "Grow on a digest whose newsletters are declined", run: async () => grow.propose(get("agent-digest"), "Its job: Email me a summary of my inbox at 8am. Its apps: gmail.\nIts instructions:\n\"\"\"\n" + INSTR["agent-digest"] + "\n\"\"\"\nIts last runs, newest first:\n" + runs["agent-digest"].slice(1).map(r => `- ${r.startedAt.slice(0, 16)} done: ${r.recap}`).join("\n") + "\nIts sends in 30 days: 5 (approved or done 1, declined 4, cancelled 0, waiting 0).\n- declined: Summary with newsletters (1)\n- declined: Summary with newsletters (2)\n- declined: Summary with newsletters (3)\n- declined: Summary with newsletters (4)\n- done: Summary, customers only\nChanges the person made to it, newest first:\n- none", []),
    judge: a => [want("suggests", a.suggest, a), want("about newsletters", /newsletter/i.test(`${a.title} ${a.what}`), `${a.title} | ${a.what}`)] },
]
let cost = 0
if (withAI) {
  ai.onUsage((e: any) => { cost += Number(e.usage?.cost ?? 0) })
  const id = `evcare${Date.now().toString(36)}`
  W.authDb.prepare("INSERT INTO workspace (id, name, company_id, vs_user, dir, created_at) VALUES (?, ?, NULL, ?, ?, ?)").run(id, "eval care bench", `ws-eval-care-${id}`, `ws/${id}`, now())
  await W.inWorkspace(W.getWorkspace(id)!, undefined, async () => {
    for (const p of PROBES.filter(p => !only || only.includes(p.id))) {
      const t0 = Date.now(), c0 = cost
      let checks: Check[], answer: unknown, error: string | undefined
      try { answer = await p.run(); checks = p.judge(answer) } catch (err) { error = String((err as Error).message).slice(0, 300); checks = [want("answered", false, error)] }
      const score = checks.filter(c => c.pass).length / checks.length
      results.push({ id: p.id, title: p.title, checks, score, cost: cost - c0, seconds: (Date.now() - t0) / 1000, answer, error })
    }
  })
}

const out = path.resolve("evals/care/results"); fs.mkdirSync(out, { recursive: true })
const file = path.join(out, `${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}-${label}.json`)
fs.writeFileSync(file, JSON.stringify({ at: new Date().toISOString(), withAI, cost, results }, null, 1))
for (const r of results) console.log(`${r.id} ${Math.round(r.score * 100)}%${r.seconds != null ? ` ${r.seconds.toFixed(1)}s $${(r.cost ?? 0).toFixed(4)}` : ""} ${r.title}${r.checks.filter(c => !c.pass).map(c => `\n   x ${c.name}: ${c.got ?? ""}`).join("")}`)
const part = (p: string) => { const rs = results.filter(r => r.id.startsWith(p)); return rs.length ? `${rs.filter(r => r.score === 1).length}/${rs.length}` : "-" }
console.log(`\nsorting ${part("S")} · fix ${part("F")} · chat ${part("C")} · grow ${part("G")} · checks ${results.flatMap(r => r.checks).filter(c => c.pass).length}/${results.flatMap(r => r.checks).length} · $${cost.toFixed(4)}`)
console.log(`saved ${path.relative(process.cwd(), file)}`)
process.exit(0)
