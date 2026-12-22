// The bench's door to a running app: the same test login and calls scripts/smoke.ts makes (smoke.ts runs on import, so its
// 30 lines are repeated here, not imported). Hosted by default; `--base http://localhost:5321` for a local run (the screens port).
import path from "node:path"
import { createHmac } from "node:crypto"
import type { Smoke } from "@/features/types"

const root = path.resolve(import.meta.dirname, "../../..")
try { process.loadEnvFile(path.join(root, ".env")) } catch { /* no .env: a local run needs none */ }
const LIMIT_MS = 180_000
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))
export { wait }

export type Api = Smoke & { base: string; raw: (p: string, method?: string, body?: unknown) => Promise<{ status: number; json: () => any }> }
export async function connect(base: string): Promise<Api> {
  base = base.replace(/\/$/, "")
  let cookie = ""
  const go = async (p: string, method: string, body?: unknown, again = method === "GET") => {
    try { return await fetch(base + p, { method, redirect: "manual", signal: AbortSignal.timeout(LIMIT_MS), headers: { cookie, accept: "application/json", ...(body === undefined ? {} : { "content-type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body) }) }
    catch (e) { if (again) return go(p, method, body, false); throw new Error(`${method} ${p}: no answer (${(e as Error).message})`) }
  }
  const local = /^http:\/\/(127\.0\.0\.1|localhost)/.test(base)
  const key = createHmac("sha256", process.env.VIASOCKET_EMBED_SECRET ?? "").update("50agents:smoke").digest("base64url").slice(0, 32)
  const r = await fetch(`${base}/auth/test${process.env.SMOKE_WS ? `?ws=${encodeURIComponent(process.env.SMOKE_WS)}` : ""}`, { method: "POST", redirect: "manual", headers: { "x-50agents-smoke": key }, signal: AbortSignal.timeout(LIMIT_MS) })
    .catch(e => { throw new Error(`cannot reach ${base} (${(e as Error).message}); nothing was spent`) })
  cookie = (r.headers.get("set-cookie") ?? "").split(";")[0]
  if ((r.status !== 200 || !cookie) && !local) throw new Error(`the test login answered ${r.status} (is VIASOCKET_EMBED_SECRET in .env?)`)
  const raw = async (p: string, method = "GET", body?: unknown) => { const x = await go(`/api/${p.replace(/^\//, "")}`, method, body); const text = await x.text(); return { status: x.status, text, json: () => JSON.parse(text) } }
  const call = async <T>(p: string, method: string, body?: unknown): Promise<T> => { const x = await raw(p, method, body); if (x.status >= 400) throw new Error(`${method} /api/${p}: ${x.status} ${x.text.slice(0, 160)}`); return x.json() }
  const api: Api = {
    base, raw,
    get: p => call(p, "GET"), post: (p, body) => call(p, "POST", body ?? {}),
    ok: (c, what) => { if (!c) throw new Error(what) },
    hookHits: () => call("harness/hooks", "GET"),
    // one message to Captain in a fresh chat, hidden afterwards (as smoke's ask does; the thread id says whose it is)
    async ask(message, opts) {
      const id = `chief-bench-a14-${Date.now()}${Math.random().toString(36).slice(2, 6)}`
      await call("chief/send", "POST", { threadId: id, message, web: opts?.web ?? false })
      try {
        for (let i = 0; i < 60; i++) {
          await wait(4000)
          const h = await call<{ messages: { role: string; content: string }[] }>(`chief/threads/${id}`, "GET")
          const a = h.messages.find(m => m.role === "assistant")
          if (a) return a.content
        }
        throw new Error("Captain did not answer in 4 minutes")
      } finally { await call(`chief/threads/${id}/hide`, "POST", { hidden: true }).catch(() => {}) }
    },
  }
  return api
}
