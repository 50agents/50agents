// The safe outbound calls (security review, 21 Nov): every private form refused, also IPv4 inside IPv6 and at connect time.
import { test } from "node:test"
import assert from "node:assert/strict"
import { isPrivate, safeLookup } from "./net"

test("private, special and IPv4-in-IPv6 addresses are all refused; public ones pass", () => {
  for (const ip of ["127.0.0.1", "10.0.0.1", "172.16.5.4", "192.168.0.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "198.18.0.1", "192.0.0.8", "224.0.0.1",
    "::1", "::", "::ffff:127.0.0.1", "::ffff:7f00:1", "[::ffff:7f00:1]", "::ffff:a9fe:a9fe", "0:0:0:0:0:ffff:7f00:1", "::7f00:1", "64:ff9b::7f00:1", "2002:7f00:1::", "fec0::1", "fd00::1", "fe80::1", "2001:db8::1", "ff02::1", "nonsense"])
    assert.equal(isPrivate(ip), true, ip)
  for (const ip of ["93.184.216.34", "8.8.8.8", "2606:4700:4700::1111", "2a00:1450:4001:80b::200e"]) assert.equal(isPrivate(ip), false, ip)
})

test("the connect-time lookup refuses a name that resolves to any private address (DNS rebinding)", async () => {
  const fake = (addrs: string[]) => ((_h: string, _o: unknown, cb: (e: Error | null, a: { address: string; family: number }[]) => void) => cb(null, addrs.map(a => ({ address: a, family: a.includes(":") ? 6 : 4 })))) as never
  const run = (addrs: string[], all = false) => new Promise<{ err: Error | null; addr: unknown }>(r => safeLookup(fake(addrs))("x.example", { all }, (err, addr) => r({ err, addr })))
  assert.equal((await run(["93.184.216.34"])).addr, "93.184.216.34")
  assert.match(String((await run(["93.184.216.34", "127.0.0.1"])).err?.message), /public/)
  assert.match(String((await run(["::ffff:a9fe:a9fe"])).err?.message), /public/)
  assert.deepEqual((await run(["8.8.8.8"], true)).addr, [{ address: "8.8.8.8", family: 4 }])
})

test("a slow trickle is cut by the overall deadline, not only a quiet line", async () => {
  const http = await import("node:http")
  const { request } = await import("./net")
  const server = http.createServer((_q, res) => { res.writeHead(200); const t = setInterval(() => res.write("x"), 50); res.on("close", () => clearInterval(t)) })
  await new Promise<void>(r => server.listen(0, "127.0.0.1", () => r()))
  const port = (server.address() as { port: number }).port
  const ok = (_h: string, o: { all?: boolean }, cb: (e: Error | null, a: unknown, f?: number) => void) => o?.all ? cb(null, [{ address: "127.0.0.1", family: 4 }]) : cb(null, "127.0.0.1", 4)
  const t0 = Date.now()
  // a name (so no written-out private address), resolved to the test server by a stand-in lookup
  await assert.rejects(request(`http://trickle.test:${port}/`, { maxBytes: 1_000_000, timeoutMs: 400, lookup: ok as never }), /too long/)
  assert.ok(Date.now() - t0 < 2000)
  server.closeAllConnections(); server.close()
})

test("what may be called: http(s), normal ports, no sign-in, not a local name or a private address written out", async () => {
  const { allowed } = await import("./net")
  assert.equal(allowed("https://example.com/x"), null)
  assert.match(allowed("http://localhost:5320/api")!, /normal web ports|public/)
  assert.match(allowed("http://localhost/api")!, /public/)
  assert.match(allowed("http://[::ffff:7f00:1]/")!, /public/)
  assert.match(allowed("http://169.254.169.254/latest")!, /public/)
  assert.match(allowed("ftp://example.com")!, /http and https/)
  assert.match(allowed("https://user:pw@example.com")!, /sign-in/)
  assert.match(allowed("not a url")!, /not a web address/)
})
