// The one AI call every feature makes (manager's shape, 12 Nov). It sends with delivery "rtlayer" and listens from our
// server on the thread's live channel, because only the live answer carries `usage` with viaSocket's `cost` in dollars
// (tested 12 Nov: a sync answer and the thread's history carry none). It is not held to viaSocket's one-minute window
// for a sync answer. If the channel stays quiet, the thread's history is the fallback (an answer found there has no
// usage). A 502, 503, 504 on the send, or no answer in time, is tried once more on its own thread (from Agents' ask.ts).
// Each answer's usage goes to every listener registered with onUsage(); Settings charges credits from it. With no
// listener nothing changes. This file never imports a feature.
import { AsyncLocalStorage } from "node:async_hooks"
import type { AiSendParams } from "viasocket-apps"
import type { Requester } from "./feature"
import { workspace, workspaceId } from "./viasocket"
import { inWorkspace, LEGACY, person, ws } from "./workspace"
import { LiveSocket, liveUrl } from "./rtlayer"
import { currentRun, keepWithdrawn, onStop, RUN_HEADER, scaledUsage, Stopped, stoppedAt, stoppedShare, withdrawnNote } from "./runs"


/** What viaSocket's live answer reports in `usage`: tokens, and `cost` in dollars (the provider's list price). */
export type AiUsage = { cost?: number; total_tokens?: number; input_tokens?: number; output_tokens?: number; [k: string]: unknown }
export type UsageEvent = { by: Requester; what: string; usage: AiUsage; model?: string; threadId: string; /** no person started it in that moment; left out: read from the request */ auto?: boolean }

const listeners = new Set<(e: UsageEvent) => void>()
/** Called with every answer's usage. Returns a function that stops listening. A listener that throws is skipped. */
export function onUsage(fn: (e: UsageEvent) => void): () => void {
  listeners.add(fn)
  return () => void listeners.delete(fn)
}

let misses = 0
/** Answers taken from history since the server started: they came with no usage, so nobody was charged for them. */
export const aiMisses = () => misses

/** Runs every onUsage listener with one answer's usage: for a call that cannot go through askAI (Chief's streamed chat). */
export function reportUsage(e: UsageEvent) {
  const ev = { ...e, auto: e.auto ?? !personStarted() }
  for (const fn of listeners) try { fn(ev) } catch { /* a listener's failure is its own */ }
}

/** A person started this work in that moment: it runs inside a signed-in person's own request. The timer, viaSocket's
 *  tool calls and work run through `asSystem` are automatic. */
export const personStarted = () => !!person() || byPerson.getStore() === true
/** A tool call made while answering a person's own message (Captain's chat): person-started though no person signs it. Set
 *  only by the /hooks gate, from the Captain chat header our server put on the tool (src/server/index.ts). */
const byPerson = new AsyncLocalStorage<boolean>()
export const asPerson = <T,>(fn: () => T): T => byPerson.run(true, fn)
/** Runs `fn` as automatic work even inside a person's request: a hand-off to Care, Care's own fixes, anything that
 *  can start more paid work on its own. Same workspace, no person; everything `fn` starts inherits that. */
export const asSystem = <T,>(fn: () => T): T => byPerson.run(false, () => inWorkspace(ws(), undefined, fn))

/** What a gate is told about the call: who it is for, what for, and whether a person started it in that moment. */
export type GateCall = { by?: Requester; what?: string; person: boolean; /** an AI call through askAI (the breaker gates only these) */ ai: boolean }
/** Gates on new AI work (Settings registers two: out of credits, and the automatic-spend breaker, D323). Each returns null
 *  to allow, or the reason to refuse. */
const gates = new Set<(c: GateCall) => string | null>()
export function onGate(fn: (c: GateCall) => string | null): () => void { gates.add(fn); return () => void gates.delete(fn) }
/** Why new AI work is refused right now, or null. Chief's streamed chat checks it too. A gate that throws allows. */
/** Whether running out of credits would stop this workspace at all. False for a local `npm run dev` (D208 testing) and for the
 * hosted app's first workspace (ours, sealed, where the checks run; the team, 13 Nov). Settings' warnings use it, so they never drift. */
export function limited(): boolean {
  if (process.env.CREDITS_OFF === "1" && !process.env.APP_NAME) return false
  if (process.env.APP_NAME && ws().id === LEGACY) return false
  return true
}
/** `c` says who and what the work is for; `person` defaults to whether a person's own request runs this (`personStarted`);
 *  `ai` is true only for an AI call (askAI, or a caller about to make one): other callers mean "out of credits". */
export function blocked(c?: { by?: Requester; what?: string; person?: boolean; ai?: boolean }): string | null {
  if (!limited()) return null
  const call: GateCall = { by: c?.by, what: c?.what, person: c?.person ?? personStarted(), ai: c?.ai ?? false }
  for (const g of gates) { try { const why = g(call); if (why) return why } catch { /* a gate's failure never blocks */ } }
  return null
}

export class AskError extends Error { constructor(message: string, public retryable: boolean) { super(message) } }

export type AskOptions = {
  /** Who the work is for: Chief, Care or an agent (the `Requester` a Needs you item uses). */
  by: Requester
  /** What the answer was for, in a word or two people read on Usage: "Chat", "Run", "Fix", "Plan". */
  what: string
  /** How long to wait for the answer, default 8 minutes. */
  limit?: number
  /** True once the work no longer matters (its agent was deleted): stop waiting, no second try. */
  stop?: () => boolean
  /** A history answer counts once this says it is finished (Agents: it says "Recap:"); otherwise once it stays the same over five looks. */
  done?: (text: string) => boolean
  /** false: no second try on a fresh thread (a browser agent's thread holds its sign-ins). Default true. */
  retry?: boolean
  /** How often to look, default 4 s. */
  every?: number
  /** The run this call belongs to (Stop, src/server/runs.ts). Default: the run of `withRun` around it, if any. */
  run?: string
  /** Set by askAI from the request, never by a caller: no person started it. */
  auto?: boolean
}

export type LiveEvent = { success?: boolean; error?: unknown; message_id?: string; response?: { function_call?: boolean; data?: { content?: unknown; message_id?: string; model?: string }; usage?: AiUsage } }
/** What askAI needs from viaSocket; the tests pass a stand-in. */
export type AiDeps = {
  send: (p: AiSendParams & { delivery: "rtlayer" }) => Promise<{ threadId: string; messageId: string }>
  history: (threadId: string) => Promise<{ messages: { role: string; content: string; messageId: string }[] }>
  /** Starts listening on the thread's channel before the send; resolves once listening. */
  listen: (threadId: string, cb: (e: LiveEvent) => void) => Promise<() => void>
  sleep?: (ms: number) => Promise<void>
}

/** A model to try once when the one asked for fails. Registered by the feature that owns the model (Chief); returns null for any other. */
export type Fallback = { service: string; model: string }
let fallbackFor: (p: { service?: string; model?: string }) => Fallback | null = () => null
let fellBack = 0
/** Registers who may name a fallback for a call's model. */
export function useFallback(fn: typeof fallbackFor) { fallbackFor = fn }
/** Calls that moved to their fallback model since the server started. */
export const aiFallbacks = () => fellBack

/** Sends and waits for the answer's text (a JSON answer comes back as its text: parse it yourself).
 *  A model with a registered fallback (Captain's) that fails goes once to the fallback on a fresh thread, quietly and logged,
 *  in place of the same-model retry; the answer's usage then names the fallback model, so credits and the ledger are true. */
export async function askAI(params: AiSendParams & { threadId: string }, o: AskOptions, given?: AiDeps): Promise<string> {
  const why = blocked({ by: o.by, what: o.what, ai: true })
  if (why) throw new AskError(why, false)
  o = { ...o, auto: !personStarted() } // read here, inside the caller's request, and carried to the usage it reports
  // a stoppable run (Stop, D231): its tools carry the run, so the /hooks gate refuses them once it is stopped; a stopped
  // message earlier on this thread is told to the AI once; a run already stopped sends nothing
  const run = o.run ?? currentRun()
  if (run) {
    const at = stoppedAt(run)
    if (at !== null) throw new Stopped(at)
    if (params.tools?.length) params = { ...params, tools: params.tools.map(t => ({ ...t, headers: { ...t.headers, [RUN_HEADER]: run } })) }
    o = { ...o, run }
  }
  const deps = given ?? live() // after the stop check: a stopped run never reaches viaSocket
  const note = withdrawnNote(params.threadId)
  if (note && typeof params.prompt === "string") params = { ...params, prompt: params.prompt + note }
  const fb = fallbackFor(params as { service?: string; model?: string })
  if (fb) {
    try {
      const text = await once(params, o, deps)
      if (text.trim()) return text
      throw new AskError("it answered nothing", true) // a blank answer is a failure (hydrogen did this with tools, 17 Nov)
    } catch (err) {
      if (!(err instanceof AskError) || o.stop?.()) throw err
      fellBack++
      console.warn(`[ai] ${params.model} failed for ${o.by.name} ${o.what} (${err.message}); trying ${fb.model} once`)
      try { return await once({ ...params, service: fb.service, model: fb.model, threadId: `${params.threadId}-fb` } as typeof params, o, deps) } catch (again) {
        throw new AskError(`${(again as Error).message}, on ${params.model} and then ${fb.model}`, false)
      }
    }
  }
  try { return await once(params, o, deps) } catch (err) {
    if (!(err instanceof AskError) || !err.retryable || o.retry === false || o.stop?.()) throw err
    try { return await once({ ...params, threadId: `${params.threadId}-2` }, o, deps) } catch (again) {
      throw new AskError(`${(again as Error).message}, twice (tried again once)`, false)
    }
  }
}

async function once(params: AiSendParams & { threadId: string }, o: AskOptions, d: AiDeps): Promise<string> {
  const every = o.every ?? 4000, limit = o.limit ?? 8 * 60_000, sleep = d.sleep ?? nap
  let messageId: string | null = null
  let heard: { text?: string; error?: string; usage?: AiUsage; model?: string } | null = null
  let off: (() => void) | null = null
  let take: (e: LiveEvent) => void = () => {}, flush = () => {}
  let wake!: () => void
  const arrived = new Promise<void>(r => { wake = r }) // an answer on the channel ends the wait at once
  const offStop = o.run ? onStop(o.run, () => wake()) : () => {} // so does a Stop
  let sentAt = 0, keep = false // keep: a stopped run listens on for its usage, to charge the share up to the stop
  // P124: a stopped run's usage arrives on the channel after this call returns; it is charged in this request's
  // workspace and person, never the context the event happens to run in
  const here = ws(), me = person(), auto = o.auto ?? !personStarted()
  try {
    // events before the send's messageId is known wait, so an earlier answer on the same thread is never taken for this one
    const early: LiveEvent[] = []
    take = (e: LiveEvent) => {
      if (heard) return
      if (!messageId) { early.push(e); return }
      const data = e.response?.data
      const about = data?.message_id ?? e.message_id // an event that names its message must name this send's
      if (about && about !== messageId) return
      if (e.success === false || e.error) { heard = { error: String(e.error ?? "the run failed").slice(0, 200) }; wake(); return }
      if (data?.content === undefined || e.response?.function_call) return
      heard = { text: String(data.content), usage: e.response?.usage, model: data.model }
      wake()
    }
    flush = () => early.splice(0).forEach(take)
    off = await d.listen(params.threadId, e => take(e))
  } catch { off = null } // no channel: the history fallback still finds the answer, without usage

  try {
    const early = stoppedAt(o.run)
    if (early !== null) throw new Stopped(early) // stopped before it went: nothing sent, nothing to tell or charge
    sentAt = Date.now()
    try { messageId = (await d.send({ ...params, delivery: "rtlayer" })).messageId; flush() } catch (err) {
      const s = (err as { status?: number }).status
      throw new AskError(`viaSocket answered ${s ?? "with an error"} to the send`, s === 502 || s === 503 || s === 504 || s === undefined)
    }
    let last = "", same = 0, fromHistory: string | null = null
    for (let waited = 0; waited < limit; waited += every) {
      await Promise.race([sleep(every), arrived])
      const halt = stoppedAt(o.run)
      if (halt !== null && !(heard && (heard as { text?: string }).text !== undefined)) { keep = !!off && !heard; throw stopHere(halt) }
      if (heard) break
      if (o.stop?.()) throw new AskError("stopped: the work was cancelled", false)
      if (fromHistory !== null) break // one more look gave the channel its chance to bring the usage
      const h = await d.history(params.threadId).catch(() => null)
      const text = h?.messages.filter(m => m.role !== "user" && m.messageId === messageId).at(-1)?.content?.trim() ?? ""
      same = text && text === last ? same + 1 : 0
      if (text && (o.done?.(text) || same >= 4)) fromHistory = text
      last = text
    }
    const got = heard as { text?: string; error?: string; usage?: AiUsage; model?: string } | null
    if (got?.error) throw new AskError(`viaSocket: ${got.error}`, false)
    if (got?.text !== undefined) {
      if (got.usage && got.text.trim()) reportUsage({ by: o.by, what: o.what, usage: got.usage, model: got.model, threadId: params.threadId, auto: o.auto })
      return got.text
    }
    if (fromHistory !== null) {
      misses++
      console.warn(`[ai] no usage for ${o.by.name} ${o.what}`)
      return fromHistory
    }
    throw new AskError(`no answer from viaSocket after ${Math.round(limit / 60_000)} minutes`, true)
  } finally {
    offStop()
    if (!keep) off?.()
    else { // the answer still comes (viaSocket cannot cancel): charge only the share up to the stop, then stop listening
      const at = stoppedAt(o.run)!, end = setTimeout(() => off?.(), limit)
      end.unref?.() // never keeps the process up on its own
      take = (e: LiveEvent) => {
        const data = e.response?.data, about = data?.message_id ?? e.message_id
        if (about && about !== messageId) return
        if (e.success === false || e.error) { clearTimeout(end); return off?.() }
        if (data?.content === undefined || e.response?.function_call) return
        clearTimeout(end); off?.()
        const share = stoppedShare(sentAt, at, Date.now()), usage = e.response?.usage
        if (usage && share > 0 && String(data.content).trim()) {
          const ev = { by: o.by, what: share < 1 ? `${o.what}, stopped` : o.what, usage: share < 1 ? scaledUsage(usage, share) : usage, model: data.model, threadId: params.threadId, auto }
          try { inWorkspace(here, me, () => reportUsage(ev)) } catch (err) { console.error("[ai] stopped charge", (err as Error).message) }
        }
      }
    }
  }

  /** The run was stopped: what it was answering is withdrawn on this thread; the work ends here as Stopped. */
  function stopHere(at: number) {
    keepWithdrawn(o.run!, params.threadId, typeof params.message === "string" ? params.message : "")
    return new Stopped(at)
  }
}

const nap = (ms: number) => new Promise<void>(r => setTimeout(r, ms))

// ---------- the live channel, one socket per workspace ----------
// Our own client (`rtlayer.ts`, P124): never rtlayer-client's per-org cache, so a workspace's socket carries only its own
// pass. The socket lives as long as it is used: it reconnects and renews its pass in place, keeping every listener in
// flight, and closes after 5 idle minutes, when it leaves this map. Two calls at once share one socket: the map holds the
// promise before anything is awaited.
type Channel = { socket: LiveSocket; readonly prefix: string }
const channels = new Map<string, Promise<Channel>>()

async function channel(): Promise<Channel> {
  const id = workspaceId(), cur = channels.get(id)
  if (cur) {
    const c = await cur.catch(() => null)
    if (c && !c.socket.closed) return c
    if (channels.get(id) !== cur) return channel() // someone else replaced it meanwhile: use theirs
    channels.delete(id)
  }
  const next: Promise<Channel> = openChannel(id, () => { if (channels.get(id) === next) channels.delete(id) }) // idle: leaves the map
  channels.set(id, next)
  next.catch(() => { if (channels.get(id) === next) channels.delete(id) })
  return next
}

async function openChannel(id: string, onIdle: () => void): Promise<Channel> {
  const here = ws() // a fresh pass later (a reconnect, the renewal) is fetched for this workspace, whoever's request is running
  let pass = await livePass()
  // The socket alone decides when a pass is due (40 h; 48 h valid) and asks with `fresh`, so it clears its own due flag
  // and re-arms its clocks on every fresh pass, whatever reconnect fetched it.
  const socket = openSocket(async fresh => {
    if (fresh) {
      const next = await inWorkspace(here, undefined, () => livePass())
      // the prefix is this viaSocket user's and has not changed between passes (checked 27 Nov on new space); if it ever
      // does, new listeners take the new one and the change is logged (channels joined under the old one stay as they are)
      if (next.channelPrefix !== pass.channelPrefix) console.warn("[ai] live channel prefix changed with a fresh pass")
      pass = next
    }
    return liveUrl(pass)
  }, onIdle)
  const c: Channel = { socket, get prefix() { return pass.channelPrefix } }
  await socket.ready() // open, or given up after 5 s (answers then come from history)
  return c
}

/** Makes the socket and gets the workspace's pass; stand-ins in tests (`liveForTest`). */
type Pass = { orgId: string; serviceId: string; token: string; channelPrefix: string }
let openSocket = (address: (fresh: boolean) => Promise<string>, onIdle: () => void) => new LiveSocket(address, { onIdle })
let livePass = (): Promise<Pass> => workspace().ai.rtlayerToken()
export function liveForTest(o: { socket: typeof openSocket; pass: () => Promise<Pass> }) {
  openSocket = o.socket; livePass = o.pass; channels.clear()
}
/** The workspace's live channel (its socket and channel prefix): askAI, Captain's chat and browser runs listen on it. */
export const liveChannel = async () => { const { socket, prefix } = await channel(); return { client: socket, prefix } }

/** The live socket of one viaSocket user, for the operator's chat check: null when none is open now. */
export async function liveState(vsUser: string) {
  const cur = channels.get(vsUser)
  if (!cur) return null
  const c = await cur.catch((e: Error) => ({ error: e.message.slice(0, 160) }))
  return "error" in c ? c : c.socket.state()
}

/** The real viaSocket, for the workspace. */
function live(): AiDeps {
  const ai = workspace().ai
  return {
    send: p => ai.send(p),
    history: id => ai.history(id),
    async listen(threadId, cb) {
      const { socket, prefix } = await channel()
      const sub = socket.on(prefix + threadId, (raw: unknown) => {
        try { cb(typeof raw === "string" ? JSON.parse(raw) : raw as LiveEvent) } catch { /* not JSON: not ours */ }
      })
      await socket.ready() // open, so the join has gone out (rtlayer sends no ack); 5 s at most, then history
      return () => sub.remove()
    },
  }
}

/** Listens on a thread's live channel through the server's one shared client (for Chief's streamed chat). Returns a stop function. */
export const listenThread = (threadId: string, cb: (e: LiveEvent) => void) => live().listen(threadId, cb)
