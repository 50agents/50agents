// P124 (27 Nov) and its review: our own live client. One socket per workspace with its own pass (never rtlayer-client's
// per-org cache); a listener runs in the context that subscribed; a drop or a renewal reconnects in place and keeps every
// listener in flight; backoff, a fresh pass after failed connects, idle close; two calls at once open one socket.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "rtlayer-"))
const W = await import("./workspace")
const { LiveSocket, liveUrl } = await import("./rtlayer")
const { liveChannel, liveForTest } = await import("./ai")
type WsLike = import("./rtlayer").WsLike
type Fake = WsLike & { sent: string[]; closed: boolean; url: string }

const wait = (ms: number) => new Promise(r => setTimeout(r, ms))
/** A stand-in WebSocket: records what is sent; the test opens, drops and pushes messages. */
function fakeWs() {
  const made: Fake[] = []
  const make = (url: string) => {
    const ws = { url, readyState: 0, sent: [] as string[], closed: false, onopen: null, onmessage: null, onclose: null, onerror: null,
      send(d: string) { this.sent.push(d) }, close() { this.closed = true; this.readyState = 3 } } as Fake
    made.push(ws); return ws
  }
  const open = (ws: WsLike) => { ws.readyState = 1; ws.onopen?.() }
  const drop = (ws: WsLike) => { ws.readyState = 3; ws.onclose?.() }
  const push = (ws: WsLike, channel: string, message: unknown) => ws.onmessage?.({ data: JSON.stringify({ channel, message }) })
  return { made, make, open, drop, push, last: () => made.at(-1)! }
}
const join = (id: string) => JSON.stringify({ action: "join", id }), leave = (id: string) => JSON.stringify({ action: "leave", id })
/** Lets the socket's async connect (it awaits the address) run. */
const tick = () => wait(5)

test("a listener runs in the context that subscribed, never the socket opener's", async () => {
  const a = W.createWorkspace("rt-a", "A", false), b = W.createWorkspace("rt-b", "B", false)
  const f = fakeWs()
  const s = W.inWorkspace(a, undefined, () => new LiveSocket(() => "wss://x/?token=a", { make: f.make }))
  const seen: string[] = []
  W.inWorkspace(b, undefined, () => s.on("p_chief-1", () => seen.push(W.ws().id)))
  await tick(); f.open(f.last())
  W.inWorkspace(a, undefined, () => f.push(f.last(), "p_chief-1", { hi: 1 })) // dispatched in A's context
  f.push(f.last(), "p_other", { hi: 2 }) // another channel: not this listener's
  assert.deepEqual(seen, [b.id])
  s.close()
})

test("a drop reconnects in place: the same listener hears on the new socket; join once, leave on the last", async () => {
  const f = fakeWs()
  const s = new LiveSocket(() => "wss://x/?token=t", { make: f.make, retryMs: 5 })
  const heard: unknown[] = []
  const one = s.on("c1", m => heard.push(m)), two = s.on("c1", () => {})
  await tick(); f.open(f.made[0])
  assert.deepEqual(f.made[0].sent, [join("c1")], "joined once, on open")
  f.drop(f.made[0])
  await wait(30)
  assert.equal(f.made.length, 2, "reconnected")
  f.open(f.made[1])
  assert.deepEqual(f.made[1].sent, [join("c1")], "joined again")
  f.push(f.made[1], "c1", "after the drop")
  assert.deepEqual(heard, ["after the drop"], "the listener in flight still hears")
  one.remove(); assert.equal(f.made[1].sent.length, 1, "still one listener")
  two.remove(); assert.equal(f.made[1].sent.at(-1), leave("c1"))
  s.close()
  assert.ok(f.made[1].closed)
  f.made[1].onclose?.() // a late close event changes nothing
  await wait(30)
  assert.equal(f.made.length, 2, "never reconnects after close()")
})

test("a forced renewal hands over make-before-break: nothing in flight is lost, nothing heard twice", async () => {
  const f = fakeWs(), asked: boolean[] = []
  const s = new LiveSocket(fresh => { asked.push(fresh); return `wss://x/?token=${asked.length}` }, { make: f.make, renewMs: 20, forceRenewMs: 60, handoverMs: 30 })
  const heard: unknown[] = []
  const sub = s.on("c1", m => heard.push(m))
  await tick(); f.open(f.made[0])
  await wait(35)
  assert.equal(f.made.length, 1, "due, but an answer is in flight: no reconnect yet")
  await wait(45)
  assert.equal(f.made.length, 2, "forced at the deadline")
  assert.deepEqual(asked, [false, true], "the forced reconnect asks for a fresh pass")
  assert.ok(!f.made[0].closed, "the old socket stays until the new one is open")
  f.push(f.made[0], "c1", "while the new one connects") // still delivered by the old one
  f.open(f.made[1])
  assert.deepEqual(f.made[1].sent, [join("c1")], "the new one joins at once")
  f.push(f.made[0], "c1", "both")
  f.push(f.made[1], "c1", "both") // the same event on both sockets in the handover: heard once
  f.push(f.made[1], "c1", "new only")
  await wait(45)
  assert.ok(f.made[0].closed, "the old one closes after the handover")
  f.push(f.made[1], "c1", "after")
  assert.deepEqual(heard, ["while the new one connects", "both", "new only", "after"])
  sub.remove(); s.close()
})

test("a connect overtaken while its address is fetched is dropped: two can never both open a socket", async () => {
  const f = fakeWs()
  let release: (() => void)[] = []
  const s = new LiveSocket(() => new Promise<string>(r => release.push(() => r("wss://x/?token=t"))), { make: f.make, renewMs: 10, forceRenewMs: 10_000, retryMs: 5 })
  await tick(); release.shift()!(); await tick(); f.open(f.made[0])
  const sub = s.on("c1", () => {})
  await wait(20) // the pass is now due
  f.drop(f.made[0]) // a retry starts fetching a fresh pass…
  await wait(15)
  sub.remove() // …and the last listener's leave starts the renewal: a second connect
  await tick()
  release.forEach(r => r()); release = []
  await wait(15)
  assert.equal(f.made.length, 2, "only the newest connect made a socket")
  const heard: unknown[] = []
  s.on("c2", m => heard.push(m))
  f.open(f.made[1])
  assert.ok(s.open, "the surviving socket opens")
  assert.deepEqual(f.made[1].sent, [join("c2")])
  f.push(f.made[1], "c2", "delivered")
  assert.deepEqual(heard, ["delivered"], "and delivers")
  s.close()
  release.forEach(r => r())
  await tick()
  assert.equal(f.made.length, 2, "and none after close()")
})

test("a make() that throws retries instead of an unhandled rejection", async () => {
  const f = fakeWs()
  let throws = 2
  const s = new LiveSocket(() => "wss://x/?token=t", { make: u => { if (throws-- > 0) throw new Error("bad url"); return f.make(u) }, retryMs: 5 })
  const unhandled: unknown[] = []
  const onU = (e: unknown) => unhandled.push(e)
  process.on("unhandledRejection", onU)
  await wait(60)
  process.off("unhandledRejection", onU)
  assert.equal(unhandled.length, 0)
  assert.equal(f.made.length, 1, "the third try made a socket")
  s.close()
})

test("a plain reconnect after the pass is due takes a fresh pass and clears the due flag", async () => {
  const f = fakeWs(), asked: boolean[] = []
  const s = new LiveSocket(fresh => { asked.push(fresh); return "wss://x/?token=t" }, { make: f.make, renewMs: 60, forceRenewMs: 10_000, retryMs: 5 })
  const sub = s.on("c1", () => {})
  await tick(); f.open(f.made[0])
  await wait(70) // due while listening
  f.drop(f.made[0])
  await wait(20)
  assert.deepEqual(asked, [false, true], "the retry asked for a fresh pass")
  f.open(f.last())
  sub.remove()
  await tick()
  assert.equal(f.made.length, 2, "no second renewal: the fresh pass cleared the due flag")
  s.close()
})

test("a renewal due while no one listens renews at once; one due while listening renews when the last listener goes", async () => {
  const f = fakeWs(), asked: boolean[] = []
  const s = new LiveSocket(fresh => { asked.push(fresh); return "wss://x/?token=t" }, { make: f.make, renewMs: 20, forceRenewMs: 10_000 })
  const sub = s.on("c1", () => {})
  await tick(); f.open(f.made[0])
  await wait(35)
  assert.equal(f.made.length, 1)
  sub.remove()
  await tick()
  assert.equal(f.made.length, 2, "renewed once the answer was done")
  assert.deepEqual(asked, [false, true])
  s.close()
})

test("backoff doubles; after three connects that never opened, it asks for a fresh pass", async () => {
  const f = fakeWs(), asked: boolean[] = []
  const s = new LiveSocket(fresh => { asked.push(fresh); return "wss://x/?token=t" }, { make: f.make, retryMs: 5, maxRetryMs: 40 })
  for (let i = 0; i < 3; i++) { await wait(80); f.drop(f.last()) } // each one closes before it opens
  await wait(80)
  assert.deepEqual(asked.slice(0, 4), [false, false, false, true])
  f.open(f.last())
  s.close()
})

test("an idle socket closes after idleMs and tells its owner; ready() resolves on open, or gives up", async () => {
  const f = fakeWs()
  let idle = 0
  const s = new LiveSocket(() => "wss://x/?token=t", { make: f.make, idleMs: 20, openWaitMs: 15, onIdle: () => idle++ })
  const t0 = Date.now()
  await s.ready() // never opened: gives up
  assert.ok(Date.now() - t0 >= 10 && !s.open)
  assert.equal(s.waiting, 0, "a waiter that gave up leaves the list")
  f.open(f.last())
  await s.ready()
  await wait(40)
  assert.equal(idle, 1); assert.ok(s.closed)
  assert.throws(() => s.on("c1", () => {}), /closed/)
})

test("the pass is encoded in the address", () => {
  assert.equal(liveUrl({ orgId: "o", serviceId: "s", token: "a+b/c=&d" }), "wss://ws.rtlayer.com/o/s/?token=a%2Bb%2Fc%3D%26d")
})

test("two workspaces get separate sockets with their own pass; two calls at once open one; an idle one leaves the map", async () => {
  const a = W.createWorkspace("rt-c", "C", false), b = W.createWorkspace("rt-d", "D", false)
  const f = fakeWs()
  let opened = 0, passes = 0
  const idles: (() => void)[] = []
  liveForTest({
    socket: (address, onIdle) => { opened++; idles.push(onIdle); const s = new LiveSocket(address, { make: f.make, onIdle }); setTimeout(() => f.open(f.last()), 5); return s },
    pass: async () => { passes++; await wait(5); return { orgId: "org", serviceId: "svc", token: `tok-${W.ws().id}`, channelPrefix: `${W.ws().id}_` } },
  })
  const [ca, ca2] = await W.inWorkspace(a, undefined, () => Promise.all([liveChannel(), liveChannel()]))
  assert.equal(ca.client, ca2.client, "two calls at once: one socket")
  assert.equal(opened, 1)
  const cb = await W.inWorkspace(b, undefined, () => liveChannel())
  assert.notEqual(ca.client, cb.client, "never one shared socket")
  assert.equal(opened, 2)
  assert.deepEqual(f.made.map(m => m.url), [liveUrl({ orgId: "org", serviceId: "svc", token: `tok-${a.id}` }), liveUrl({ orgId: "org", serviceId: "svc", token: `tok-${b.id}` })])
  assert.equal(ca.prefix, `${a.id}_`)
  ca.client.close(); idles[0]() // A's socket went idle
  const ca3 = await W.inWorkspace(a, undefined, () => liveChannel())
  assert.notEqual(ca3.client, ca.client, "a fresh socket after the idle one left")
  ca3.client.close(); cb.client.close()
})

test("two identical events on one socket both arrive, outside a handover and during one", async () => {
  const f = fakeWs()
  const s = new LiveSocket(() => "wss://x/?token=t", { make: f.make, renewMs: 20, forceRenewMs: 40, handoverMs: 50 })
  const heard: unknown[] = []
  const sub = s.on("c1", m => heard.push(m))
  await tick(); f.open(f.made[0])
  f.push(f.made[0], "c1", "progress"); f.push(f.made[0], "c1", "progress")
  assert.equal(heard.length, 2, "outside a handover")
  await wait(55); f.open(f.made[1]) // forced renewal: handover begins
  f.push(f.made[1], "c1", "step"); f.push(f.made[1], "c1", "step") // a repeat on the new socket
  f.push(f.made[0], "c1", "snap"); f.push(f.made[0], "c1", "snap") // a repeat on the old one
  f.push(f.made[1], "c1", "snap") // the new one delivers one of them too: matched, skipped
  assert.deepEqual(heard.slice(2), ["step", "step", "snap", "snap"])
  sub.remove(); s.close()
})

test("close() in the middle of a handover leaves nothing open", async () => {
  const f = fakeWs()
  const s = new LiveSocket(() => "wss://x/?token=t", { make: f.make, renewMs: 20, forceRenewMs: 40, handoverMs: 1000 })
  const heard: unknown[] = []
  s.on("c1", m => heard.push(m))
  await tick(); f.open(f.made[0])
  await wait(55); f.open(f.made[1]) // the old one is draining
  assert.ok(!f.made[0].closed && !f.made[1].closed)
  s.close()
  assert.ok(f.made.every(m => m.closed), "the old, the new and nothing pending")
  f.push(f.made[0], "c1", "late"); f.push(f.made[1], "c1", "late")
  assert.deepEqual(heard, [], "nothing delivered after close()")
  await wait(30)
  assert.equal(f.made.length, 2, "no reconnect")
})
