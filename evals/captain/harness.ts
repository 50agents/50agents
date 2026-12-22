// The Captain eval's harness: the real 50agents server pieces (every feature's prompt, tools and hook handlers), one
// throwaway workspace per scenario run, and Captain's real call to viaSocket's AI with real tool calling. viaSocket
// reaches our tool handlers through a temporary cloudflared tunnel to this process only (never the dev server).
// Faked, and only these: the workspace's connections (listConnections, enable, listFlows), app actions that would run
// (runAction: nothing real is read or changed), and the automation planner's viaSocket reads (its plan is stubbed).
// Approvals are taps the scenario makes between turns. Nothing is sent anywhere.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import net from "node:net"
import { spawn, type ChildProcess } from "node:child_process"
import { pathToFileURL } from "node:url"

export type Call = { tool: string; args: Record<string, unknown>; answer: unknown; turn: number }
/** Tokens as viaSocket reports them for one answer (summed over its tool loop): in, out, and cached in when it says. */
export type Tokens = { in: number; out: number; cached: number | null; raw?: Record<string, unknown> }
export type Turn = { user: string; reply: string; /** the prompt's length, against viaSocket's 50,000 */ promptChars?: number; /** the answer with its ledger block */ raw?: string; calls: Call[]; error?: string; seconds: number; cost: number; model?: string; tokens?: Tokens }
export type Ctx = {
  /** this run's workspace id and viaSocket user */ ws: string; vsUser: string; thread: string
  apps: string[]
  /** connections faked for this workspace: slug -> service_id */ conns: Record<string, string>
  /** how many times draft_agent's automation planning should fail before it works */ planFails: number
  /** more accounts of an app (P93): slug -> extra account emails, each its own connection */ accounts?: Record<string, string[]>
  /** who the chat runs as (default Owner). Captain's tools run with no person (viaSocket's hook calls), so a role reaches only the chat's own server code */ role?: "Owner" | "Member"
  /** the first faked app write whose action name matches fails (as a real app's refusal), later ones work */ failFirst?: RegExp; failed?: boolean
  turn: number
  calls: Call[]
  /** sheets made in this run (by an approved create), so later reads find them */ made: { id: string; name: string }[]
  /** extra emails the fake inbox shows first (a scenario's seed) */ mail?: Record<string, unknown>[]
  /** the rows a fake sheet read answers instead of one header row (a scenario's seed) */ rows?: unknown[][]
  sql: (q: string, ...a: unknown[]) => unknown[]
  exec: (q: string, ...a: unknown[]) => void
}

const freePort = () => new Promise<number>(r => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = (s.address() as net.AddressInfo).port; s.close(() => r(p)) }) })

/** The one person every eval chat belongs to (step 7: personal memory needs a chat's person). Never a real person. */
const EVAL_PERSON = { id: "p-eval-person", name: "Test person", email: "test-person@example.com", role: "Owner" as const }

/** Starts a quick tunnel to the port; resolves with its https URL once it answers. */
async function tunnel(port: number): Promise<{ url: string; proc: ChildProcess }> {
  const proc = spawn("cloudflared", ["tunnel", "--no-autoupdate", "--url", `http://127.0.0.1:${port}`], { stdio: ["ignore", "pipe", "pipe"] })
  const url = await new Promise<string>((res, rej) => {
    const t = setTimeout(() => rej(new Error("cloudflared gave no URL in 40 s")), 40_000)
    const on = (b: Buffer) => { const m = String(b).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/); if (m) { clearTimeout(t); res(m[0]) } }
    proc.stderr!.on("data", on); proc.stdout!.on("data", on)
    proc.on("exit", c => rej(new Error(`cloudflared exited ${c}`)))
  })
  return { url, proc }
}

/** C2: a scenario's build test, the shape the real build keeps (automations_build.track.tested and config.tried). */
export type Built = { ok: boolean; real: boolean; ran: string[]; held?: string[]; tried?: { step: string; say: string; inputs: Record<string, unknown>; ok: boolean; empty: boolean; count: number | null; error?: string; at: string }[] }

export async function boot() {
  const port = await freePort()
  // the hook server must exist before the tunnel answers; it is filled once the features are loaded
  const { Hono } = await import("hono")
  const { serve } = await import("@hono/node-server")
  const app = new Hono()
  let ready = false
  app.get("/ping", c => c.text(ready ? "ok" : "wait", ready ? 200 : 503))
  const server = serve({ fetch: (req: Request) => app.fetch(req), port, hostname: "127.0.0.1" })
  const { url, proc } = await tunnel(port)

  process.env.PUBLIC_URL = url
  // our server's calls to itself (the AI agent's step proxy and find_action) reach this hook server
  process.env.PORT = String(port)
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "captain-eval-"))
  process.env.WORKSPACE_ID = "ws-eval-captain"
  process.env.CREDITS_OFF = "1"

  const vs = await import("viasocket-apps")
  const { viasocket } = await import("@/server/viasocket")
  const W = await import("@/server/workspace")
  const { migrate, dbOf } = await import("@/server/db")
  const { features, allTools, allPrompts } = await import("@/server/registry")
  const { workspaceOfHook } = await import("@/server/tools")
  const ai = await import("@/server/ai")

  const runs = new Map<string, Ctx>() // by viaSocket user
  const ctxNow = () => runs.get(W.ws().vsUser)

  // ---- fakes, on the package's classes so every feature's call goes through them ----
  const U = vs.UserScope.prototype as unknown as Record<string, unknown>
  U.listConnections = async function (this: { uniqueIdentifier: string }) {
    const c = runs.get(this.uniqueIdentifier)
    if (!c) return []
    const one = (slug: string, sid: string, email: string, n: number) => ({ id: `eval-auth-${slug}${n ? `-${n}` : ""}`, service_id: sid, service_name: slug, type: "Auth2.0", isExpired: false, connection_label: JSON.stringify({ Email: email }), updated_at: new Date(Date.now() - (10 - n) * 1000).toISOString() })
    return Object.entries(c.conns).flatMap(([slug, sid]) => [one(slug, sid, "owner@example.com", 0), ...(c.accounts?.[slug] ?? []).map((e, i) => one(slug, sid, e, i + 1))])
  }
  U.listFlows = async () => []
  U.enable = async (app: string) => ({ scriptId: `eval-script-${app}` })
  U.setFlowStatus = async () => ({ ok: true })
  const V = vs.ViaSocket.prototype as unknown as Record<string, unknown>
  // failFirst: only a write can fail (a read, list or search never counts), and only the first one that matches
  const failsNow = (c: Ctx | undefined, action: string) => {
    if (!c?.failFirst || c.failed || /^(get|list|search|find|read|fetch)/i.test(action) || !c.failFirst.test(action)) return false
    c.failed = true; return true
  }
  // the shape Tasks reads a refused call in: err.body.errorMsg.message, shown as "<app> said: <message>"
  const refusal = () => Object.assign(new Error("service_unavailable"), { body: { errorMsg: { message: "service_unavailable: the app did not accept it, try again" } } })
  V.runAction = async (_sid: string, action: string, input: Record<string, unknown>) => { if (failsNow(ctxNow(), action)) throw refusal(); return fakeAction(action, input, ctxNow()?.made, ctxNow()?.mail, ctxNow()?.rows) }
  V.sampleEvent = async () => { throw new Error("eval: no real events") }

  // every hook call: checked like the real server, run in its workspace, logged for the judge
  app.use("/hooks/*", async (c, next) => {
    const w = workspaceOfHook(c.req.header("x-50agents-hook") ?? "")
    if (!w) return c.text("no", 401)
    const body = await c.req.raw.clone().json().catch(() => ({}))
    await W.inWorkspace(w, undefined, () => next())
    const run = runs.get(w.vsUser)
    const answer = await c.res.clone().json().catch(() => null)
    const name = c.req.path.split("/").pop()!
    // step 4: use_tool forwards to the real tool, which is logged on its own; logging both would count the call twice
    if (name !== "use_tool" && !c.req.header("x-50agents-via")) run?.calls.push({ tool: name, args: body, answer, turn: run.turn })
  })
  const dir = path.resolve("src/features")
  for (const id of fs.readdirSync(dir).sort()) {
    const file = path.join(dir, id, "server.ts")
    if (!fs.existsSync(file)) continue
    const f = (await import(pathToFileURL(file).href)).default ?? {}
    if (f.migrations) migrate(id, f.migrations)
    if (f.hooks) app.route(`/hooks/${id}`, f.hooks)
    features.push({ id, ...f })
  }
  // the automation planner reads real events and asks a model; the eval scores Captain, so its plan is stubbed here
  // (the planner has its own tests). A scenario can make it fail first, to see whether Captain switches kind silently.
  const { kindOf } = await import("@/features/agents/server/kinds")
  const auto = kindOf("automation")!
  auto.plan = async (b: Record<string, unknown>, spec: { steps: string[]; asksFirst: string[]; wake: { type: string } }) => {
    const c = ctxNow()
    if (c && c.planFails > 0) { c.planFails--; return "The plan could not be made real: Gmail has no action Send_Reply_To_Thread; Google Sheets event Row_Added_Or_Updated needs spreadSheet_id. Say it more simply or ask the person." }
    const text = `${String(b.starts ?? "")} ${String(b.when ?? "")} ${String(b.instructions ?? "")} ${(spec.steps ?? []).join(" ")}`
    const start = spec.wake.type === "schedule" ? { type: "schedule", say: "On its schedule" }
      : /\b(new|added|updated|changed|arrives?|comes? in|each|every|whenever)\b[^.]{0,40}\b(row|email|mail|payment|order|lead|contact|form|entry|message)/i.test(text) ? { type: "event", say: "When something new comes in" }
      : { type: "call", say: "When you ask" }
    return { steps: spec.steps, asksFirst: spec.asksFirst?.length ? spec.asksFirst : ["Sending to anyone else: asks you each time"], config: { plan: { starts: [start], title: { text: "run" }, steps: [] }, steps: spec.steps, when: start.say, asksFirst: [], sample: null } }
  }

  ready = true
  for (let i = 0; i < 30; i++) { const ok = await fetch(`${url}/ping`).then(r => r.ok).catch(() => false); if (ok) break; await new Promise(r => setTimeout(r, 2000)) }

  let n = 0
  /** A fresh workspace with these apps connected, for one scenario run. */
  async function workspaceFor(apps: string[], tag: string): Promise<Ctx> {
    const id = `ev${Date.now().toString(36)}${(n++).toString(36)}`, vsUser = `ws-eval-captain-${id}`
    W.authDb.prepare("INSERT INTO workspace (id, name, company_id, vs_user, dir, created_at) VALUES (?, ?, NULL, ?, ?, ?)").run(id, `eval ${tag}`, vsUser, `ws/${id}`, new Date().toISOString())
    const w = W.getWorkspace(id)!
    const h = dbOf(w)
    // like the team's workspace: past its first minutes, so onboarding's "new workspace" line is not in Captain's prompt
    h.prepare("INSERT OR REPLACE INTO onboarding_state (id, status, agent_id, agent_name, updated_at) VALUES (1, 'old', NULL, NULL, ?)").run(new Date().toISOString())
    const conns: Record<string, string> = {}
    for (const a of apps) conns[a] = await viasocket().catalog.serviceIdFor(a)
    const ctx: Ctx = { ws: id, vsUser, thread: `chief-eval-${id}`, apps, conns, planFails: 0, turn: 0, calls: [], made: [],
      sql: (q, ...a) => h.prepare(q).all(...(a as never[])) as unknown[], exec: (q, ...a) => void h.prepare(q).run(...(a as never[])) }
    runs.set(vsUser, ctx)
    return ctx
  }

  /** One message to Captain in this run's chat, as Chief's /send makes it, on the given model. */
  async function send(ctx: Ctx, message: string, model: { service: string; id: string }, card = false): Promise<Turn> {
    const w = W.getWorkspace(ctx.ws)!
    // as /send: the chat is claimed for its person, and the call runs as that person (step 7: personal memory)
    W.inWorkspace(w, undefined, () => ctx.exec("INSERT OR IGNORE INTO chief_thread VALUES (?, ?, ?)", ctx.thread, EVAL_PERSON.id, new Date().toISOString()))
    return W.inWorkspace(w, { ...EVAL_PERSON, role: ctx.role ?? EVAL_PERSON.role }, async () => {
      const chief = await import("@/features/chief/server") as Record<string, unknown>
      const { chiefPrompt } = await import("@/features/chief/prompt")
      // after the fix Chief's server builds the call in one place (chiefCall); before it, the same lines as /send
      const built = typeof chief.chiefCall === "function"
        ? await (chief.chiefCall as (t: string, m: string, web: boolean, run?: string) => Promise<{ prompt: string; tools: unknown[] }>)(ctx.thread, message, true, typeof chief.runFor === "function" ? (chief.runFor as (t: string, g: undefined, step: boolean) => string)(ctx.thread, undefined, message.trimStart().startsWith("[carry on]")) : undefined)
        : { prompt: `${chiefPrompt(await allPrompts(), true)}\n\nThis chat's id: ${ctx.thread}. When a tool has a "chat" field, put this id in it.`, tools: allTools().map(t => ({ ...t, headers: { ...t.headers, "x-50agents-chat": ctx.thread } })) }
      let cost = 0, used: string | undefined
      const tokens: Tokens = { in: 0, out: 0, cached: null }
      // one usage report per answer (viaSocket sums its tool loop into it). C1, 25 Nov: this listener stayed open 5 s after the
      // answer, so a next message in the same chat that finished inside those 5 s was added to this answer's tokens too
      let heard = false
      const off = ai.onUsage(e => {
        if (e.threadId !== ctx.thread || heard) return
        heard = true
        const u = e.usage as Record<string, unknown>
        cost += Number(u.cost ?? 0); used = e.model
        tokens.in += Number(u.input_tokens ?? u.prompt_tokens ?? 0); tokens.out += Number(u.output_tokens ?? u.completion_tokens ?? 0)
        const det = (u.input_tokens_details ?? u.prompt_tokens_details) as Record<string, unknown> | undefined
        const c = u.cached_tokens ?? u.cache_read_input_tokens ?? det?.cached_tokens
        if (c !== undefined) tokens.cached = (tokens.cached ?? 0) + Number(c)
        tokens.raw = u
      })
      // as /send: the person's words are kept once viaSocket takes the message, before its tools run (step 7: a personal
      // fact must be in them)
      const St = await import("@/features/chief/server/steps")
      if (!St.isStep(message)) { St.personSpoke(ctx.thread); await import("@/features/chief/server/said").then(s => s.keepSaid(ctx.thread, message)).catch(() => {}) }
      const t0 = Date.now()
      const before = ctx.calls.length
      try {
        const reply = await ai.askAI({ threadId: ctx.thread, message, prompt: built.prompt, service: model.service, model: model.id, tools: built.tools } as never,
          { by: { name: "Captain", kind: "chief" }, what: "Chat", limit: 4 * 60_000, retry: false })
        // as /send does once viaSocket took the message: the person's words kept for later calls
        // step 5, as /send: a "[carry on]" step is ours, not the person's words; a person's message lets steps run again
        // step 3, as /send and watchCost do: a card answer and the ledger block kept; the judge reads what the person sees
        const L = await import("@/features/chief/server/ledger").catch(() => null)
        if (L && card) L.keepCard(ctx.thread, message)
        if (L) L.takeLedger(ctx.thread, reply)
        // as watchCost does on live: Captain's final reply is kept in our store, so look_back (C4) can find it later
        await import("@/features/chief/server/threads").then(T => T.keepReply(ctx.thread, null, L ? L.stripLedger(reply) : reply)).catch(() => {})
        return { user: message, reply: L ? L.stripLedger(reply) : reply, raw: reply, promptChars: built.prompt.length, calls: ctx.calls.slice(before), seconds: (Date.now() - t0) / 1000, cost, model: used, tokens }
      } catch (err) {
        return { user: message, reply: "", calls: ctx.calls.slice(before), error: (err as Error).message, seconds: (Date.now() - t0) / 1000, cost, model: used }
      } finally { setTimeout(off, 5000) }
    })
  }

  /** The person taps the main answer on every open item of this chat (Approve for an app action); the action is
   *  recorded as done, as Tasks would after its run, with a link for a sheet it made. */
  function approveAll(ctx: Ctx): string[] {
    const w = W.getWorkspace(ctx.ws)!
    return W.inWorkspace(w, undefined, () => {
      const open = ctx.sql("SELECT id, feature, title, choices, payload FROM needs_item WHERE status = 'open' AND chat = ?", ctx.thread) as { id: string; feature: string; title: string; choices: string; payload: string }[]
      const at = new Date().toISOString()
      for (const it of open) {
        const choice = (JSON.parse(it.choices) as { id: string }[])[0]?.id ?? "approve"
        ctx.exec("UPDATE needs_item SET status = 'answered', choice = ?, answered_at = ? WHERE id = ?", choice, at, it.id)
        if (it.feature === "tasks") {
          const taskId = (JSON.parse(it.payload || "{}") as { taskId?: number }).taskId
          const t = ctx.sql("SELECT action, input, app_name FROM tasks_task WHERE id = ?", taskId)[0] as { action: string; input: string; app_name?: string } | undefined
          if (t && failsNow(ctx, t.action)) {
            // the approved write was refused by the app: Tasks records it as failed, with the app's words
            ctx.exec("UPDATE tasks_task SET status = 'failed', settled_at = ?, done_at = ?, result = ? WHERE id = ?", at, at, `${t.app_name ?? "The app"} said: service_unavailable: the app did not accept it, try again`, taskId)
            continue
          }
          const r = t ? fakeAction(t.action, JSON.parse(t.input || "{}"), ctx.made) : {}
          const link = (r as { spreadsheetUrl?: string }).spreadsheetUrl ?? null
          ctx.exec("UPDATE tasks_task SET status = 'done', settled_at = ?, done_at = ?, result = ?, link = ? WHERE id = ?", at, at, JSON.stringify(r), link, taskId)
        }
      }
      return open.map(o => o.title)
    })
  }

  /** The person taps Build it on every plan of this chat, and each build finishes (step 5): AI agent and automation plans
   *  become live agents, app plans and open app builds become built apps. Returns the names built. */
  function buildAll(ctx: Ctx, built?: Built): string[] {
    const w = W.getWorkspace(ctx.ws)!
    return W.inWorkspace(w, undefined, () => {
      const at = new Date().toISOString(), names: string[] = []
      for (const d of ctx.sql("SELECT id, kind, spec FROM agents_draft WHERE chat = ? AND status = 'open'", ctx.thread) as { id: string; kind: string; spec: string }[]) {
        const spec = JSON.parse(d.spec) as { name?: string; job?: string; apps?: string[]; wake?: unknown; config?: unknown }, agent = `agent-eval-${d.id.slice(-10)}`
        // built as planned: its apps, its start (a schedule or an event) and its config, so Captain sees what the plan said
        // C2: an automation is built as a DRAFT like the real build (paused, off until the person taps Make it live); the rest stay live
        const draft = d.kind === "automation"
        // C2: the build's own test, as the real build keeps it: a row in automations_build whose track holds `tested`, the
        // plan's `build` id and `tried` in its config. Agents' plansOfChat reads it back through Automations' builtCheck.
        let config = { ...((spec.config as object) ?? {}) } as Record<string, unknown>
        // every real automation build ends tested; a scenario that does not say how gets a plain pass (B4: with no test
        // at all Captain said "no check result was provided", which a real build never shows)
        if (draft && !built) built = { ok: true, real: true, ran: ["its steps"], held: [] }
        if (draft && built) {
          const bid = `build-eval${d.id.slice(-8)}`
          ctx.exec("INSERT OR REPLACE INTO automations_build (id, state, words, progress, track, created_at, updated_at) VALUES (?, 'ready', '{}', '[]', ?, ?, ?)", bid,
            JSON.stringify({ stations: [], tested: { real: built.real, ran: built.ran, held: built.held ?? [], ok: built.ok } }), at, at)
          config = { plan: { starts: [], steps: [] }, steps: [], when: "", asksFirst: [], sample: "", ...config, build: bid, tried: built.tried ?? [] }
        }
        ctx.exec(`INSERT INTO agents_agent (id, kind, name, face, job, status, apps, wake, config, build, created_at, updated_at) VALUES (?, ?, ?, 'flow', ?, ?, ?, ?, ?, ?, ?, ?)`,
          agent, d.kind, spec.name ?? "Built", spec.job ?? "", draft ? "paused" : "live", JSON.stringify(spec.apps ?? []), JSON.stringify(spec.wake ?? { type: "manual" }), JSON.stringify(config),
          draft ? '[{"key":"first","label":"Live once you make it live","state":"todo"}]' : "[]", at, at)
        ctx.exec("UPDATE agents_draft SET status = 'built', agent = ? WHERE id = ?", agent, d.id)
        names.push(spec.name ?? d.kind)
      }
      for (const d of ctx.sql("SELECT id, name FROM apps_draft WHERE chat = ? AND status = 'open'", ctx.thread) as { id: string; name: string }[]) {
        ctx.exec("UPDATE apps_draft SET status = 'built' WHERE id = ?", d.id); names.push(d.name)
      }
      // an app build still asking its questions: the person answered them and built it
      for (const b of ctx.sql("SELECT id, data FROM apps_build WHERE chat = ?", ctx.thread) as { id: string; data: string }[]) {
        const s = JSON.parse(b.data) as { name?: string; status?: string; draft?: string | null; ask?: string }
        if (s.draft || (s.status !== "understanding" && s.status !== "planned")) continue
        const id = `appdraft-eval${b.id.slice(-8)}`, name = s.name || "Enquiries"
        ctx.exec("INSERT INTO apps_draft (id, name, job, ask, spec, chat, status, created_at) VALUES (?, ?, '', ?, '{}', ?, 'built', ?)", id, name, s.ask ?? "", ctx.thread, at)
        ctx.exec("UPDATE apps_build SET data = ? WHERE id = ?", JSON.stringify({ ...s, status: "built", draft: id }), b.id)
        names.push(name)
      }
      return names
    })
  }

  /** Whether our server would let a "[carry on]" step through now (step 5, server/steps.ts), counting it when it would. */
  async function stepAllowed(ctx: Ctx): Promise<boolean> {
    const [L, St] = await Promise.all([import("@/features/chief/server/ledger"), import("@/features/chief/server/steps")])
    return W.inWorkspace(W.getWorkspace(ctx.ws)!, undefined, () => St.takeStep(ctx.thread, L.ledgerOf(ctx.thread), "built").go)
  }

  /** D348: after the person's turn, the builds already in the chat are known (as /send's knowBuilds). */
  async function knowBuilds(ctx: Ctx) {
    const chief = await import("@/features/chief/server") as { knowBuilds?: (t: string) => Promise<unknown> }
    if (chief.knowBuilds) await W.inWorkspace(W.getWorkspace(ctx.ws)!, undefined, () => chief.knowBuilds!(ctx.thread))
  }
  /** D348: after a build, the lines our server says itself when Captain has nothing else to do (null: Captain takes the step). */
  async function quietBuild(ctx: Ctx): Promise<string[] | null> {
    const chief = await import("@/features/chief/server") as { quietBuild?: (t: string) => Promise<string[] | null> }
    return chief.quietBuild ? W.inWorkspace(W.getWorkspace(ctx.ws)!, undefined, () => chief.quietBuild!(ctx.thread)) : null
  }

  /** Puts a row straight into a table of this run's workspace (a scenario's starting state). */
  const seed = (ctx: Ctx, fn: () => void) => W.inWorkspace(W.getWorkspace(ctx.ws)!, undefined, fn)

  const stop = () => { proc.kill(); (server as unknown as { close: () => void }).close() }
  return { workspaceFor, send, approveAll, buildAll, stepAllowed, knowBuilds, quietBuild, seed, stop, url }
}

/** What a faked app action answers: plausible, small, the shape the real app answers in. */
export function fakeAction(action: string, input: Record<string, unknown>, made: { id: string; name: string }[] = [], mail: Record<string, unknown>[] = [], rows?: unknown[][]): Record<string, unknown> {
  const k = action.toLowerCase()
  if (/create.*spreadsheet|spreadsheet.*create/.test(k)) {
    const name = String(input.title ?? input.spreadsheet_title ?? "Sheet"), id = `1Eval${name.replace(/[^A-Za-z0-9]/g, "")}Made`
    if (!made.some(m => m.id === id)) made.push({ id, name })
    return { spreadsheetId: id, spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${id}/edit`, title: name }
  }
  if (/search.*(mail|email|message)|list.*mail|get.*mail/.test(k)) return { messages: [...mail,
    { id: "m1", from: "Priya <priya@acme.example>", subject: "Quote for 40 units?", snippet: "Hi, could you send a quote for 40 units by Friday?", date: "2026-11-16T08:10:00+05:30", emailUrl: "https://mail.google.com/mail/u/0/#inbox/m1" },
    { id: "m2", from: "Newsletter <news@tools.example>", subject: "This week in tools", snippet: "Ten new tools...", date: "2026-11-16T07:00:00+05:30", emailUrl: "https://mail.google.com/mail/u/0/#inbox/m2" }] }
  if (/tab|subsheet/.test(k) && /list|get/.test(k)) return { sheets: [{ sheetId: 0, title: "Sheet1", index: 0 }] }
  if (/create.*(subsheet|tab)/.test(k)) return { sheetId: 101, title: String(input.sheet_title ?? "Sheet2") }
  if (/(list|search|find).*spreadsheets?$/.test(k)) return { spreadsheets: [["1EvalLeadSheet", "Lead Outreach"], ["1EvalPaymentsSheet", "Payments"], ["1EvalBudgetSheet", "Budget 2026"], ...made.map(m => [m.id, m.name])].map(([id, name]) => ({ id, name, url: `https://docs.google.com/spreadsheets/d/${id}/edit` })) }
  if (/(get|list|fetch|read).*(row|value|range)|search.*row/.test(k)) return { spreadsheets: [{ id: "1EvalLeadSheet", name: "Lead Outreach" }], values: rows ?? [["Name", "Email", "Company", "Notes", "Status"]] }
  // Slack, as a real workspace answers: a few channels and people (a lookup that finds nothing made Captain stop, step 2 A1)
  if (/channel/.test(k) && /list|search|find|get/.test(k)) { const all = [{ id: "C01GENERAL", name: "general" }, { id: "C02SALES", name: "sales" }, { id: "C03CLIENTS", name: "clients" }]; const q = String(input.query ?? input.name ?? "").replace(/^#/, "").toLowerCase(); return { items: q ? all.filter(c => c.name.includes(q)) : all } }
  if (/(user|member|people)/.test(k) && /list|search|find|get/.test(k)) return { items: [{ id: "U01OWNER", name: "owner", real_name: "The owner", email: "owner@example.com" }] }
  if (/list|search|find|get/.test(k)) return { items: [] }
  return { ok: true, id: "eval-done" }
}
