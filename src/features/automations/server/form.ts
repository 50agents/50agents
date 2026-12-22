// A form-link start (D334, D335, 26 Nov 2026): an automation that starts when an outside form or tool sends an entry to an
// address. During set-up the draft gets a viaSocket flow with a webhook start whose one step posts what arrives to our catch
// hook (the pattern of Agents' harness/webhook.ts callStep); the hook keeps the first entry only, and that entry becomes the
// start's sample. On Build it the same flow is kept (the address never changes) and its step is replaced by the compiled steps.
// Public endpoint: the secret is random, only its hash is kept, the comparison is constant-time, an entry's content is never
// logged, and an entry is data, fenced wherever an AI reads it. Pure apart from the store and the stand-in flows in FlowDeps.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto"
import { PUBLIC_URL } from "@/server/env"
import { catchHookHeader } from "@/server/tools"
import * as S from "./store"

/** The header that carries the draft's own secret (the scope header x-50agents-form only finds the workspace). */
export const CATCH_HEADER = "x-50agents-catch"
export const MAX_ENTRY_BYTES = 20 * 1024
/** At most one entry request a second per draft. */
export const MIN_GAP_MS = 1000
/** After this long with no entry the card shows the fallback link more strongly; the card reads it. */
export const FALLBACK_AFTER_MS = 10 * 60_000
/** The fixed start of an outside call's draft flow in the store (one per draft). */
export const N = 0
/** The address a flow answers on (the line Agents' webhook.ts has too; not imported from its harness). */
export const addressOf = (script: string) => `https://flow.sokt.io/func/${script}`

const sha = (v: string) => createHash("sha256").update(v).digest()
export const secretHash = (secret: string) => sha(secret).toString("hex")
/** Constant-time: both sides are hashed first, so length never shows. */
const sameSecret = (given: string, wantHash: string) => timingSafeEqual(sha(given), Buffer.from(wantHash, "hex"))
export const newSecret = () => randomBytes(32).toString("hex")

/** The flow step's code: stands alone, our hook's address and both headers baked in, the call's body passed on as the entry. */
export function catchStep(draft: string, secret: string, url = PUBLIC_URL, header = catchHookHeader(draft)) {
  return `const r = await fetch(${JSON.stringify(`${url}/hooks/automations/catch/${draft}`)}, { method: "POST", headers: { "content-type": "application/json", "x-50agents-form": ${JSON.stringify(header)}, ${JSON.stringify(CATCH_HEADER)}: ${JSON.stringify(secret)} }, body: JSON.stringify({ entry: context?.req?.body ?? null }) });
return { ok: r.ok, status: r.status };`
}

/** What the address needs from viaSocket's flows; the tests pass stand-ins. */
export type FormDeps = {
  token: () => Promise<string>
  create: (token: string, title: string, description: string) => Promise<string>
  webhookStart: (token: string, script: string) => Promise<unknown>
  steps: (token: string, script: string, code: string) => Promise<unknown>
  enable: (script: string) => Promise<unknown>
  disable: (script: string) => Promise<unknown>
  remove: (script: string) => Promise<unknown>
}
/** viaSocket's flows, loaded when first needed (flows.ts reaches viaSocket; the tests never load it). */
export async function liveDeps(): Promise<FormDeps> {
  const F = await import("./flows")
  const { workspace } = await import("@/server/viasocket")
  return {
    token: () => F.flowToken(),
    create: (t, title, description) => F.createFlow(t, title, description),
    webhookStart: (t, script) => F.setTrigger(t, script, { triggerType: "webhook" }),
    steps: (t, script, code) => F.saveSteps(t, script, [{ stepname: "catch_entry", code, service_action_functions: [] }]),
    enable: script => workspace().enableFlow(script),
    disable: script => workspace().disableFlow(script),
    remove: script => workspace().deleteFlow(script),
  }
}
let deps: FormDeps | null = null
/** The flows the form address uses; tests set stand-ins, else viaSocket's own. */
export const useDeps = (d: FormDeps | null) => { deps = d }
export const flowDeps = async () => deps ?? liveDeps()

/** The draft's address, made once (a retry or a second build for the same draft gets the same one). Free on viaSocket; a
 *  refused step removes the half-made flow and says why. */
export async function ensureAddress(draft: string, name: string, d?: FormDeps): Promise<{ script: string; address: string }> {
  const had = S.draftFlowOf(draft, N)
  if (had) return { script: had.script, address: addressOf(had.script) }
  const f = d ?? await flowDeps()
  const token = await f.token()
  const script = await f.create(token, `${name.slice(0, 60)}: its address`, "Catches one test entry from your form, then runs the automation.")
  const secret = newSecret()
  try {
    await f.webhookStart(token, script)
    await f.steps(token, script, catchStep(draft, secret))
    await f.enable(script)
  } catch (err) { await f.remove(script).catch(() => null); throw new Error(`viaSocket could not make its address: ${String((err as Error).message).slice(0, 160)}`) }
  try { S.addDraftFlow(draft, N, script, secretHash(secret)) } catch (err) { await f.remove(script).catch(() => null); throw err }
  return { script, address: addressOf(script) }
}

/** Deletes a draft's flow in viaSocket and its row (a dropped or replaced draft). A flow viaSocket refuses to delete keeps its
 *  row, so the next pass tries again. */
export async function dropAddress(draft: string, d?: FormDeps): Promise<boolean> {
  const had = S.draftFlowOf(draft, N)
  if (!had) return true
  try { await (d ?? await flowDeps()).remove(had.script) } catch (err) { console.warn(`[automations] could not end a draft's address: ${(err as Error).message}`); return false }
  S.dropDraftFlow(draft)
  return true
}
/** The pass every 30 s: drafts that were dropped or replaced, or never built within a day, lose their address. Their count. */
export async function cleanAddresses(d?: FormDeps, now = Date.now()): Promise<number> {
  let n = 0
  for (const draft of S.strandedDraftFlows(new Date(now - 86_400_000).toISOString())) if (await dropAddress(draft, d)) n++
  return n
}

/** What came in, as an object the steps read as event.<field>: an object as it is, a list as { items }, a plain value as
 *  { value }; nothing (null, {}, "") is no entry. */
export function entryOf(raw: unknown): Record<string, unknown> | null {
  if (raw === null || raw === undefined || raw === "") return null
  const o = Array.isArray(raw) ? { items: raw } : typeof raw === "object" ? raw as Record<string, unknown> : { value: raw }
  return Object.keys(o).length ? o : null
}

const lastAt = new Map<string, number>()
/** At most one request a second per draft; the requests it refuses are not kept. */
export function underRate(draft: string, now = Date.now()) {
  if (lastAt.size > 2000) for (const [k, t] of lastAt) if (now - t > MIN_GAP_MS) lastAt.delete(k)
  const last = lastAt.get(draft)
  if (last !== undefined && now - last < MIN_GAP_MS) return false
  lastAt.set(draft, now)
  return true
}
export const resetRate = () => lastAt.clear()

/** The body as text up to the limit; null when it is larger (the rest is never read). */
export async function readCapped(req: Request, max = MAX_ENTRY_BYTES): Promise<string | null> {
  const len = Number(req.headers.get("content-length"))
  if (Number.isFinite(len) && len > max) return null
  if (!req.body) return ""
  const reader = req.body.getReader(), chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > max) { await reader.cancel().catch(() => {}); return null }
    chunks.push(value)
  }
  return Buffer.concat(chunks).toString("utf8")
}

export type Caught = { status: 200 | 404 | 413 | 429; body: { ok: boolean; kept?: boolean; error?: string } }
/** What the catch hook does with one request. The secret is checked first and a wrong or missing one is a 404 (nothing
 *  says an address exists); then the rate; then the size. Only the first entry is kept, the rest are ignored until it is
 *  built. Never logs the entry. `read` gives the body as text, or null when it is over the limit. */
export async function catchEntry(draft: string, given: string | undefined, read: () => Promise<string | null>, now = Date.now()): Promise<Caught> {
  const want = S.secretHashOf(draft, N)
  if (!want || !given || !sameSecret(given, want)) return { status: 404, body: { ok: false, error: "Not found." } }
  if (!underRate(draft, now)) return { status: 429, body: { ok: false, error: "Too many requests; one a second." } }
  const text = await read()
  if (text === null) return { status: 413, body: { ok: false, error: "That entry is too large." } }
  let entry: Record<string, unknown> | null = null
  try { entry = entryOf((JSON.parse(text) as { entry?: unknown } | null)?.entry) } catch { /* not readable: no entry (never logged) */ }
  if (!entry) return { status: 200, body: { ok: true, kept: false } }
  return { status: 200, body: { ok: true, kept: S.keepFirstEntry(draft, N, JSON.stringify(entry), new Date(now).toISOString()) } }
}

// ---------- what the card shows ----------
export type Row = { label: string; value: string }
const MAX_ROWS = 30
const text = (v: unknown, n = 200) => { const t = v === null || v === undefined ? "" : typeof v === "string" ? v : typeof v === "object" ? JSON.stringify(v) : String(v); return t.length > n ? `${t.slice(0, n)}…` : t }
/** The entry as label and value rows: each top-level key, and one level of nesting flattened as parent.child. Deeper values
 *  and lists are shown as short text. Pure; tested in form.test.ts. */
export function rowsOf(entry: unknown): Row[] {
  const out: Row[] = []
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return out
  for (const [k, v] of Object.entries(entry as Record<string, unknown>)) {
    if (v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length) {
      for (const [k2, v2] of Object.entries(v as Record<string, unknown>)) out.push({ label: `${k}.${k2}`.slice(0, 80), value: text(v2) })
    } else out.push({ label: k.slice(0, 80), value: text(v) })
    if (out.length >= MAX_ROWS) break
  }
  return out.slice(0, MAX_ROWS)
}

/** A field name as the steps can read it (event.<name>): letters, digits, space, dash, underscore; never a dot. */
export const FIELD = /^[A-Za-z0-9_ -]{1,60}$/
/** The names the person listed, cleaned: trimmed, valid, once each, 30 at most. */
export const fieldsOf = (v: unknown): string[] => [...new Set((Array.isArray(v) ? v : []).map(x => String(x ?? "").trim()).filter(x => FIELD.test(x)))].slice(0, 30)
/** A made-up entry in the shape the person listed. Never marked real by the caller. */
export const madeUp = (fields: string[]): Record<string, string> => Object.fromEntries(fields.map(f => [f, `(made-up ${f})`]))

/** Entry text for an AI to read: marked as data from outside, behind a marker it cannot guess (the same shape as Agents'). */
export function fencedEntry(entry: unknown, max = 2000, marker = `DATA-${randomBytes(6).toString("hex")}`) {
  const t = JSON.stringify(entry, (_k, v) => (typeof v === "string" && v.length > 200 ? `${v.slice(0, 200)}…` : v)) ?? ""
  const clean = (t.length > max ? `${t.slice(0, max)}…(cut)` : t).replace(/(<{3,}|>{3,}|\[\/?DATA-[0-9a-f]+\])/gi, m => m.replace(/[<>[\]]/g, "·"))
  return `[${marker}]\n${clean}\n[/${marker}]`
}
/** The paths of an entry the builder may plan from: only names a step can read, so a key never carries words. */
export const entryPaths = (paths: string[]) => paths.filter(p => p.split(".").every(x => FIELD.test(x)))
