// Outbound calls for custom tools (H5), safe by construction (security review, 21 Nov):
// - every address is checked where the connection is made (the lookup handed to http/https), so a name that resolves to a
//   public address for a check and a private one for the fetch (DNS rebinding) never connects;
// - private, loopback, link-local, carrier, benchmark, documentation, multicast and every IPv4-in-IPv6 form are refused
//   (net.BlockList, which compares IPv6 in its canonical form, so ::ffff:7f00:1 and 0:0:0:0:0:ffff:127.0.0.1 are both caught);
// - the body is read as a stream and cut at a byte limit, never downloaded whole first.
import { BlockList, isIP } from "node:net"
import { lookup as dnsLookup, type LookupAddress } from "node:dns"
import http from "node:http"
import https from "node:https"

// two lists: Node's BlockList matches an IPv4 address against IPv4-mapped IPv6 rules, so one list with ::ffff:0:0/96 in it
// would refuse every IPv4 address
const V4 = new BlockList(), V6 = new BlockList()
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4]] as const) V4.addSubnet(net, bits, "ipv4")
for (const [net, bits] of [["::", 96], ["::ffff:0:0", 96], ["64:ff9b::", 96], ["64:ff9b:1::", 48], ["100::", 64], ["2001::", 32], ["2001:db8::", 32], ["2002::", 16],
  ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8]] as const) V6.addSubnet(net, bits, "ipv6")
V6.addAddress("::1", "ipv6")

/** True for any address that is not plainly on the public internet (an unparsable one counts as private). */
export function isPrivate(ip: string): boolean {
  const a = ip.replace(/^\[|\]$/g, "").split("%")[0]
  const v = isIP(a)
  if (!v) return true
  return v === 4 ? V4.check(a, "ipv4") : V6.check(a, "ipv6")
}

/** The lookup http/https use to connect: it resolves the name and refuses the connection if any address is private. */
export function safeLookup(resolve: typeof dnsLookup = dnsLookup, only?: 4 | 6) {
  return (hostname: string, options: { all?: boolean; family?: number } | number, cb: (err: Error | null, address?: string | LookupAddress[], family?: number) => void) => {
    resolve(hostname, { all: true }, (err, addrs) => {
      if (err) return cb(err)
      // IPv4 first (29 Nov, live: news.ycombinator.com has both, and from the hosted server every IPv6 try failed): with one
      // address asked for (autoSelectFamily off, below) the IPv4 one is the one connected to
      const list = [...(addrs as LookupAddress[])].sort((a, b) => (a.family === 4 ? 0 : 1) - (b.family === 4 ? 0 : 1))
      if (!list.length || list.some(x => isPrivate(x.address))) return cb(Object.assign(new Error("Only public web addresses can be reached."), { code: "EPRIVATE" }))
      // the other family, tried once when the first could not connect (review, 29 Nov: with the race off, a host whose IPv4
      // is broken but IPv6 works would fail); every address was checked above, whichever is used
      if (only) {
        const of = list.filter(x => x.family === only)
        if (!of.length) return cb(Object.assign(new Error(`no IPv${only} address`), { code: "ENOFAMILY" }))
        if (typeof options === "object" && options?.all) return cb(null, of)
        return cb(null, of[0].address, of[0].family)
      }
      if (typeof options === "object" && options?.all) return cb(null, list)
      cb(null, list[0].address, list[0].family)
    })
  }
}

export type Reply = { status: number; headers: http.IncomingHttpHeaders; body: Buffer; cut: boolean }
/** One request: no redirect followed (the caller decides), the address checked at connect time, the body cut at `maxBytes`. */
/** Codes that mean no connection was made, so nothing was sent: the other address family may be tried once. */
const NO_CONNECTION = new Set(["ETIMEDOUT", "ECONNREFUSED", "ENETUNREACH", "EHOSTUNREACH", "EADDRNOTAVAIL", "ENETDOWN", "EHOSTDOWN"])
type Opts = { method?: string; headers?: Record<string, string>; body?: string; maxBytes: number; timeoutMs: number; lookup?: ReturnType<typeof safeLookup>; resolve?: typeof dnsLookup }
export async function request(url: string, o: Opts): Promise<Reply> {
  if (o.lookup) return once(url, o)
  const t0 = Date.now()
  try { return await once(url, { ...o, lookup: safeLookup(o.resolve, 4) }) }
  catch (err) {
    const code = (err as { code?: string }).code ?? ""
    const left = o.timeoutMs - (Date.now() - t0)
    // only when no connection was made (nothing sent), with time left, and only through the same checked lookup
    if (code !== "ENOFAMILY" && !NO_CONNECTION.has(code)) throw err
    if (left < 1000 && code !== "ENOFAMILY") throw err
    try { return await once(url, { ...o, timeoutMs: code === "ENOFAMILY" ? o.timeoutMs : left, lookup: safeLookup(o.resolve, 6) }) }
    catch (second) { if ((second as { code?: string }).code === "ENOFAMILY") throw code === "ENOFAMILY" ? second : err; throw second }
  }
}
function once(url: string, o: Opts): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const u = new URL(url)
    const host = u.hostname.replace(/^\[|\]$/g, "")
    if (isIP(host) && isPrivate(host)) return reject(Object.assign(new Error("Only public web addresses can be reached."), { code: "EPRIVATE" }))
    const lib = u.protocol === "https:" ? https : http
    // autoSelectFamily off (29 Nov, live): Node's default races every address with a 250 ms try each, and on the hosted
    // server every try failed, so the read threw an AggregateError whose message is empty; one address, IPv4 first, the whole
    // timeout for it
    const req = lib.request(u, { method: o.method ?? "GET", headers: o.headers, lookup: (o.lookup ?? safeLookup()) as never, timeout: o.timeoutMs, autoSelectFamily: false } as https.RequestOptions, res => {
      const chunks: Buffer[] = []
      let size = 0, cut = false
      res.on("data", (c: Buffer) => {
        if (cut) return
        if (size + c.length > o.maxBytes) { chunks.push(c.subarray(0, o.maxBytes - size)); size = o.maxBytes; cut = true; res.destroy(); finish(); return }
        chunks.push(c); size += c.length
      })
      let done = false
      const finish = () => { if (done) return; done = true; resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks), cut }) }
      res.on("end", finish)
      res.on("close", finish)
      res.on("error", err => { if (!done) { done = true; cut ? finish() : reject(err) } })
    })
    req.on("timeout", () => req.destroy(new Error("it took too long")))
    // the socket timeout only fires when the line goes quiet: a slow trickle is cut by an overall deadline too
    const deadline = setTimeout(() => req.destroy(new Error("it took too long")), o.timeoutMs)
    deadline.unref?.()
    req.on("close", () => clearTimeout(deadline))
    req.on("error", err => reject(netError(err)))
    if (o.body !== undefined) req.write(o.body)
    req.end()
  })
}

/** Whether a URL may be called at all: http or https, a normal port, no sign-in in it, not a local name or a private address
 *  written out. The real address check happens at connect time (above), so a name that turns private is refused there too. */
export function allowed(raw: string): string | null {
  let u: URL
  try { u = new URL(raw) } catch { return "That is not a web address. Give the full address, starting https://" }
  if (u.protocol !== "https:" && u.protocol !== "http:") return "Only http and https addresses can be called."
  if (u.port && u.port !== "80" && u.port !== "443") return "Only addresses on the normal web ports can be called."
  if (u.username || u.password) return "Addresses with a sign-in in them cannot be called."
  const host = u.hostname.replace(/^\[|\]$/g, "")
  if (/^(localhost|.*\.localhost|.*\.local|.*\.internal)$/i.test(host)) return "Only public web addresses can be called."
  if (isIP(host) && isPrivate(host)) return "Only public web addresses can be called."
  return null
}
/** How a request is made: the safe one (request above), or a stand-in in tests. */
export type Send = (url: string, o: { method?: string; headers?: Record<string, string>; body?: string; maxBytes: number; timeoutMs: number }) => Promise<Reply>

/** Why a connection failed, in a few words that are never empty: an AggregateError (every address tried) has no message of
 *  its own, so its first inner error's code or message is used (29 Nov: a live read failed with an empty reason). */
export function netWords(err: unknown): string {
  const e = err as { code?: string; message?: string; errors?: unknown[] } | null
  const inner = Array.isArray(e?.errors) && e!.errors.length ? e!.errors[0] as { code?: string; message?: string } : null
  const code = e?.code || inner?.code
  const msg = (e?.message || inner?.message || "").replace(/\s+/g, " ").trim()
  return (code ? (msg && !msg.includes(code) ? `${code}: ${msg}` : msg || code) : msg || "no answer").slice(0, 160)
}
/** The same error with a message that says something. */
export function netError(err: unknown): Error {
  const e = err as Error & { code?: string }
  if (e?.message && e.message.trim()) return e
  return Object.assign(new Error(netWords(err)), { code: e?.code ?? (e as { errors?: { code?: string }[] })?.errors?.[0]?.code })
}
