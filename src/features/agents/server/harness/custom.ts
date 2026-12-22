// The AI agent harness, H5: custom tools (agents-harness.md, "Custom tools"). The person says "send each new lead to
// https://api.acme.com/leads" and Captain drafts a tool: name, address, method, fields. Nothing the model says can make a tool
// usable or send its key anywhere (security review, 21 Nov): saving it, changing its address, and every test call wait for the
// person's tap on a Needs you card; the key is typed by the person on the tool's own page (/tools/<id>), straight to our
// server, never through Captain's chat, sealed with a dedicated TOOLS_KEY; a new address origin drops the key. Once approved, the
// agents the person gives it to call it alone. Every call goes through our server: counted, traced, never repeated in a
// run, public addresses only (checked at connect time, net.ts), the body cut at a size limit, the key masked in any echo.
import * as crashLog from "@/server/crashlog"
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto"
import type { AiTool } from "viasocket-apps"
import { db } from "@/server/db"
import { PUBLIC_URL } from "@/server/env"
import { hookHeader } from "@/server/tools"
import { allowed, type Send } from "./net"
import { request } from "./net"

export const CUSTOM_MIGRATION = `CREATE TABLE agents_tool (id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL, url TEXT NOT NULL, method TEXT NOT NULL,
    fields TEXT NOT NULL, required TEXT NOT NULL, secret_name TEXT, secret_enc TEXT, version INTEGER NOT NULL, history TEXT NOT NULL DEFAULT '[]',
    tested_at TEXT, test_result TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
  CREATE TABLE agents_tool_use (agent TEXT NOT NULL, tool TEXT NOT NULL, PRIMARY KEY (agent, tool))`
/** The next migration (security review, 21 Nov): whether the person approved a tool, in a table of its own. A column on
 *  agents_tool would fail on databases where 7212a08's edited CREATE already made one ("duplicate column") and be missing on
 *  the rest; a new table made only if missing is right from either. agents_tool.state, where it exists, is not read. No row: waiting. */
export const CUSTOM_STATE_MIGRATION = `CREATE TABLE IF NOT EXISTS agents_tool_state (tool TEXT PRIMARY KEY, state TEXT NOT NULL, version INTEGER NOT NULL, at TEXT NOT NULL)`
const setState = (tool: string, state: ToolState, version: number) =>
  db.prepare("INSERT INTO agents_tool_state (tool, state, version, at) VALUES (?, ?, ?, ?) ON CONFLICT(tool) DO UPDATE SET state = excluded.state, version = excluded.version, at = excluded.at").run(tool, state, version, now())
const SELECT = "SELECT t.id, t.name, t.description, t.url, t.method, t.fields, t.required, t.secret_name, t.secret_enc, t.version, t.history, t.tested_at, t.test_result, COALESCE(s.state, 'waiting') AS state FROM agents_tool t LEFT JOIN agents_tool_state s ON s.tool = t.id AND s.version = t.version"

/** Keys are sealed only with a key of our own, never one derived from a known constant (TOOLS_KEY in .env, 32+ characters). */
const KEY = (() => { const k = process.env.TOOLS_KEY ?? ""; return k.length >= 32 ? createHash("sha256").update(`50agents custom tools:${k}`).digest() : null })()
export const canSeal = () => !!KEY
/** What a person (or Captain, who repeats it) is told when keys cannot be kept: no setting name, nothing to act on. */
export const KEYS_DOWN = "Keys can't be saved right now. We've been told."
let toldAt = 0
/** The server has no TOOLS_KEY: we hear about it in the crash log (at most once every 10 minutes), the person never sees why. Answers the plain line. */
export function keysDown(now = Date.now()): string {
  if (now - toldAt > 10 * 60_000) { toldAt = now; crashLog.note({ kind: "exception", where: "custom tool keys", err: new Error("TOOLS_KEY is not set on this server: a custom tool's key could not be kept") }) }
  return KEYS_DOWN
}
export function seal(plain: string) {
  if (!KEY) throw new Error(keysDown())
  const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", KEY, iv); const enc = Buffer.concat([c.update(plain, "utf8"), c.final()])
  return `${iv.toString("base64")}.${c.getAuthTag().toString("base64")}.${enc.toString("base64")}`
}
/** The key, or null when it cannot be opened (a changed TOOLS_KEY, a damaged value): never a crash. */
export function unseal(sealed: string): string | null {
  try { if (!KEY) return null; const [iv, tag, enc] = sealed.split("."); const d = createDecipheriv("aes-256-gcm", KEY, Buffer.from(iv, "base64")); d.setAuthTag(Buffer.from(tag, "base64")); return Buffer.concat([d.update(Buffer.from(enc, "base64")), d.final()]).toString("utf8") } catch { return null }
}

export type Field = { type: string; description: string }
/** waiting: drafted or changed, not usable until the person approves it; live: approved, agents may call it. */
export type ToolState = "waiting" | "live"
export type CustomTool = { id: string; name: string; description: string; url: string; method: string; fields: Record<string, Field>; required: string[]; secretName: string | null; hasSecret: boolean; version: number; testedAt: string | null; testResult: string | null; state: ToolState }
type Row = { id: string; name: string; description: string; url: string; method: string; fields: string; required: string; secret_name: string | null; secret_enc: string | null; version: number; history: string; tested_at: string | null; test_result: string | null; state: ToolState }
const toolOf = (r: Row): CustomTool => ({ id: r.id, name: r.name, description: r.description, url: r.url, method: r.method, fields: JSON.parse(r.fields), required: JSON.parse(r.required), secretName: r.secret_name, hasSecret: !!r.secret_enc, version: r.version, testedAt: r.tested_at, testResult: r.test_result, state: r.state })
const now = () => new Date().toISOString()
/** A tool name the AI can call: lowercase words joined by _, at most 40 characters. */
export const toolName = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "my_tool"

/** Fields from what Captain gives: a JSON object of field → description, or a sample object (its keys become the fields). */
export function fieldsFrom(raw: unknown): { fields: Record<string, Field>; required: string[] } | string {
  let v: unknown = raw
  if (raw === undefined || raw === null) return { fields: {}, required: [] }
  if (typeof raw === "string") { if (!raw.trim()) return { fields: {}, required: [] }; try { v = JSON.parse(raw) } catch { return "fields must be a JSON object: {\"name\": \"the lead's name\", \"email\": \"their email\"} or a sample of what to send" } }
  if (!v || typeof v !== "object" || Array.isArray(v)) return "fields must be a JSON object"
  const fields: Record<string, Field> = {}
  for (const [k, d] of Object.entries(v as Record<string, unknown>).slice(0, 25)) {
    const key = k.replace(/[^A-Za-z0-9_]/g, "_").slice(0, 60)
    if (!key) continue
    fields[key] = { type: typeof d === "number" ? "number" : typeof d === "boolean" ? "boolean" : "string", description: typeof d === "string" ? d.slice(0, 200) : `like ${JSON.stringify(d).slice(0, 80)}` }
  }
  return { fields, required: Object.keys(fields) }
}

/** Where a key may go: scheme, host and port together (https to http on the same host is a different place). */
const originOf = (url: string) => { try { return new URL(url).origin.toLowerCase() } catch { return "" } }
/** Drafts a tool, or a new version of the one with this name (the old kept in its history). Either way it waits for the
 *  person's approval before any agent can use it; a new address origin drops the key. Answers the tool, or why not. */
export function makeTool(b: { name?: unknown; description?: unknown; url?: unknown; method?: unknown; fields?: unknown; secret_header?: unknown }): CustomTool | string {
  const name = toolName(String(b.name ?? "")), description = String(b.description ?? "").trim().slice(0, 300), url = String(b.url ?? "").trim()
  const method = String(b.method ?? "POST").toUpperCase()
  if (!description) return "description is needed: what the tool does and when to use it, in one line"
  if (!["GET", "POST", "PUT", "PATCH"].includes(method)) return "method must be GET, POST, PUT or PATCH"
  const no = allowed(url)
  if (no) return no
  const f = fieldsFrom(b.fields)
  if (typeof f === "string") return f
  const secretName = String(b.secret_header ?? "").trim().slice(0, 60) || null
  if (secretName && !/^[A-Za-z0-9-]+$/.test(secretName)) return "secret_header must be a header name, like Authorization or X-Api-Key"
  const had = db.prepare("SELECT * FROM agents_tool WHERE name = ?").get(name) as Row | undefined
  if (had) {
    const history = [...JSON.parse(had.history), { version: had.version, url: had.url, method: had.method, fields: JSON.parse(had.fields), at: now() }].slice(-10)
    // a key belongs to the host it was given for: a new origin (scheme, host or port) never gets it (a prompt-injected Captain could otherwise re-point it)
    const keep = originOf(had.url) === originOf(url) && (secretName ?? had.secret_name) === had.secret_name
    db.prepare("UPDATE agents_tool SET description = ?, url = ?, method = ?, fields = ?, required = ?, secret_name = COALESCE(?, secret_name), secret_enc = ?, version = version + 1, history = ?, tested_at = NULL, test_result = NULL, updated_at = ? WHERE id = ?")
      .run(description, url, method, JSON.stringify(f.fields), JSON.stringify(f.required), secretName, keep ? had.secret_enc : null, JSON.stringify(history), now(), had.id)
    setState(had.id, "waiting", had.version + 1)
    return getTool(had.id)!
  }
  const id = `tool-${randomUUID().replace(/-/g, "").slice(0, 10)}`
  db.prepare("INSERT INTO agents_tool (id, name, description, url, method, fields, required, secret_name, version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)")
    .run(id, name, description, url, method, JSON.stringify(f.fields), JSON.stringify(f.required), secretName, now(), now())
  setState(id, "waiting", 1)
  return getTool(id)!
}
/** The person's approval (their tap on Needs you): only the version they saw goes live. */
export function approveTool(id: string, version: number) {
  const t = getTool(id)
  if (!t || t.version !== version) return false
  setState(id, "live", version)
  return true
}
/** The key, typed by the person on the tool's page (never through the AI). Setting it puts the tool back to waiting for approval. */
export function setKey(id: string, key: string): string | null {
  const t = getTool(id)
  if (!t) return "No such tool."
  if (!t.secretName) return "This tool takes no key."
  if (!canSeal()) return keysDown()
  db.prepare("UPDATE agents_tool SET secret_enc = ?, version = version + 1, updated_at = ? WHERE id = ?").run(seal(key.trim().slice(0, 4000)), now(), id)
  setState(id, "waiting", t.version + 1)
  return null
}
export const getTool = (idOrName: string) => { const r = db.prepare(`${SELECT} WHERE t.id = ? OR t.name = ?`).get(idOrName, idOrName) as Row | undefined; return r ? toolOf(r) : undefined }
export const allTools = () => (db.prepare(`${SELECT} ORDER BY t.name`).all() as Row[]).map(toolOf)
export const giveTool = (agent: string, tool: string) => db.prepare("INSERT OR IGNORE INTO agents_tool_use (agent, tool) VALUES (?, ?)").run(agent, tool).changes
export const takeTool = (agent: string, tool: string) => db.prepare("DELETE FROM agents_tool_use WHERE agent = ? AND tool = ?").run(agent, tool).changes
export const toolsOfAgent = (agent: string) => (db.prepare(`${SELECT} JOIN agents_tool_use u ON u.tool = t.id WHERE u.agent = ? AND s.state = 'live' ORDER BY t.name`).all(agent) as Row[]).map(toolOf)
export const agentsOfTool = (tool: string) => (db.prepare("SELECT agent FROM agents_tool_use WHERE tool = ?").all(tool) as { agent: string }[]).map(r => r.agent)
/** Removes a tool for good, and from every agent. */
export const removeTool = (id: string) => { db.prepare("DELETE FROM agents_tool_use WHERE tool = ?").run(id); db.prepare("DELETE FROM agents_tool_state WHERE tool = ?").run(id); return db.prepare("DELETE FROM agents_tool WHERE id = ?").run(id).changes }
export const forgetAgentTools = (agent: string) => db.prepare("DELETE FROM agents_tool_use WHERE agent = ?").run(agent)

/** One call to a custom tool: the fields as JSON (a GET as the query), the key added here, a public address only (checked at
 *  connect time), no redirects, the answer cut at 64 KB and the key masked in it. `approved`: the person's tap on a test card. */
export async function callTool(t: CustomTool, args: Record<string, unknown>, o: { send?: Send; approved?: boolean } = {}) {
  if (t.state !== "live" && !o.approved) return { ok: false, error: `${t.name} is waiting for the person's approval in Needs you.` }
  const send = o.send ?? request
  const no = allowed(t.url)
  if (no) return { ok: false, error: no }
  const sent: Record<string, unknown> = {}
  for (const k of Object.keys(t.fields)) if (args[k] !== undefined && args[k] !== "") sent[k] = args[k]
  const missing = t.required.filter(k => sent[k] === undefined)
  if (missing.length) return { ok: false, error: `Missing ${missing.join(", ")}. Give every field the tool asks for.` }
  const row = db.prepare("SELECT secret_enc FROM agents_tool WHERE id = ?").get(t.id) as { secret_enc: string | null } | undefined
  const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json, text/plain, */*", "user-agent": "50agents-custom-tool" }
  let secret = ""
  if (t.secretName && row?.secret_enc) {
    const k = unseal(row.secret_enc)
    if (k === null) return { ok: false, error: `${t.name}'s key could not be read. The person can add it again on the tool's page.` }
    secret = k; headers[t.secretName] = k
  } else if (t.secretName) return { ok: false, error: `${t.name} needs its key. The person adds it on the tool's page.` }
  const url = t.method === "GET" ? `${t.url}${t.url.includes("?") ? "&" : "?"}${new URLSearchParams(Object.entries(sent).map(([k, v]) => [k, String(v)]))}` : t.url
  let r: Awaited<ReturnType<Send>>
  try { r = await send(url, { method: t.method, headers, ...(t.method === "GET" ? {} : { body: JSON.stringify(sent) }), maxBytes: 65_536, timeoutMs: 30_000 }) }
  catch (err) { const e = err as { code?: string; message?: string }; return { ok: false, error: e.code === "EPRIVATE" ? "Only public web addresses can be reached." : `${t.name} could not be reached: ${String(e.message).slice(0, 120)}` } }
  // a service that echoes the request back never shows the key to the AI (or, through it, to anyone)
  const masked = (x: string) => secret ? x.split(secret).join("[key]").split(secret.replace(/^Bearer\s+/i, "")).join("[key]") : x
  const text = masked(r.body.toString("utf8").slice(0, 6000))
  let body: unknown = text
  try { body = JSON.parse(text) } catch { /* plain text */ }
  if (r.status >= 300 && r.status < 400) return { ok: false, status: r.status, error: `${t.name} answered with a redirect, which tools do not follow. Check its address.` }
  return r.status >= 200 && r.status < 300 ? { ok: true, status: r.status, answer: body } : { ok: false, status: r.status, error: `${t.name} answered ${r.status}`, answer: body }
}

/** The custom tools an agent was given, as AI tools on our server (each call comes back here; the secret never leaves it). */
export function customToolsFor(agent: string): AiTool[] {
  return toolsOfAgent(agent).map(t => ({
    name: t.name, description: `${t.description} (your own tool; it runs on its own)`, url: `${PUBLIC_URL}/hooks/agents/custom/${t.id}`, method: "POST",
    headers: { "x-50agents-hook": hookHeader() }, fields: t.fields as AiTool["fields"], requiredParams: t.required,
  }))
}
