// Test guard: `npm test` must never make a real outbound network call. Loaded into every test file's process by the
// `test` script (`--import ./src/test-guard.ts`). A call to any host but this computer throws an Error naming the host and
// is also printed to stderr, so it shows even when the caller swallows the error. Tests stub their viaSocket seams instead.
// The tests were written for the hosted app's zone; a copy's own default (UTC) is set with WORKSPACE_TZ.
process.env.WORKSPACE_TZ ||= "Asia/Kolkata"
// Tests never use real viaSocket keys: these stand-ins are set before .env is read (it never overrides a set value), so
// the hook and test-login signatures can be checked on any machine, and a real key in .env never reaches a test.
process.env.VIASOCKET_ORG_ID ||= "test-org"
process.env.VIASOCKET_PROJECT_ID ||= "test-project"
process.env.VIASOCKET_EMBED_SECRET ||= "test-secret-not-real"
import http from "node:http"
import https from "node:https"
import net from "node:net"
import tls from "node:tls"

const LOCAL = new Set(["localhost", "127.0.0.1", "::1", "[::1]", "0.0.0.0", ""])
// A name ending .localhost or .test (RFC 6761) can never resolve on the internet; tests point such names at a local server
// with a stand-in lookup (harness/net.test.ts: trickle.test).
const isLocal = (host: string) => { const h = host.toLowerCase(); return LOCAL.has(h) || h.endsWith(".localhost") || h.endsWith(".test") }

export function blocked(host: string, how: string): Error {
  const message = `test-guard: real network call to ${host} blocked (${how}). Real network calls are not allowed in tests: stub the seam.`
  process.stderr.write(message + "\n" + (new Error().stack ?? "").split("\n").slice(2, 9).join("\n") + "\n")
  return new Error(message)
}

const hostOfUrl = (u: string) => { try { return new URL(u).hostname } catch { return "" } }

const realFetch = globalThis.fetch
globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : (input as Request).url
  const host = hostOfUrl(url)
  if (!isLocal(host)) throw blocked(host || url, "fetch")
  return realFetch(input, init)
}) as typeof fetch

function optsHost(args: unknown[]): string {
  const first = args[0]
  if (typeof first === "string") return hostOfUrl(first)
  if (first instanceof URL) return first.hostname
  const o = (first ?? {}) as { hostname?: string; host?: string }
  return String(o.hostname ?? o.host ?? "localhost").replace(/:\d+$/, "")
}
for (const mod of [http, https] as const) {
  for (const name of ["request", "get"] as const) {
    const real = mod[name] as (...a: unknown[]) => unknown
    ;(mod as unknown as Record<string, unknown>)[name] = (...args: unknown[]) => {
      const host = optsHost(args)
      if (!isLocal(host)) throw blocked(host, `${mod === http ? "http" : "https"}.${name}`)
      return real.apply(mod, args)
    }
  }
}
function connHost(args: unknown[]): string {
  const first = args[0]
  if (typeof first === "object" && first !== null) {
    const o = first as { host?: string; hostname?: string; path?: string; port?: number }
    if (o.path && !o.host) return "localhost"
    return String(o.host ?? o.hostname ?? "localhost")
  }
  if (typeof first === "number" || (typeof first === "string" && /^\d+$/.test(first))) return typeof args[1] === "string" ? args[1] : "localhost"
  return "localhost" // a unix socket path
}
for (const [mod, name] of [[net, "connect"], [net, "createConnection"], [tls, "connect"]] as const) {
  const real = (mod as unknown as Record<string, (...a: unknown[]) => unknown>)[name]
  ;(mod as unknown as Record<string, unknown>)[name] = (...args: unknown[]) => {
    const host = connHost(args)
    if (!isLocal(host)) throw blocked(host, `${name === "connect" && mod === tls ? "tls" : "net"}.${name}`)
    return real.apply(mod, args)
  }
}
