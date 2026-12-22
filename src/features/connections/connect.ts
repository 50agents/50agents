// connectApp(slug): opens viaSocket's Connect popup for one app and saves the connection. Any screen or widget can call it.
import { connect, loadConnectScript, type ViaSocketConnectError } from "viasocket-apps/browser"
import { api, refresh } from "@/lib/api"

type Start = { token: string; serviceId: string; needsSignIn: boolean; authId?: string }
export type ConnectOutcome = { connected: true; id: number; slug: string; name: string; closeWindow?: true } | { connected: false; error?: string }
/** An app by its slug (from code, Chief), a new connection by catalog id (search, "add another"), or one existing connection to sign in to again (reconnect, update access). */
export type AppRef = { slug: string } | { serviceId: string } | { conn: number }

const key = (a: AppRef) => ("slug" in a ? `slug=${encodeURIComponent(a.slug)}` : "conn" in a ? `conn=${a.conn}` : `service=${encodeURIComponent(a.serviceId)}`)
const ready = new Map<string, Promise<Start>>()

/** Fetches what the popup needs ahead of the click, so the browser lets the popup open. Call it when a Connect button shows. */
export function prepareConnect(app: AppRef): Promise<Start> {
  const k = key(app)
  if (!ready.has(k)) {
    loadConnectScript().catch(() => {})
    const p = api<Start>(`connections/start?${k}`)
    p.catch(() => ready.delete(k))
    ready.set(k, p)
    setTimeout(() => ready.delete(k), 10 * 60_000) // shortcut: assumes the token outlives 10 minutes; refetch sooner if viaSocket shortens it
  }
  return ready.get(k)!
}

const saveOnce = (serviceId: string, authId: string, replaces?: number) =>
  api<{ id: number; slug: string; name: string }>("connections/connected", { body: { serviceId, authId, replaces } }).finally(() => refresh("connections"))
/** The sign-in already worked, so a failed save is retried once (saving is idempotent), then said plainly, never as a raw status (P28). */
export const SAVE_FAILED = "Your sign-in worked, but it could not be saved here. Try again."
async function save(serviceId: string, authId: string, replaces?: number) {
  try { return await saveOnce(serviceId, authId, replaces) }
  catch {
    await new Promise(r => setTimeout(r, 1500))
    try { return await saveOnce(serviceId, authId, replaces) } catch { throw Object.assign(new Error(SAVE_FAILED), { code: "save" }) }
  }
}

/** Waits for `p`, or stops when `signal` aborts or `timeoutMs` passes, whichever comes first. */
export async function untilDone<T>(p: Promise<T>, { signal, timeoutMs }: { signal?: AbortSignal; timeoutMs: number }): Promise<T | "stopped" | "timeout"> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const stop = new Promise<"stopped" | "timeout">(done => {
    timer = setTimeout(() => done("timeout"), timeoutMs)
    if (signal?.aborted) done("stopped")
    signal?.addEventListener("abort", () => done("stopped"), { once: true })
  })
  return Promise.race([p, stop]).finally(() => clearTimeout(timer))
}

/** Raw failures ("Request failed (500)", a stack's words) become one plain sentence; our own sentences pass through. */
export const plain = (m?: string) => (!m || /request failed|\b[45]\d\d\b|error:|exception|failed to fetch|networkerror/i.test(m) ? "Connecting did not finish. Try again." : m)

/** A connection row as the list answers it (the fields the wait needs). */
export type Row = { id: number; serviceId: string; slug: string; name: string; status: string; updatedAt?: string }
/**
 * P44: viaSocket's own sign-in window can stay on "Setting up your connection" after the sign-in worked (its result never
 * reaches this page), while viaSocket already lists the connection and our sync adopts it. The connection that came of
 * this sign-in, from the list before and now: a new working one of that app, or (signing in again) the same one refreshed.
 */
export function appeared(before: Row[], now: Row[], want: { serviceId: string; conn?: number }): Row | null {
  const was = new Map(before.map(r => [r.id, r]))
  if (want.conn !== undefined) {
    const r = now.find(x => x.id === want.conn), b = was.get(want.conn)
    return r && r.status === "ok" && (b?.status !== "ok" || (r.updatedAt && r.updatedAt !== b?.updatedAt)) ? r : null
  }
  // a new working one, or (signing in again to an account already connected, 21 Nov: the wait ran to its 3 minutes
  // because no new row ever came) one of that app that turned working or was refreshed
  return now.find(r => r.serviceId === want.serviceId && r.status === "ok" && (!was.has(r.id) || was.get(r.id)!.status !== "ok" || (!!r.updatedAt && r.updatedAt !== was.get(r.id)!.updatedAt))) ?? null
}
/** How often the list is read while the sign-in window is open. */
export const LIST_EVERY_MS = 1500

/** How long to wait for the sign-in window before giving up (the person can stop sooner). */
export const SIGN_IN_WAIT_MS = 3 * 60_000

/**
 * Connects (or reconnects in place) one app. Resolves when connected, cancelled, stopped or failed; never throws.
 * `signal` lets the screen stop waiting; after `timeoutMs` it stops by itself. A sign-in finished after either is still saved.
 */
export async function connectApp(app: AppRef | string, opts: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<ConnectOutcome> {
  const ref = typeof app === "string" ? { slug: app } : app
  try {
    const s = await prepareConnect(ref)
    ready.delete(key(ref)) // the auth_id for reconnecting changes after this: fetch fresh next time
    const replaces = "conn" in ref ? ref.conn : undefined
    if (!s.needsSignIn) return { connected: true, ...(await save(s.serviceId, "NoAuth")) }
    let gaveUp = false
    const later = (authId: string) => save(s.serviceId, authId, replaces).catch(() => {})
    // read alongside the window, never before it: the popup opens at once (it used to wait about a second for this)
    const beforeP = api<Row[]>("connections").catch(() => [] as Row[])
    const signIn = connect({ embedToken: s.token, serviceId: s.serviceId, authId: s.authId, onLateSuccess: r => { later(r.authId) } })
    signIn.then(r => { if (gaveUp) later(r.authId) }, () => {})
    // P44: the window may never report back though the connection was made; the list (synced from viaSocket) says so
    let looking = true
    const listed = new Promise<{ row: Row }>(done => {
      const look = async () => {
        if (!looking) return
        const before = await beforeP
        // a quick look at viaSocket's own list; the full list only once something new is there (slow)
        const got = await api<{ pending?: true; rows?: Row[] }>("connections/catch", { body: { serviceId: s.serviceId, ...(replaces ? { conn: replaces } : {}) } }).catch((): { pending?: true; rows?: Row[] } => ({ pending: true }))
        const row = got.rows ? appeared(before, [...before.filter(r => r.serviceId !== s.serviceId), ...got.rows], { serviceId: s.serviceId, conn: replaces }) : null
        if (row && looking) return done({ row })
        setTimeout(look, LIST_EVERY_MS)
      }
      setTimeout(look, LIST_EVERY_MS)
    })
    const r = await untilDone<{ authId: string } | { row: Row }>(Promise.race([signIn, listed]), { signal: opts.signal, timeoutMs: opts.timeoutMs ?? SIGN_IN_WAIT_MS }).finally(() => { looking = false })
    if (r === "stopped") { gaveUp = true; return { connected: false } }
    if (r === "timeout") { gaveUp = true; return { connected: false, error: "The sign-in did not finish. Try Connect again." } }
    if ("row" in r) { gaveUp = true; refresh("connections"); return { connected: true, id: r.row.id, slug: r.row.slug, name: r.row.name, closeWindow: true } }
    return { connected: true, ...(await save(s.serviceId, r.authId, replaces)) }
  } catch (err) {
    const e = err as ViaSocketConnectError
    if (e.code === "closed") return { connected: false }
    if ((e.code as string) === "save") return { connected: false, error: SAVE_FAILED }
    return { connected: false, error: e.code === "unavailable" || /blocked/i.test(e.message) ? "The sign-in window was blocked. Allow pop-ups for this site and try again." : plain(e.message) }
  }
}
