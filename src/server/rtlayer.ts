// Our own live channel client (P124, 27 Nov). rtlayer-client 1.6.2 cached one client per viaSocket org/service and
// ignored the token, so every workspace shared the socket the first workspace opened: its callbacks ran in that
// request's context and Captain's charges landed in another customer's ledger. This is the same protocol
// (wss://ws.rtlayer.com/<org>/<service>/?token=, {action: join|leave, id: channel}, messages as {channel, message}),
// with no cache: one long-lived LiveSocket per workspace, owned by `src/server/ai.ts`.
//
// It is never replaced while it lives (P124 review: replacing a socket dropped every answer in flight). A drop
// reconnects in place and joins every channel again, with capped exponential backoff; after three failed connects in a
// row, and once the pass is due, it asks for a fresh address (a fresh pass). Renewal waits until no one is listening, up
// to a hard deadline, and then hands over make-before-break: the new socket opens and joins while the old one still
// delivers, the old one closes `handoverMs` later, and an event both deliver in that window reaches listeners once
// (livesocket3 review: a forced renewal lost in-flight answers, which then came uncharged from history). Every connect
// has a number; one overtaken by a newer connect or a close is dropped once its address arrives, so two can never both
// open. With no listeners for `idleMs` it closes and tells its owner (`onIdle`). Each listener's callback runs in the
// async context of the request that subscribed (AsyncResource.bind), never in the context of whoever opened the socket.
import { AsyncResource } from "node:async_hooks"

/** What we need of a WebSocket (the global one in Node 22+; a stand-in in tests). */
export type WsLike = {
  readyState: number
  onopen: (() => void) | null
  onmessage: ((e: { data: unknown }) => void) | null
  onclose: (() => void) | null
  onerror?: ((e: unknown) => void) | null
  send: (data: string) => void
  close: () => void
}
const OPEN = 1

export type LiveSocketOptions = {
  /** Makes the websocket (a stand-in in tests). */
  make?: (url: string) => WsLike
  /** First retry after a drop; doubles each failed try, up to `maxRetryMs`. */
  retryMs?: number
  maxRetryMs?: number
  /** With no listener for this long, the socket closes and `onIdle` runs. */
  idleMs?: number
  /** After this long the pass is due: renewed once no one is listening; after `forceRenewMs`, even with listeners. */
  renewMs?: number
  forceRenewMs?: number
  /** How long the old socket keeps delivering after the new one opens, in a handover. */
  handoverMs?: number
  /** How long `ready()` waits for the socket to open before giving up (the caller falls back to history). */
  openWaitMs?: number
  onIdle?: () => void
}
type Timer = "retry" | "idle" | "renew" | "force" | "drain"

export class LiveSocket {
  /** The socket that delivers and takes joins; null between a drop and the next open. */
  ws: WsLike | null = null
  private pending: WsLike | null = null // made, not yet open
  private draining: WsLike | null = null // the old socket of a handover, still delivering until it closes
  // while draining: per socket, the raw frames it delivered and the other socket has not yet matched. A frame is skipped
  // only when the other socket already delivered it, so a repeat on one socket (a second progress event) still arrives.
  private seen: Map<WsLike, Map<string, number>> | null = null
  private readonly listeners = new Map<string, Set<(data: unknown) => void>>()
  private readonly make: (url: string) => WsLike
  private readonly o: Required<Omit<LiveSocketOptions, "make" | "onIdle">> & Pick<LiveSocketOptions, "onIdle">
  private ended = false
  private gen = 0 // bumped by every connect and by close(): a connect whose number moved on is dropped
  private stale = false // the pass is due: the next connect asks for a fresh one
  private failures = 0 // connects in a row that closed before opening
  private attempt = 0 // for the backoff; back to 0 once open
  private waiters: (() => void)[] = []
  private timers: Partial<Record<Timer, ReturnType<typeof setTimeout>>> = {}

  /** `address(fresh)` gives the websocket address; `fresh` asks for a new pass rather than the one in hand. */
  constructor(private readonly address: (fresh: boolean) => string | Promise<string>, o: LiveSocketOptions = {}) {
    this.make = o.make ?? (u => new WebSocket(u) as unknown as WsLike)
    this.o = { retryMs: 1000, maxRetryMs: 60_000, idleMs: 5 * 60_000, renewMs: 40 * 3600_000, forceRenewMs: 46 * 3600_000, handoverMs: 2000, openWaitMs: 5000, ...o }
    this.armRenewal()
    this.startIdle() // nobody listens yet
    void this.connect(false)
  }

  get closed() { return this.ended }
  get open() { return this.ws?.readyState === OPEN }
  /** How many callbacks listen, over all channels. */
  get listening() { let n = 0; for (const s of this.listeners.values()) n += s.size; return n }

  private later(key: Timer, ms: number, fn: () => void) {
    clearTimeout(this.timers[key])
    const t = setTimeout(fn, ms)
    t.unref?.() // never keeps the process up on its own
    this.timers[key] = t
  }

  private armRenewal() {
    this.later("renew", this.o.renewMs, () => { this.stale = true; if (!this.listening) this.renew() })
    this.later("force", this.o.forceRenewMs, () => { if (this.stale) this.renew() })
  }

  /** One try to (re)connect. Never throws: every failure retries later. */
  private async connect(fresh: boolean) {
    const g = ++this.gen
    if (this.ended) return
    let url: string
    try { url = await this.address(fresh) } catch { if (g === this.gen) this.retryLater(); return } // no pass right now
    if (this.ended || g !== this.gen) return // a newer connect, or close(), took over meanwhile
    if (fresh) { this.stale = false; this.failures = 0; this.armRenewal() } // a fresh pass: its own clock from now
    let ws: WsLike
    try { ws = this.make(url) } catch { this.failures++; return this.retryLater() } // never an unhandled rejection
    this.drop(this.pending)
    this.pending = ws
    ws.onopen = () => {
      if (this.pending !== ws) return
      this.pending = null; this.failures = 0; this.attempt = 0
      const old = this.ws
      this.ws = ws
      for (const ch of this.listeners.keys()) this.send({ action: "join", id: ch }) // join (again) every channel
      if (old && old !== ws) this.drain(old) // a handover: the old one delivers a little longer
      this.waiters.splice(0).forEach(w => w())
    }
    ws.onmessage = e => this.deliver(ws, e.data)
    ws.onerror = () => { /* onclose follows */ }
    ws.onclose = () => {
      if (this.ended) return
      if (this.pending === ws) { this.pending = null; this.failures++; return this.retryLater() } // never opened
      if (this.ws === ws) { this.ws = null; if (!this.pending) this.retryLater() } // a drop
    }
  }

  private deliver(from: WsLike, data: unknown) {
    if (from !== this.ws && from !== this.draining) return
    const raw = String(data)
    if (this.seen && this.draining) { // a handover: an event both sockets deliver reaches listeners once
      const other = this.seen.get(from === this.ws ? this.draining : this.ws!)
      const n = other?.get(raw) ?? 0
      if (n > 0) { other!.set(raw, n - 1); return } // the other socket already delivered this one
      const mine = this.seen.get(from) ?? new Map<string, number>()
      mine.set(raw, (mine.get(raw) ?? 0) + 1)
      this.seen.set(from, mine)
    }
    let m: { channel?: unknown; message?: unknown }
    try { m = JSON.parse(raw) } catch { return } // not JSON: not ours
    if (typeof m?.channel !== "string") return
    for (const cb of [...(this.listeners.get(m.channel) ?? [])]) { try { cb(m.message) } catch { /* a listener's failure is its own */ } }
  }

  private drain(old: WsLike) {
    this.drop(this.draining)
    old.onclose = null // its close is no drop
    this.draining = old
    this.seen = new Map()
    this.later("drain", this.o.handoverMs, () => { this.drop(this.draining); this.draining = null; this.seen = null })
  }

  private drop(ws: WsLike | null) {
    if (!ws) return
    ws.onclose = null; ws.onopen = null; ws.onmessage = null
    try { ws.close() } catch { /* already gone */ }
  }

  private retryLater() {
    if (this.ended) return
    const wait = Math.min(this.o.retryMs * 2 ** this.attempt++, this.o.maxRetryMs)
    this.later("retry", wait, () => void this.connect(this.stale || this.failures >= 3))
  }

  /** A fresh pass, make-before-break: the socket in use keeps delivering until the new one is open and joined. */
  private renew() {
    clearTimeout(this.timers.retry)
    void this.connect(true)
  }

  private send(m: { action: "join" | "leave"; id: string }) {
    if (this.ws?.readyState === OPEN) this.ws.send(JSON.stringify(m)) // not open yet: onopen joins every channel
  }

  private startIdle() {
    this.later("idle", this.o.idleMs, () => { if (!this.listening && !this.ended) { this.close(); this.o.onIdle?.() } })
  }

  /** Listens on one channel. The callback runs in the caller's async context (its workspace and person). */
  on(channel: string, cb: (data: unknown) => void): { remove: () => void } {
    if (this.ended) throw new Error("This live channel is closed.")
    clearTimeout(this.timers.idle)
    const bound = AsyncResource.bind(cb)
    let set = this.listeners.get(channel)
    if (!set) { set = new Set(); this.listeners.set(channel, set); this.send({ action: "join", id: channel }) }
    set.add(bound)
    return {
      remove: () => {
        const s = this.listeners.get(channel)
        if (!s?.delete(bound)) return
        if (!s.size) { this.listeners.delete(channel); this.send({ action: "leave", id: channel }) }
        if (this.listening || this.ended) return
        if (this.stale) this.renew() // the pass was due: renew now that no answer is in flight
        this.startIdle()
      },
    }
  }

  /**
   * Resolves once the socket is open, so every channel subscribed before it is joined (`on` sends a join at once on an
   * open socket; `onopen` sends them all). rtlayer sends no ack for a join, so this is the last point we can know.
   * Gives up after `openWaitMs`: the caller then gets its answer from history.
   */
  ready(): Promise<void> {
    if (this.open || this.ended) return Promise.resolve()
    return new Promise(r => {
      const done = () => {
        clearTimeout(t)
        const i = this.waiters.indexOf(done)
        if (i >= 0) this.waiters.splice(i, 1) // a waiter that gave up leaves the list
        r()
      }
      const t = setTimeout(done, this.o.openWaitMs)
      t.unref?.()
      this.waiters.push(done)
    })
  }

  /** Its state for the operator's chat check: flags and counts only, never a pass or a channel name. */
  state() {
    return { open: this.open, closed: this.ended, connecting: !!this.pending, handover: !!this.draining, stale: this.stale,
      failures: this.failures, attempt: this.attempt, channels: this.listeners.size, listening: this.listening, waiting: this.waiters.length }
  }

  /** How many `ready()` callers are still waiting (tests). */
  get waiting() { return this.waiters.length }

  /** Ends it for good: no reconnect, no listeners, no timers; a connect still fetching its address is dropped. */
  close() {
    this.ended = true
    this.gen++
    for (const t of Object.values(this.timers)) clearTimeout(t)
    this.listeners.clear()
    this.waiters.splice(0).forEach(w => w())
    const ws = this.ws
    this.ws = null
    this.drop(ws); this.drop(this.pending); this.drop(this.draining)
    this.pending = null; this.draining = null; this.seen = null
  }
}

/** The address for a workspace's pass (viaSocket's `rtlayerToken()`). */
export const liveUrl = (t: { orgId: string; serviceId: string; token: string }) =>
  `wss://ws.rtlayer.com/${encodeURIComponent(t.orgId)}/${encodeURIComponent(t.serviceId)}/?token=${encodeURIComponent(t.token)}`
