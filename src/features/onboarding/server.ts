import { ws } from "@/server/workspace"
// Onboarding: a new workspace's first minute. No screen of its own: a "Start here" block on Home while nothing is
// made, and a line in Chief's instructions so Chief gets the person to a first real result fast. It ends when the first
// agent goes live, or when the person skips it. Reads other features only through their exported helpers, loaded by
// path, so Onboarding runs (with less) without any of them.
import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { Hono } from "hono"
import { db } from "@/server/db"
import type { Feature } from "@/server/feature"
import { workspace } from "@/server/viasocket"
import { LABEL, STARTS } from "./starts"
import { NAMED_MIGRATION, WELCOME_MIGRATION, readTold, finishWelcome, lookState, row as welcomeRow, setChannel, setSlack, slackChannels, startLook, tell } from "./server/look"
import { close, next, skip, steps, type Row, type Signals, type Status } from "./state"

type Agents = { allAgents: () => readonly { id: string; name: string; status: string; createdAt: string }[]; kindOf: (k: string) => unknown }
type Connections = { connected: () => Promise<{ slug: string; name: string; status: string }[]>; scriptFor: (slug: string) => string | null; ownAccounts: () => string[] }
type Tasks = { recentTasks: (owner: string, limit?: number) => unknown[] }
type Chief = { hasChatted: () => boolean }

/** D240: the welcome is off unless the team sets WELCOME=on on the server. Never on screen, never a person's choice. */
export const welcomeOn = () => process.env.WELCOME === "on"

const here = import.meta.dirname
async function load<T>(rel: string): Promise<T | null> {
  const file = path.join(here, "..", rel)
  if (!fs.existsSync(file)) return null
  try { return (await import(pathToFileURL(file).href)) as T } catch (err) { console.error(`[onboarding] ${rel} did not load`, (err as Error).message); return null }
}
async function welcomeDeps() {
  const c = (await deps()).connections
  if (!c) throw new Error("Connections is not in this copy")
  return { connected: c.connected, scriptFor: (s: string) => c.scriptFor(s), ownAccounts: c.ownAccounts }
}
let mods: Promise<{ agents: Agents | null; connections: Connections | null; tasks: Tasks | null; chief: Chief | null }> | undefined
const deps = () => (mods ??= Promise.all([load<Agents>("agents/server.ts"), load<Connections>("connections/server.ts"), load<Tasks>("tasks/server.ts"), load<Chief>("chief/server.ts")])
  .then(([agents, connections, tasks, chief]) => ({ agents, connections, tasks, chief })))

/** Whether Chief has answered in a chat the person started (not the end-to-end check's). Cached a minute: viaSocket call. */
// Per workspace: one business's chats never answer for another's.
const chatsBy = new Map<string, { at: number; any: boolean }>()
async function chatted(): Promise<boolean> {
  const key = ws().id, chats = chatsBy.get(key)
  if (chats && (chats.any || Date.now() - chats.at < 60_000)) return chats.any
  let any = false
  try {
    const all = await workspace().ai.threads()
    any = all.some(t => t.threadId.startsWith("chief-") && !t.threadId.startsWith("chief-smoke"))
  } catch (err) { console.error("[onboarding] threads", (err as Error).message) }
  chatsBy.set(key, { at: Date.now(), any })
  return any
}

async function signals(): Promise<Signals> {
  const d = await deps()
  const agents = d.agents?.allAgents() ?? []
  const first = [...agents].filter(a => a.status === "live").sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0]
  const tasks = (() => { try { return (d.tasks?.recentTasks("chief", 1).length ?? 0) > 0 } catch { return false } })()
  const conns = await d.connections?.connected().catch(() => []) ?? []
  return {
    connected: conns.some(c => c.status === "works"),
    result: tasks || (await chatted()),
    live: first ? { id: first.id, name: first.name } : null,
    anyWork: agents.length > 0 || tasks,
  }
}

const read = (): Row | null => {
  const r = db.prepare("SELECT status, agent_id, agent_name FROM onboarding_state WHERE id = 1").get() as { status: Status; agent_id: string | null; agent_name: string | null } | undefined
  return r ? { status: r.status, agentId: r.agent_id, agentName: r.agent_name } : null
}
const write = (r: Row) => db.prepare(`INSERT INTO onboarding_state (id, status, agent_id, agent_name, updated_at) VALUES (1, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET status = excluded.status, agent_id = excluded.agent_id, agent_name = excluded.agent_name, updated_at = excluded.updated_at`)
  .run(r.status, r.agentId, r.agentName, new Date().toISOString())

/** Looks at the workspace and moves the state on (the first look decides new or old). */
/** The first look, from this workspace's own database only (no viaSocket call), so it answers in milliseconds: the shell
 *  waits for it before painting (a new account got no welcome because the full look took longer than the wait). */
async function quickRow(): Promise<Row> {
  const row = read()
  if (row) return row
  const d = await deps()
  const agents = (() => { try { return d.agents?.allAgents().length ?? 0 } catch { return 0 } })()
  const tasks = (() => { try { return (d.tasks?.recentTasks("chief", 1).length ?? 0) > 0 } catch { return false } })()
  const made = next(null, { connected: false, result: false, live: null, anyWork: agents > 0 || tasks })!
  write(made)
  return made
}
async function look() {
  const s = await signals()
  let row = read()
  const moved = next(row, s)
  if (moved) { write(moved); row = moved }
  return { row: row!, s }
}

const quiet = (r: Row | null) => !!r && r.status !== "new" && r.status !== "live"

async function view() {
  const was = read()
  if (quiet(was)) return { workspace: ws().id, status: was!.status, show: false, steps: null, agent: null, welcome: false, firstTimer: false, starts: [] }
  const { row, s } = await look()
  const d = await deps()
  const kinds = (k?: string) => !k || !!d.agents?.kindOf(k)
  return {
    workspace: ws().id, // the screens remember "welcome done" per workspace, so a new workspace in the same tab gets its own
    status: row.status,
    show: row.status === "new" || row.status === "live",
    steps: steps(s),
    agent: row.status === "live" && row.agentId ? { id: row.agentId, name: row.agentName } : null,
    // the welcome chat opens once, on a new workspace's first visit (never while WELCOME is off, D240)
    welcome: welcomeOn() && row.status === "new" && !welcomeRow().done_at,
    // Home's one plain line: nothing made yet and no message sent to Captain. Only while the welcome is off.
    firstTimer: !welcomeOn() && row.status === "new" && (d.agents?.allAgents().length ?? 0) === 0 && !s.anyWork && !(d.chief?.hasChatted() ?? false),
    starts: STARTS.filter(x => kinds(x.kind)).map(({ key, ask, needs, gets, icon }) => ({ key, label: LABEL[key] ?? ask, ask, needs, gets, icon })),
  }
}

const api = new Hono()
  .get("/", async c => c.json(await view()))
  // What the shell asks before it paints: the welcome is due (a new workspace that has not finished or skipped it). Local only, fast.
  // `on` is the server setting: the /welcome screen sends everyone home when it is off.
  .get("/first", async c => { const r = await quickRow(); return c.json({ welcome: welcomeOn() && r.status === "new" && !welcomeRow().done_at, on: welcomeOn(), workspace: ws().id }) })
  // Skip ({ skipped: true }) or its Undo ({ skipped: false }).
  .post("/skip", async c => {
    const { skipped = true } = await c.req.json<{ skipped?: boolean }>().catch(() => ({ skipped: true }))
    const { row, s } = await look()
    const moved = skip(row, skipped !== false, s)
    if (moved) write(moved)
    return c.json(await view())
  })
  .post("/welcome/tell", async c => {
    const { text = "", files = [] } = await c.req.json<{ text?: string; files?: string[] }>().catch(() => ({} as { text?: string; files?: string[] }))
    const ids = Array.isArray(files) ? files.filter(f => typeof f === "string") : []
    const read = await readTold(String(text), ids.length)
    if (read.keep) tell(String(text), ids, read.named)
    return c.json({ ok: true, ...read })
  })
  .get("/welcome/slack", async c => c.json(await slackChannels(await welcomeDeps())))
  .post("/welcome/slack", async c => {
    const { channels = [] } = await c.req.json<{ channels?: { id: string; name: string }[] }>().catch(() => ({} as { channels?: { id: string; name: string }[] }))
    setSlack(channels.filter(x => x && typeof x.id === "string" && typeof x.name === "string"))
    return c.json({ ok: true })
  })
  .post("/welcome/channel", async c => {
    const { channel } = await c.req.json<{ channel?: string }>().catch(() => ({} as { channel?: string }))
    if (channel !== "50agents" && channel !== "email" && channel !== "slack") return c.json({ error: "Pick 50agents, email or slack." }, 400)
    return c.json(await setChannel(await welcomeDeps(), channel).catch(err => ({ ok: true, hello: false, error: (err as Error).message })))
  })
  .post("/welcome/look", async c => { void startLook(await welcomeDeps()).catch(err => console.error("[onboarding] look", err)); return c.json(lookState()) })
  .get("/welcome/look", c => c.json(lookState()))
  .post("/welcome/done", c => { finishWelcome(); return c.json({ ok: true }) })
  .post("/close", async c => {
    const { row } = await look()
    const moved = close(row)
    if (moved) write(moved)
    return c.json(await view())
  })

/** Chief's line while the workspace is new: how to get the person to a first real result. Nothing after. */
async function prompt() {
  if (quiet(read())) return ""
  const { row } = await look()
  if (row.status !== "new") return ""
  const d = await deps()
  const starts = STARTS.filter(x => !x.kind || d.agents?.kindOf(x.kind)).map(x => `"${x.ask}"`).join(", ")
  // D302 (23 Nov): budget 300 characters (more only while the welcome is on).
  return `New workspace, nothing made yet: get them to a first real result fast, in their own apps. Do a one-off now (a connect widget first if an app is missing). Never ask their business name, industry, size or goals: learn them from their site or apps and save what the business does with remember. Suggest work as choices, at most four. Several things at once: build one at a time, saying which of how many. Then offer once to keep it running.${welcomeOn() ? ` Home has a "Start here" block with ready-made starts: ${starts}. It goes when their first agent is live.` : ""}`
}

export default {
  api,
  prompt,
  migrations: ["CREATE TABLE onboarding_state (id INTEGER PRIMARY KEY CHECK (id = 1), status TEXT NOT NULL, agent_id TEXT, agent_name TEXT, updated_at TEXT NOT NULL)", WELCOME_MIGRATION, NAMED_MIGRATION],
} satisfies Feature
