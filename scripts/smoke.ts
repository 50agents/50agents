// The end-to-end check: every feature loaded, every screen answers, then every feature's journey against a
// running app, through the same calls the screens and viaSocket make. Run it after every deploy.
// Usage: npm run smoke            (the hosted app; signs in with the test login, a key made from VIASOCKET_EMBED_SECRET in .env)
//        SMOKE_WS=<id> npm run smoke   (the test login enters that workspace: only one owned by OPERATOR_EMAILS; ids from POST /auth/test?list=1)
//        npm run smoke -- http://localhost:5301   (a local `npm run dev`: the screens port, PORT+1, which also passes /api on; Vite listens on localhost)
import fs from "node:fs"
import { createHmac } from "node:crypto"
import path from "node:path"
import { pathToFileURL } from "node:url"
import type { Smoke, SmokeJourney } from "../src/features/types"

const root = path.resolve(import.meta.dirname, "..")
try { process.loadEnvFile(path.join(root, ".env")) } catch { /* no .env: local runs need none */ }
const base = (process.argv[2] ?? process.env.PUBLIC_URL ?? "http://localhost:5300").replace(/\/$/, "")
let cookie = ""

// Every request has a time limit, and a read or a sign-in is tried once more: on 13 Nov a reused connection that was dropped
// on the way hung a request for 26 minutes (ETIMEDOUT), while the app answered fresh requests in under half a second.
const LIMIT_MS = 180_000
async function go(url: string, init: RequestInit, again: boolean): Promise<Response> {
  try { return await fetch(url, { ...init, signal: AbortSignal.timeout(LIMIT_MS) }) }
  catch (e) { if (!again) throw new Error(`${init.method ?? "GET"} ${url.replace(base, "")}: no answer (${(e as Error).message})`); return go(url, init, false) }
}
async function call(p: string, method = "GET", body?: unknown, accept = "application/json") {
  const r = await go(base + p, { method, redirect: "manual", headers: { cookie, accept, ...(body === undefined ? {} : { "content-type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body) }, method === "GET")
  const text = await r.text()
  return { status: r.status, text, json: () => JSON.parse(text) }
}
async function api<T>(p: string, method = "GET", body?: unknown): Promise<T> {
  const r = await call(`/api/${p.replace(/^\//, "")}`, method, body)
  if (r.status >= 400) throw new Error(`${method} /api/${p}: ${r.status} ${r.text.slice(0, 120)}`)
  return r.json()
}

const t: Smoke = {
  get: p => api(p),
  post: (p, body) => api(p, "POST", body ?? {}),
  ok: (c, what) => { if (!c) throw new Error(what) },
  hookHits: () => api("harness/hooks"),
  async ask(message, opts) {
    const id = `chief-smoke${Date.now()}${Math.random().toString(36).slice(2, 6)}`
    await api("chief/send", "POST", { threadId: id, message, web: opts?.web ?? false })
    try {
      for (let i = 0; i < 45; i++) {
        await new Promise(r => setTimeout(r, 4000))
        const h = await api<{ messages: { role: string; content: string }[] }>(`chief/threads/${id}`)
        const a = h.messages.find(m => m.role === "assistant")
        if (a) return a.content
      }
      throw new Error("Chief did not answer in 3 minutes")
    } finally { await api(`chief/threads/${id}/hide`, "POST", { hidden: true }).catch(() => {}) }
  },
}

const results: { name: string; ok: boolean; ms: number; error?: string }[] = []
async function check(name: string, run: () => Promise<void>) {
  const start = Date.now()
  try { await run(); results.push({ name, ok: true, ms: Date.now() - start }) }
  catch (err) { results.push({ name, ok: false, ms: Date.now() - start, error: (err as Error).message }) }
  const r = results.at(-1)!
  console.log(`${r.ok ? "PASS" : "FAIL"}  ${name}  (${(r.ms / 1000).toFixed(1)} s)${r.error ? `\n      ${r.error}` : ""}`)
}


// The check leaves nothing behind: it runs in a real workspace (new space), so after each feature's journeys, pass
// or fail, everything carrying its marker is removed through the same routes the screens use, and the last step fails if
// anything is still there. The marker: agents, apps and automations named "Smoke …"; its chats (chief-smoke…) and what
// they opened in Needs you; memory items saying "Smoke test" (or the memory journey's mascot); tasks made in its chats or by
// its agents (Tasks' check-only routes). Activity receipts stay: they are the record of what ran.
const MARKED_NAME = /^Smoke /i
const MARKED_TEXT = /smoke test|zorblat/i
type Left = { agents: { id: string; name: string }[]; needs: { id: string; title: string }[]; memory: { id: string; text: string }[]; chats: string[]; tasks: number | null }
async function leftovers(): Promise<Left> {
  const agents = (await api<{ agents: { id: string; name: string; app?: string | null }[] }>("agents?all=1")).agents
  const smokeAgents = new Set(agents.filter(a => MARKED_NAME.test(a.name)).map(a => a.name))
  type Need = { id: string; status: string; title: string; chat?: string | null; by?: { name?: string } | null; fields?: { value?: string }[] }
  const needs = (await api<Need[]>("needs")).filter(n => n.status === "open" && (n.chat?.startsWith("chief-smoke") || MARKED_NAME.test(n.by?.name ?? "")
    || smokeAgents.has(n.by?.name ?? "") || MARKED_TEXT.test(n.title) || (n.fields ?? []).some(f => /\bsmoke-\d{6,}/.test(f.value ?? ""))))
  type Item = { id: string; text: string; title: string | null }
  const m = await api<{ facts: Item[]; docs: Item[]; forgotten: Item[] }>("memory")
  const memory = [...m.facts, ...m.docs, ...m.forgotten].filter(i => MARKED_TEXT.test(`${i.text} ${i.title ?? ""}`))
  const chats = (await api<{ id: string }[]>("chief/threads")).map(c => c.id).filter(id => id.startsWith("chief-smoke"))
  const tasks = await api<{ n: number }>("tasks/test/left").then(r => r.n, () => null) // null: not the check's login (a local run)
  return { agents: agents.filter(a => MARKED_NAME.test(a.name) && !a.app), needs, memory: memory.map(i => ({ id: i.id, text: i.text })), chats, tasks }
}
const told = (l: Left) => [
  ...l.agents.map(a => `agent "${a.name}"`), ...l.needs.map(n => `Needs you "${n.title}"`), ...l.memory.map(i => `memory "${i.text.slice(0, 60)}"`),
  ...l.chats.map(c => `chat ${c}`), ...(l.tasks ? [`${l.tasks} task(s)`] : []),
]
/** Removes everything marked; says what it had to remove. Needs you first (dismissed: the owner does nothing), then agents
 *  (an app takes its crew), memory for good, chats hidden, tasks deleted last (a dismissed item settles its task). */
async function sweep(): Promise<string[]> {
  const l = await leftovers()
  for (const n of l.needs) await api(`needs/${n.id}/dismiss`, "POST", {}).catch(() => {})
  // what a journey kept on purpose (SMOKE_KEEP, its id in globalThis.smokeKept) stays, so its run log can be read
  const kept = (globalThis as { smokeKept?: Set<string> }).smokeKept ?? new Set<string>()
  l.agents = l.agents.filter(a => !kept.has(a.id))
  for (const a of l.agents) await api(`agents/${a.id}/delete`, "POST", {}).catch(() => {})
  for (const i of l.memory) await api("memory/delete", "POST", { id: i.id }).catch(() => {})
  for (const c of l.chats) await api(`chief/threads/${c}/hide`, "POST", { hidden: true }).catch(() => {})
  if (l.tasks) await api("tasks/test/sweep", "POST", {}).catch(() => {})
  return told(l)
}

const featDir = path.join(root, "src/features")
const features = fs.readdirSync(featDir, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name).sort()

// Sign-in: the test login gives a 1-hour session in the workspace the check runs in. A local run without AUTH_LOCAL is open anyway.
// Signed in again before every journey, so one slow journey never signs the rest out (13 Nov: a 68-minute journey did).
const signIn = async () => {
  const local = /^http:\/\/(127\.0\.0\.1|localhost)/.test(base)
  const key = createHmac("sha256", process.env.VIASOCKET_EMBED_SECRET ?? "").update("50agents:smoke").digest("base64url").slice(0, 32)
  const r = await go(`${base}/auth/test${process.env.SMOKE_WS ? `?ws=${encodeURIComponent(process.env.SMOKE_WS)}` : ""}`, { method: "POST", redirect: "manual", headers: { "x-50agents-smoke": key } }, true)
  cookie = (r.headers.get("set-cookie") ?? "").split(";")[0]
  if ((r.status !== 200 || !cookie) && !local) { console.log(`FAIL  sign in: test login answered ${r.status} (is VIASOCKET_EMBED_SECRET in .env?)`); process.exit(1) }
}
await signIn()
console.log(`End-to-end check against ${base}\n`)

await check("health: every feature loaded, no clashes", async () => {
  const h = await (await call("/api/health")).json()
  t.ok(h.ok && h.viasocket, "the app or its viaSocket keys are not ready")
  t.ok(!h.failed?.length, `features that failed to load: ${h.failed?.join(", ")}`)
  const servers = features.filter(f => fs.existsSync(path.join(featDir, f, "server.ts")))
  const missing = servers.filter(f => !h.features.includes(f))
  t.ok(!missing.length, `not loaded on this app: ${missing.join(", ")} (is it deployed?)`)
  t.ok(!h.warnings?.length, `warnings: ${h.warnings?.join("; ")}`)
})

await check("every screen opens", async () => {
  const paths = features.flatMap(f => {
    const c = path.join(featDir, f, "client.tsx")
    return fs.existsSync(c) ? [...fs.readFileSync(c, "utf8").matchAll(/path:\s*"(\/[^":]*)"/g)].map(m => m[1]) : []
  })
  for (const p of new Set(paths)) {
    const r = await call(p, "GET", undefined, "text/html") // a dev run's screen server answers pages only to page requests
    t.ok(r.status === 200 && r.text.includes('id="root"'), `${p} answered ${r.status}${r.status === 404 ? " (a local run: point the check at the screens port, PORT+1, or run npm run build first)" : ""}`)
  }
})

// SMOKE_ONLY=chief,needs runs only those features' journeys (health and screens always run). Each Captain journey spends
// real credits in the test workspace, so a ship checks only what it changed ("be controlled on the checks").
const only = (process.env.SMOKE_ONLY ?? "").split(",").map(s => s.trim()).filter(Boolean)
if (only.length) console.log(`Journeys only for: ${only.join(", ")}\n`)
for (const f of features) {
  if (only.length && !only.includes(f)) continue
  const file = path.join(featDir, f, "smoke.ts")
  if (!fs.existsSync(file)) continue
  const journeys: SmokeJourney[] = (await import(pathToFileURL(file).href)).default
  // Each journey gets 12 minutes at most: a hung one fails with that reason and the rest still run.
  for (const j of journeys) { await signIn(); await check(`${f}: ${j.name}`, () => Promise.race([j.run(t), new Promise<never>((_, no) => setTimeout(() => no(new Error("took over 12 minutes")), 12 * 60_000).unref())])) }
  // pass or fail, nothing it made stays (a journey's own cleanup comes first; this catches what a failure skipped)
  await signIn()
  const swept = await sweep().catch(err => [`the sweep failed: ${(err as Error).message}`])
  if (swept.length) console.log(`      cleaned up after ${f}: ${swept.join("; ")}`)
}

await signIn()
await check("nothing the check made is left in the workspace", async () => {
  const left = told(await leftovers())
  t.ok(!left.length, `still here: ${left.join("; ")}`)
})

const failed = results.filter(r => !r.ok)
console.log(`\n${results.length - failed.length} of ${results.length} passed${failed.length ? `. FAILED: ${failed.map(r => r.name).join("; ")}` : "."}`)
process.exit(failed.length ? 1 : 0)
