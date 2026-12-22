// A first-party path to PostHog (/ingest/*): ad blockers and browsers drop calls to posthog.com, so the browser talks to
// this app and the app forwards. Mounted by src/server/index.ts before sign-in (it must work for people not yet signed in).
// Safe by construction: two fixed targets, the path can only pick a file on them, and only a short list of request headers
// goes out, so the app's own cookie, Authorization and x-50agents-* headers never reach PostHog and Set-Cookie never comes back.
import { Hono } from "hono"

export const INGEST_HOST = "https://us.i.posthog.com"
export const ASSETS_HOST = "https://us-assets.i.posthog.com"
export const MAX_BODY = 1024 * 1024
export const TIMEOUT_MS = 10_000

const PATH_OK = /^[A-Za-z0-9_\-./]*$/
/** Where `/ingest/<rest>` goes: `static/*` to the assets host, everything else to the ingest host. Null for anything else
 *  (odd characters, `..`, `//`, an encoded slash or dot): a path can never pick a host. `search` is passed through whole. */
export function ingestTarget(pathname: string, search = ""): URL | null {
  if (!pathname.startsWith("/ingest/") && pathname !== "/ingest") return null
  const rest = pathname.slice("/ingest".length).replace(/^\//, "")
  if (!PATH_OK.test(rest) || rest.split("/").some((s, i, a) => s === "." || s === ".." || (s === "" && i < a.length - 1))) return null
  const isStatic = rest === "static" || rest.startsWith("static/")
  const base = isStatic ? ASSETS_HOST : INGEST_HOST
  const u = new URL(`${base}/${rest}`)
  if (u.origin !== base) return null
  u.search = search.startsWith("?") ? search : ""
  return u
}

// Only these go out (an allow-list: cookie, authorization and our own headers can never be on it).
const FORWARD = ["content-type", "content-encoding", "accept", "accept-language", "user-agent", "x-forwarded-for"]
export function forwardHeaders(h: Headers): Headers {
  const out = new Headers()
  for (const k of FORWARD) { const v = h.get(k); if (v) out.set(k, v) }
  return out
}
const BACK = ["content-type", "cache-control", "etag", "vary"]

async function readCapped(req: Request): Promise<Buffer | null> {
  const len = Number(req.headers.get("content-length") ?? 0)
  if (len > MAX_BODY) return null
  if (!req.body) return Buffer.alloc(0)
  const reader = req.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > MAX_BODY) { void reader.cancel().catch(() => {}); return null }
    chunks.push(value)
  }
  return Buffer.concat(chunks)
}

/** The route, with the fetch it uses injectable for tests. A failure is a quiet 502; nothing here throws into the server. */
export function makeIngest(doFetch: typeof fetch = fetch) {
  return new Hono().all("/*", async c => {
    const m = c.req.method
    if (m !== "GET" && m !== "POST" && m !== "OPTIONS" && m !== "HEAD") return c.body(null, 405)
    const url = new URL(c.req.url)
    const target = ingestTarget(url.pathname, url.search)
    if (!target) return c.body(null, 404)
    try {
      const body = m === "POST" ? await readCapped(c.req.raw) : undefined
      if (body === null) return c.body(null, 413)
      const r = await doFetch(target, { method: m, headers: forwardHeaders(c.req.raw.headers), body: body && body.byteLength ? new Blob([new Uint8Array(body)]) : undefined, redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS) })
      const headers = new Headers()
      for (const k of BACK) { const v = r.headers.get(k); if (v) headers.set(k, v) }
      return new Response(m === "HEAD" ? null : r.body, { status: r.status, headers })
    } catch {
      return c.body(null, 502)
    }
  })
}
export const ingest = makeIngest()
