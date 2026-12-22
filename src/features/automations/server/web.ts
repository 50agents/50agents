// One read path for an api step (D368 piece A; P143, 30 Nov). Both the build's test and a live run read the page here, on our
// server, through net.ts's `request` (the address checked where the connection is made, so a name that turns private is
// refused). A live run's flow never reads the page itself: it posts only { step } to our route (the tool step's route, with the
// same scoped header and per-build key, D375), and our server takes the address from the automation's own plan by the step's
// name. Before, the flow ran WEB_JS inside viaSocket, whose code step has no URL, TextDecoder or AbortSignal (probed 30 Nov),
// so every live read failed "it may not read this address" while the test, in our sandbox with URL, passed.
import vm from "node:vm"
import { netWords, request, type Send } from "../../agents/server/harness/net"
import { apiHostProblem, eachMax, WEB_EACH_MAX, WEB_JS, webHosts, type Plan, type Step } from "./plan"
import { okToolKey, staleStep, STALE_WORDS, underToolCaps, TOOL_PER_DAY, TOOL_PER_MINUTE } from "./tool"

export type WebItem = WebAnswer | { ok: false; i: number; error: string; host?: string }
/** What an api step with `each` answers (P179, D390): one result per address read, in the order of the list. */
export type WebEachAnswer = { count: number; failed: number; total: number; over: number; note?: string; results: WebItem[] }
export type WebAnswer = { status: number; ok: true; url: string; cut: boolean; chars?: number; title?: string; text?: string; json?: unknown }
type ApiStep = Extract<Step, { type: "api" }>

/** The one fixed address of an api step (a `{path}` part is refused by `check`, so this is the address as written). */
export const urlOf = (s: ApiStep): string => ("fixed" in s.url ? String(s.url.fixed ?? "") : "text" in s.url ? String(s.url.text ?? "") : "")

/** Reads one api step's address: WEB_JS's rules (the address rule on every hop, 3 redirects, 1 MB, 60,000 characters, 20 s
 *  across all hops), each hop through `send` (net.ts's `request` unless a test gives a stand-in). Throws the step's words. */
export async function readPage(url: string, as: "text" | "json", hosts: string[], send: Send = request, budgetMs = 20_000): Promise<WebAnswer> {
  const t0 = Date.now()
  const fetch = async (u: unknown, o: unknown) => {
    const left = budgetMs - (Date.now() - t0)
    if (left <= 0) throw new Error("it took too long")
    const headers = (o as { headers?: Record<string, string> } | undefined)?.headers
    let r: Awaited<ReturnType<Send>>
    try { r = await send(String(u), { method: "GET", headers, maxBytes: 1_000_000, timeoutMs: left }) }
    catch (err) {
      // the reason in words, never empty (29 Nov, live: an empty reason left the builder guessing for three tests)
      let host = ""
      try { host = new URL(String(u)).hostname } catch { /* said without */ }
      throw new Error(`${host || "the address"} could not be reached (${netWords(err)})`)
    }
    const text = r.body.toString("utf8")
    return { status: r.status, ok: r.status >= 200 && r.status < 300, headers: { get: (k: string) => { const v = r.headers[k.toLowerCase()]; return v === undefined ? null : Array.isArray(v) ? v.join(", ") : String(v) } }, body: null, text: async () => text }
  }
  // a context of its own per read (WEB_JS runs on our server now, where these exist): nothing is shared between reads
  const fn = vm.runInContext(WEB_JS, vm.createContext({ URL, TextDecoder, Date, Promise, Error, Number, String, RegExp, JSON, Math, Array, Object, fetch })) as (u: string, as: string, hosts: string[]) => Promise<WebAnswer>
  return fn(url, as, hosts)
}

/** Reads an api step of a plan the way a run and the test both do. */
export const readStep = (s: ApiStep, send?: Send, budgetMs?: number) => readPage(urlOf(s), s.as === "json" ? "json" : "text", webHosts(s.url), send, budgetMs)

/** An api step with `each` (P179, D390): five pages at a time, 35 s in all (the flow's own call gives up at 40 s and viaSocket stops a step at 58 s). */
export const WEB_EACH_AT_ONCE = 5, WEB_EACH_BUDGET_MS = 35_000
/** A page kept with others: its text cut here, its data refused over this size (25 whole pages in one answer is too much to hand on). */
const KEEP_TEXT = 20_000, KEEP_JSON = 100_000
/** Reads each address, every one under the same rule as a single read (public https, never an IP or a local name, the connect-time
 *  check in net.ts, every hop re-checked, redirects only to its own host or its www. twin, 20 s and 1 MB a page). At most
 *  WEB_EACH_MAX (the first ones, `over` says how many were left out); a page that fails is that item's error and never fails the
 *  others. The host allowed for an address is its own: the addresses are the person's data, so there is no list of hosts named in
 *  their words to hold them to, and the rule above is what stands between them and our network. The reason an address failed
 *  never repeats it (only its host name, which a URL parse has made safe). */
export async function readEach(urls: unknown, as: "text" | "json", total: unknown, send: Send = request, budgetMs = WEB_EACH_BUDGET_MS, max = WEB_EACH_MAX): Promise<WebEachAnswer> {
  const list = Array.isArray(urls) ? urls.slice(0, Math.max(1, Math.min(WEB_EACH_MAX, max))) : []
  const seen = Array.isArray(urls) ? urls.length : 0, said = Math.max(0, Math.min(1_000_000, Math.floor(Number(total)) || 0))
  const over = Math.max(0, Math.max(seen, said) - list.length)
  const t0 = Date.now(), results: WebItem[] = new Array(list.length)
  // the same address twice is read once (security review, 2 Dec: a list repeating one address 25 times would send 25 requests to a third party)
  const first = new Map<string, number>()
  const dup = list.map((x, i) => { if (typeof x !== "string") return -1; const k = x.trim(); const f = first.get(k); if (f === undefined) { first.set(k, i); return -1 } return f })
  const one = async (i: number): Promise<WebItem> => {
    const raw = list[i]
    let u: URL | null = null
    if (typeof raw === "string" && raw.length <= 2000) { try { u = new URL(raw.trim()) } catch { /* said below */ } }
    if (!u) return { ok: false, i, error: "that is not a web address (it must start with https://)" }
    const host = u.hostname.toLowerCase().replace(/\.$/, "")
    if (apiHostProblem(u)) return { ok: false, i, host, error: "it may not read this address" }
    const left = budgetMs - (Date.now() - t0)
    if (left <= 0) return { ok: false, i, host, error: "it took too long" }
    try {
      const a = await readPage(u.href, as, [host.replace(/^www\./, "")], send, Math.min(20_000, left))
      if (typeof a.text === "string" && a.text.length > KEEP_TEXT) { a.text = `${a.text.slice(0, KEEP_TEXT)}…`; a.chars = a.text.length; a.cut = true }
      if (a.json !== undefined && JSON.stringify(a.json).length > KEEP_JSON) return { ok: false, i, host, error: "its data is too big to keep with the others" }
      return a
    } catch (err) { return { ok: false, i, host, error: String((err as Error)?.message ?? err).slice(0, 200) } }
  }
  let next = 0
  await Promise.all(Array.from({ length: Math.min(WEB_EACH_AT_ONCE, list.length) }, async () => { for (;;) { const i = next++; if (i >= list.length) return; if (dup[i] < 0) results[i] = await one(i) } }))
  list.forEach((_, i) => { if (dup[i] >= 0) { const r = results[dup[i]]; results[i] = r.ok === true ? { ...r } : { ...r, i } } })
  const failed = results.filter(r => r.ok !== true).length
  return { count: results.length, failed, total: Math.max(seen, said), over, ...(over ? { note: `Read the first ${list.length} of ${Math.max(seen, said)} addresses; the other ${over} were not read.` } : {}), results }
}
/** The answer of an api step to what the flow sent: one page, or (with `each`) the addresses it found. The test and the route both come here. */
export const readAnswer = (s: ApiStep, body: { urls?: unknown; total?: unknown }, send?: Send, budgetMs?: number): Promise<WebAnswer | WebEachAnswer> =>
  s.each ? readEach(body.urls, s.as === "json" ? "json" : "text", body.total, send, budgetMs ?? WEB_EACH_BUDGET_MS, eachMax(s.each)) : readStep(s, send, budgetMs)

export type WebDeps = {
  automation: (id: string) => { kind: string; status: string; plan: Plan | null } | null
  running: (id: string) => boolean
  send?: Send
}
type Out = { status: 200 | 400 | 404 | 409 | 413 | 429 | 502; body: Record<string, unknown> }

/** The route's work for an api step: the same key and checks as a tool call, the address from the plan, never the body. */
export async function webCall(automation: string, key: string | undefined, raw: string | null, d: WebDeps): Promise<Out> {
  if (!okToolKey(automation, key)) return { status: 404, body: { ok: false, error: "not found" } }
  if (raw === null) return { status: 413, body: { ok: false, error: "Too much was sent." } }
  let body: { step?: unknown; urls?: unknown; total?: unknown }
  try { body = JSON.parse(raw) } catch { return { status: 400, body: { ok: false, error: "Send JSON: { step }." } } }
  const a = d.automation(automation)
  if (!a || a.kind !== "automation" || !a.plan) return { status: 404, body: { ok: false, error: "not found" } }
  if (a.status !== "live" && !d.running(automation)) return { status: 409, body: { ok: false, error: "This automation is not running, so it reads nothing." } }
  const s = a.plan.steps.find(x => x.type === "api" && x.name === body.step)
  if (!s || s.type !== "api") return { status: 404, body: { ok: false, error: "No such step." } }
  if (staleStep(automation, key, s)) return { status: 409, body: { ok: false, error: STALE_WORDS } }
  // the plan's address is checked again here (a plan saved before a rule changed): the same rule as `check`. With `each` the
  // addresses come from the flow (the items it found), so each is checked as it is read (`readEach`) and the call counts one
  // read per address in the caps
  let reads = 1
  if (s.each) {
    if (!Array.isArray(body.urls) || body.urls.some(x => typeof x !== "string")) return { status: 400, body: { ok: false, error: "Send JSON: { step, urls: [addresses] }." } }
    reads = Math.max(1, Math.min(WEB_EACH_MAX, eachMax(s.each), body.urls.length))
  } else {
    const url = urlOf(s)
    let ok = false
    try { ok = !/\{[^{}]*\}/.test(url) && !apiHostProblem(new URL(url)) } catch { /* not an address */ }
    if (!ok) return { status: 409, body: { ok: false, error: "it may not read this address" } }
  }
  if (!underToolCaps(automation, Date.now(), reads)) return { status: 429, body: { ok: false, error: `It read the web too often (${TOOL_PER_MINUTE} a minute, ${TOOL_PER_DAY} a day for one automation).` } }
  try { return { status: 200, body: { ok: true, answer: await readAnswer(s, body as { urls?: unknown; total?: unknown }, d.send) } } }
  catch (err) { return { status: 502, body: { ok: false, error: String((err as Error)?.message ?? err).slice(0, 300) } } }
}

/** The name of the step a hook body names, and whether that step is an api step in the plan (the route sends it here). */
export function isApiCall(plan: Plan | null | undefined, raw: string | null): boolean {
  if (!plan || raw === null) return false
  try { const b = JSON.parse(raw) as { step?: unknown }; return plan.steps.some(s => s.type === "api" && s.name === b.step) } catch { return false }
}
