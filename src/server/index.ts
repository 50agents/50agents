// The server: sign-in and workspaces, every feature's routes, the timer, and the built screens.
import fs from "node:fs"
import path from "node:path"
import { timingSafeEqual, createHash } from "node:crypto"
import { pathToFileURL } from "node:url"
import { Hono } from "hono"
import { serve } from "@hono/node-server"
import { serveStatic } from "@hono/node-server/serve-static"
import { HOST, ON_EMBARKO, PORT, READY, TIMER } from "./env"
import { CATCH_PATH, workspaceOfAgentHook, workspaceOfCatchHook, workspaceOfToolHook, workspaceOfHook } from "./tools"
import { auth, gate, me, signups } from "./auth"
import { go } from "./go-links"
import { ingest } from "../features/analytics/server/ingest"
import { sources } from "./sources"
import { chatCheck } from "./chat-check"
import { agentHistory } from "./agent-history"
import { backup } from "./backup"
import { team } from "./team"
import { passwordApi, seedOwner } from "./password"
import { account, purgeOld } from "./account"
import { eachWorkspace, inWorkspace } from "./workspace"
import { db, migrate } from "./db"
import type { Feature } from "./feature"
import { features as loaded, toolWarnings } from "./registry"
import { aiMisses, asPerson } from "./ai"
import { serveFile, sweepFiles, upload } from "./files"
import * as crash from "./crashlog"
import { currentRun, okRunId, RUN_HEADER, RUNS_MIGRATIONS, STOPPED_ANSWER, stopRun, stoppedAt } from "./runs"

// A promise that fails with nothing to catch it must never take the whole server down (P80, 22 Nov: since Node 15 one
// unhandled rejection exits the process, Embarko restarts it, and every request in flight answers 502). Log it with its
// stack and the run it belonged to, and keep running. A thrown sync error can leave state broken: log it, then exit as before.
// Both also go to our own crash log in DATA_DIR (crashlog.ts), which survives deploys, unlike Embarko's.
process.on("unhandledRejection", reason => {
  const run = (() => { try { return currentRun() } catch { return undefined } })()
  console.error(`[server] unhandled rejection${run ? ` in run ${run}` : ""}:`, reason instanceof Error ? reason.stack ?? reason.message : reason)
  crash.note({ kind: "rejection", ...(run ? { run } : {}), err: reason })
})
process.on("uncaughtException", err => {
  console.error("[server] uncaught exception, exiting:", err?.stack ?? err)
  crash.note({ kind: "exception", err })
  process.exit(1)
})
crash.start() // the start-up line, with the previous run's last memory sample; then a sample a minute

const same = (a = "", b = "") => !!a && !!b && timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest())
const app = new Hono()
const failed: string[] = []

// Health: open, no data. `warnings` lists clashes between features; the end-to-end check fails on any.
// The build the screens are: the hashed name of the main script in the index.html we serve. An open tab compares it with the
// script it loaded (src/lib/version.ts reads the same name) and offers a reload when they differ (the team's live retry, 22 Nov: a tab opened before a deploy kept old
// screens). Read at most once a minute; null in development (no dist) and before a build.
let build: { id: string | null; at: number } | null = null
const buildOf = () => {
  if (build && Date.now() - build.at < 60_000) return build.id
  let id: string | null = null
  try { id = /\/assets\/(index-[\w-]+\.js)/.exec(fs.readFileSync("./dist/index.html", "utf8"))?.[1] ?? null } catch { /* no build yet */ }
  build = { id, at: Date.now() }
  return id
}
app.get("/api/health", c => c.json({ ok: true, build: buildOf(), node: process.version, viasocket: READY, features: loaded.map(f => f.id), failed, warnings: toolWarnings(), aiMissedUsage: aiMisses() }))

// The timer: every feature runs what is due, in every workspace. On Embarko its scheduler calls /tasks/tick every 5
// minutes (embarko.json, with CRON_SECRET); anywhere else with TIMER on (the default on a server with sign-in, such as
// Docker) the server runs it itself every 5 minutes. One run at a time: a slow tick is never overlapped.
let ticking = false
async function tick() {
  if (ticking) return false
  ticking = true
  try {
    await eachWorkspace(async () => { for (const f of loaded) if (f.tick) try { await f.tick() } catch (err) { console.error(`[tick ${f.id}]`, err) } }, "tick")
    await eachWorkspace(() => void sweepFiles(), "sweep files") // every workspace's files past 30 days, not only the ones that upload (P137 review)
    await purgeOld().catch(err => console.error("[tick purge]", err)) // deleted workspaces, after their 30 days
    return true
  } finally { ticking = false }
}
app.get("/tasks/tick", async c => {
  const secret = process.env.CRON_SECRET // set by Embarko for an app with schedules; unset means nobody may call it
  if (!secret || !same(c.req.header("authorization"), `Bearer ${secret}`)) return c.text("no", 401)
  return c.text((await tick()) ? "ok" : "busy")
})
if (TIMER) {
  setInterval(() => void tick().catch(err => console.error("[timer]", err)), 5 * 60_000).unref()
  console.log("[timer] every 5 minutes, in this server (TIMER)")
}

// viaSocket's calls to our tools carry the header that src/server/tools.ts puts in each definition.
// Each tool's last call, so the end-to-end check can prove viaSocket reached it. In memory: resets on restart.
const hookHits: Record<string, string> = {}
/** D323: a tool call made while Captain answers a person: a chat of this workspace that Captain made, and its run header. */
function captainAsks(chat: string | undefined, run: string | undefined): boolean {
  if (!chat?.startsWith("chief-") || !run) return false
  try { return !!db.prepare("SELECT 1 FROM chief_thread WHERE thread_id = ?").get(chat) } catch { return false }
}
app.use("/hooks/*", async (c, next) => {
  // The legacy workspace's tools carry the plain secret; every other's "<workspace>.<signature>" (src/server/tools.ts).
  // or an AI agent's own header (src/server/tools.ts), which opens only that agent's wake and call routes
  // or one draft's catch header (a form's test entry, D334), which opens only /hooks/automations/catch/<draft>,
  // or one automation's tool header, which opens only /hooks/automations/tool/<automation>
  const w = workspaceOfHook(c.req.header("x-50agents-hook") ?? "") ?? workspaceOfAgentHook(c.req.header("x-50agents-agent") ?? "", c.req.path) ?? workspaceOfCatchHook(c.req.header("x-50agents-form") ?? "", c.req.path) ?? workspaceOfToolHook(c.req.header("x-50agents-tool") ?? "", c.req.path)
  // a public address: anything not let in looks like no address at all (404), never a hint that it exists
  if (!w) return CATCH_PATH.test(c.req.path) ? c.text("not found", 404) : c.text("no", 401)
  hookHits[c.req.path] = new Date().toISOString()
  // a run the person stopped (Stop, anywhere): its tool calls do nothing from now on (src/server/runs.ts); looked up in
  // the tool's own workspace, where stops are kept across a restart
  const go = async () => { if (stoppedAt(c.req.header(RUN_HEADER))) return c.json(STOPPED_ANSWER); await next() }
  // D323: a tool Captain calls while answering the person's message (its chat header, set by our server) is the person's
  // own work for the automatic-spend breaker; every other tool call (AI agents' steps, automations) is automatic
  // (review of 6393ba0: only a real Captain chat of this workspace, with the run header its chat puts on every tool, since
  // AI agents' custom tools hold the same hook secret and could send any header)
  return inWorkspace(w, undefined, () => captainAsks(c.req.header("x-50agents-chat"), c.req.header(RUN_HEADER)) ? asPerson(go) : go())
})

// Sign-in (auth): 36Blocks pages and the test login, then the gate that runs every other request in its workspace.
app.route("/", auth)
app.route("/ingest", ingest) // first-party PostHog path (analytics): open, before the gate, forwards nothing of ours
app.route("/go", go) // the fixed links other products send people to: open, before the gate
app.use("*", gate)
app.route("/api/me", me)
app.route("/api/account", account) // switch, export, delete, leave
app.route("/api/team", team) // the workspace's people, invites and roles (36Blocks, or passwords kept here)
seedOwner() // AUTH_MODE=password: the first Owner from OWNER_EMAIL and OWNER_PASSWORD, once
app.route("/api/password", passwordApi) // password sign-in: change your own password (AUTH_MODE=password)
app.route("/api/admin", backup) // DATA_DIR as a zip, the legacy workspace's Owner only
app.route("/api/admin", signups) // who signed up, with their utm_* source; the first workspace's Owner only
app.route("/api/admin", crash.crashLog) // our own crash log (crashlog.ts): starts, errors, memory; operators only
app.route("/api/admin", chatCheck) // one Captain chat's state in one workspace: our rows, viaSocket's thread shape, its live pass and socket (chat-check.ts); operators only
app.route("/api/admin", agentHistory) // one agent's versions, runs, Care issues and builds in one workspace (agent-history.ts); operators only
app.route("/api/admin", sources) // one row per source (/go code or utm_source): clicks, sign-ups, welcome, first build, first run, days 7 to 14

app.get("/api/harness/hooks", c => c.json(hookHits))

// Stop: any run the screen started with its own run id (a chat's send) is stopped here, in the person's workspace.
// The work itself ends at its next step (src/server/runs.ts); runs our server starts (Run now, a build) stop through their feature.
migrate("runs", RUNS_MIGRATIONS)
app.post("/api/runs/stop", async c => {
  const { runId } = await c.req.json<{ runId?: unknown }>().catch(() => ({} as { runId?: unknown }))
  if (!okRunId(runId) || !runId.startsWith("run-")) return c.json({ error: "bad run" }, 400)
  stopRun(runId)
  return c.json({ ok: true, stopped: true })
})

// Files for the AI: uploads behind sign-in; /files/<id> public only with a short-lived signature.
app.route("/api/files", upload)
app.route("/files", serveFile)

const dir = path.join(import.meta.dirname, "../features")
for (const id of fs.readdirSync(dir).sort()) {
  const file = path.join(dir, id, "server.ts")
  if (!fs.existsSync(file)) continue
  try {
    const f: Feature = (await import(pathToFileURL(file).href)).default ?? {}
    if (f.migrations) migrate(id, f.migrations)
    if (f.api) app.route(`/api/${id}`, f.api)
    if (f.hooks) app.route(`/hooks/${id}`, f.hooks)
    if (f.open) app.route(`/open/${id}`, f.open) // outside sign-in (auth.ts open()): the feature checks its own signature
    loaded.push({ id, ...f })
  } catch (err) { failed.push(id); console.error(`[feature ${id}] did not load; the rest of the app runs`, err) }
}

app.all("/api/*", c => c.json({ error: "not found" }, 404))
app.use("/*", serveStatic({ root: "./dist" }))
app.get("*", serveStatic({ path: "./dist/index.html" }))

// Locally only this computer can reach it: the workspace's real apps are connected behind it.
for (const w of toolWarnings()) console.error(`[harness] ${w}`)
serve({ fetch: app.fetch, port: PORT, hostname: HOST }, () => console.log(`50agents on :${PORT}, features: ${loaded.map(f => f.id).join(", ") || "none"}${failed.length ? `, FAILED: ${failed.join(", ")}` : ""}`))
