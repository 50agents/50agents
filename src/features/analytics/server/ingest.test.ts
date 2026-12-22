// The first-party PostHog path: two fixed targets, nothing of ours forwarded, nothing of PostHog's cookies back.
import { test } from "node:test"
import assert from "node:assert/strict"
import { ASSETS_HOST, INGEST_HOST, ingestTarget, makeIngest, MAX_BODY } from "./ingest"

type Call = { url: string; init: RequestInit }
function fake(reply: () => Response | Promise<Response> = () => new Response("{}", { status: 200, headers: { "content-type": "application/json", "set-cookie": "ph=1; Path=/" } })) {
  const calls: Call[] = []
  const f = (async (url: URL | string, init: RequestInit) => { calls.push({ url: String(url), init }); return reply() }) as unknown as typeof fetch
  return { app: makeIngest(f), calls }
}
// the real mount is app.route("/ingest", ingest): the same shape here
import { Hono } from "hono"
const mount = (inner: Hono) => new Hono().route("/ingest", inner)

test("a forwarded request drops Cookie, Authorization and our own headers, keeps method, query and body, and sets no Host of ours", async () => {
  const { app, calls } = fake()
  const r = await mount(app).request("/ingest/e/?ip=1&ver=1.2", {
    method: "POST", body: '{"event":"x"}',
    headers: { cookie: "s=SESSION", authorization: "Bearer k", "x-50agents-smoke": "k", "x-50agents-hook": "h", host: "evil.test", "content-type": "application/json", "x-forwarded-for": "1.2.3.4" },
  })
  assert.equal(r.status, 200)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, `${INGEST_HOST}/e/?ip=1&ver=1.2`)
  assert.equal(calls[0].init.method, "POST")
  const h = new Headers(calls[0].init.headers)
  for (const k of ["cookie", "authorization", "x-50agents-smoke", "x-50agents-hook", "host"]) assert.equal(h.get(k), null, k)
  assert.equal(h.get("content-type"), "application/json")
  assert.equal(h.get("x-forwarded-for"), "1.2.3.4")
  assert.equal(await (calls[0].init.body as Blob).text(), '{"event":"x"}')
  assert.equal(r.headers.get("set-cookie"), null, "Set-Cookie is never sent back")
})

test("static paths go to the assets host, every other path to the ingest host", () => {
  assert.equal(ingestTarget("/ingest/static/array.js", "?v=1")?.href, `${ASSETS_HOST}/static/array.js?v=1`)
  assert.equal(ingestTarget("/ingest/static/")?.origin, ASSETS_HOST)
  assert.equal(ingestTarget("/ingest/i/v0/e/")?.href, `${INGEST_HOST}/i/v0/e/`)
  assert.equal(ingestTarget("/ingest/flags/", "?v=2")?.href, `${INGEST_HOST}/flags/?v=2`)
  assert.equal(ingestTarget("/ingest/staticfoo")?.origin, INGEST_HOST, "only static/ is the assets host")
})

test("a path can never reach another host or climb out", async () => {
  for (const p of ["/ingest/..", "/ingest/../admin", "/ingest/static/../../x", "/ingest//evil.test/x", "/ingest/https://evil.test/", "/ingest/%2e%2e/x", "/ingest/%2fevil.test", "/ingest/a%5cb", "/ingest/@evil.test/", "/ingest/a:b", "/ingest/a\\b", "/ingestx/e", "/other"]) {
    assert.equal(ingestTarget(p), null, p)
  }
  const { app, calls } = fake()
  for (const p of ["/ingest/../x", "/ingest//evil.test", "/ingest/%2e%2e/%2e%2e/x", "/ingest/@evil.test/x"]) assert.equal((await mount(app).request(p)).status, 404, p)
  assert.equal(calls.length, 0, "nothing was forwarded")
  for (const [path] of [["/ingest/e/"], ["/ingest/static/x.js"]]) {
    await mount(app).request(`${path}?next=https://evil.test`)
  }
  for (const c of calls) assert.ok(c.url.startsWith(`${INGEST_HOST}/`) || c.url.startsWith(`${ASSETS_HOST}/`), c.url)
})

test("a body over 1 MB is refused, an upstream failure or timeout is a quiet 502, never a throw", async () => {
  const big = fake()
  assert.equal((await mount(big.app).request("/ingest/e/", { method: "POST", body: new Uint8Array(MAX_BODY + 1) })).status, 413)
  assert.equal(big.calls.length, 0)
  const bad = fake(() => { throw new Error("boom") })
  assert.equal((await mount(bad.app).request("/ingest/e/", { method: "POST", body: "x" })).status, 502)
  const slow = fake(() => Promise.reject(new DOMException("timed out", "TimeoutError")))
  assert.equal((await mount(slow.app).request("/ingest/e/")).status, 502)
  assert.ok(fake().calls.length === 0)
  const ok = fake()
  await mount(ok.app).request("/ingest/e/", { method: "POST", body: "x" })
  assert.ok((ok.calls[0].init.signal as AbortSignal) instanceof AbortSignal, "a timeout is set")
  assert.equal(ok.calls[0].init.redirect, "manual")
})

test("robots.txt still disallows /ingest", async () => {
  const { auth } = await import("@/server/auth")
  const t = await (await auth.request("/robots.txt")).text()
  assert.match(t, /Disallow: \/\n/)
  assert.doesNotMatch(t, /Allow: \/ingest/)
})
