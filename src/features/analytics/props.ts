// What may leave the app for PostHog, in one place for the server and the screens. Only the names and keys listed here
// go out; every value is a short plain string, a number or a boolean. No email, name, message text, app data or credential:
// anything else is dropped here, before it can be sent (src/features/analytics/props.test.ts proves it).

export const API_HOST = "/ingest" // our own path, which forwards to PostHog (server/ingest.ts)
export const UI_HOST = "https://us.posthog.com"

export const UTM_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_content"] as const
/** The first-touch fields kept on a person (and on `signed_up`): the four UTMs, the landing version and the referrer. */
export const TOUCH_KEYS = [...UTM_KEYS, "lv", "ref"] as const
/** The sign-up visit's own UTMs, on `signed_up` only (never on the person: first touch stays there). */
export const LAST_KEYS = ["last_utm_source", "last_utm_medium", "last_utm_campaign", "last_utm_content"] as const

/** The 8 events and the property keys each may carry (names fixed so the funnels hold: posthog-install.md, section B). */
export const EVENTS = {
  signed_up: [...TOUCH_KEYS, ...LAST_KEYS, "draft_present"],
  draft_sent: ["utm_content"],
  /** A prefilled draft from inside the app (an AI agent's "Give this to Captain", Tasks, Memory), not a search page's ask. */
  prefill_sent: [],
  captain_message_sent: ["thread_new"],
  connection_added: ["app"],
  build_created: ["kind"],
  run_completed: ["kind", "status"],
  activated: ["kind", "hours_since_signup"],
  credits_purchased: ["amount_usd"],
} as const satisfies Record<string, readonly string[]>
export type EventName = keyof typeof EVENTS
export const isEvent = (n: unknown): n is EventName => typeof n === "string" && Object.hasOwn(EVENTS, n)

/** What identify() may set on a person. */
export const PERSON_KEYS = ["workspace_id", "signup_date", ...TOUCH_KEYS] as const

const KINDS: Record<string, string> = { normal: "ai_agent", automation: "automation", browser: "browser_agent", app: "app" }
/** An agent kind in the words of the funnels; anything unknown is "other", never a name a person typed. */
export const kindWord = (kind: string | null | undefined) => KINDS[kind ?? ""] ?? "other"

// A value is a boolean, a finite number, or a short plain string with no "@" (an email), no runs of text with spaces and no
// line breaks. Message text, names and addresses do not fit that, so they never pass even under an allowed key.
const PLAIN = /^[\w.\-:/+]{1,120}$/
export function cleanValue(v: unknown): string | number | boolean | undefined {
  if (typeof v === "boolean") return v
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined
  if (typeof v === "string" && PLAIN.test(v) && !v.includes("@")) return v
  return undefined
}
function pick(allowed: readonly string[], props: Record<string, unknown> | undefined) {
  const out: Record<string, string | number | boolean> = {}
  for (const k of allowed) { const v = cleanValue(props?.[k]); if (v !== undefined) out[k] = v }
  return out
}
/** An event's properties, only its allowed keys with plain values; null for a name that is not one of the 8. */
export const cleanEvent = (event: string, props?: Record<string, unknown>) => (isEvent(event) ? pick(EVENTS[event], props) : null)
/** A person's properties for identify(): only the allowed keys with plain values. */
export const cleanPerson = (props?: Record<string, unknown>) => pick(PERSON_KEYS, props)

/** A referrer as `host/path`: no query, no fragment, no scheme (a search page's words stay out). */
export function refOf(url: string | null | undefined): string | undefined {
  try { const u = new URL(url ?? ""); return `${u.host}${u.pathname === "/" ? "" : u.pathname}`.slice(0, 120) || undefined } catch { return undefined }
}

/** A page address with only the website's own tracking left in its query (utm_*, lv): the ask in /chief/new?draft=… and
 *  anything else a person typed never goes to PostHog. Not a URL: returned unchanged. */
export function scrubUrl(v: string): string {
  try {
    const u = new URL(v)
    for (const k of [...u.searchParams.keys()]) if (!k.startsWith("utm_") && k !== "lv") u.searchParams.delete(k)
    u.hash = ""
    return u.toString()
  } catch { return v }
}
/** A click's element chain keeps the tags, classes and positions (which button) but not the words on them or any attribute. */
export const scrubChain = (chain: string) => chain.replace(/(?:text|attr__[\w-]+)="(?:[^"\\]|\\.)*"/g, "")
/** posthog-js's own keys without a `$`: without `distinct_id` and `token` PostHog rejects the event outright. */
const PH_OWN = new Set(["token", "distinct_id"])
const URLISH = /url|referrer|pathname|href/i
/** PostHog's before_send: one of the 8 events keeps only its allowed keys (and PostHog's own `$` ones); every event has
 *  its addresses scrubbed and the text of clicked things removed. Returns null to drop an event. */
export function scrubCapture<T extends { event: string; properties?: Record<string, unknown>; $set?: Record<string, unknown>; $set_once?: Record<string, unknown> }>(cp: T | null): T | null {
  if (!cp) return null
  const props: Record<string, unknown> = {}
  const allowed = isEvent(cp.event) ? (EVENTS[cp.event] as readonly string[]) : null
  for (const [k, v] of Object.entries(cp.properties ?? {})) {
    if (k === "$el_text" || k === "$elements" || k === "$exception_list") continue
    if (allowed && !k.startsWith("$") && !PH_OWN.has(k) && !allowed.includes(k)) continue
    props[k] = k === "$elements_chain" && typeof v === "string" ? scrubChain(v) : typeof v === "string" && URLISH.test(k) ? scrubUrl(v) : v
  }
  const person = (p?: Record<string, unknown>) => {
    if (!p) return undefined
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(p)) out[k] = (PERSON_KEYS as readonly string[]).includes(k) ? v : typeof v === "string" && URLISH.test(k) ? scrubUrl(v) : v
    for (const k of Object.keys(out)) if (/email|name|phone|message|text|password|token/i.test(k)) delete out[k]
    return out
  }
  return { ...cp, properties: props, ...(cp.$set ? { $set: person(cp.$set) } : {}), ...(cp.$set_once ? { $set_once: person(cp.$set_once) } : {}) }
}
