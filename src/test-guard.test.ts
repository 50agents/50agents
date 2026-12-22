// The guard itself (src/test-guard.ts, loaded by `npm test`). Its own stderr lines are captured here so a clean run
// shows zero `test-guard` lines.
import { it } from "node:test"
import assert from "node:assert/strict"
import "./test-guard"

const captured = async <T>(f: () => T | Promise<T>) => {
  const real = process.stderr.write.bind(process.stderr), lines: string[] = []
  process.stderr.write = ((s: string | Uint8Array) => { lines.push(String(s)); return true }) as typeof process.stderr.write
  try { await f() } catch { /* the call is expected to throw */ } finally { process.stderr.write = real }
  return lines.join("")
}

it("a real fetch to a host that is not this computer is refused, naming the host, and says so on stderr", async () => {
  await captured(() => assert.rejects(() => fetch("https://flow-api.viasocket.com/embed/authentications"), /test-guard: real network call to flow-api\.viasocket\.com blocked.*not allowed in tests/))
  assert.match(await captured(() => fetch("https://flow-api.viasocket.com/x")), /test-guard: real network call to flow-api\.viasocket\.com blocked/)
})
it("a fetch to this computer is not refused by the guard", async () => {
  const err = await fetch("http://127.0.0.1:1/").catch(e => e)
  assert.ok(!/test-guard/.test(String(err?.message)), "local calls pass through to the network stack")
})
it("node's own http and sockets are guarded too", async () => {
  const https = (await import("node:https")).default, net = (await import("node:net")).default
  assert.match(await captured(() => assert.throws(() => https.request("https://example.com/"), /test-guard.*example\.com/)), /example\.com blocked \(https\.request\)/)
  assert.match(await captured(() => assert.throws(() => net.connect(80, "example.com"), /test-guard.*example\.com/)), /example\.com blocked \(net\.connect\)/)
})
