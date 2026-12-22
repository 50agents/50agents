// The browser's half of analytics: starts posthog-js (loaded on its own, after the app is up), identifies the person and
// sends the events. PostHog must never break the app: every call here is wrapped, a script that fails to load or is
// blocked only means nothing is sent, and `track` never throws and never waits.
import { api } from "@/lib/api"
import { API_HOST, UI_HOST, cleanEvent, cleanPerson, scrubCapture, type EventName } from "./props"

type Ctx = { enabled: boolean; key?: string; id?: string; workspace?: string; touch?: Record<string, string>; person?: Record<string, unknown>; signedUp?: boolean }
type Ph = typeof import("posthog-js").default
type Sent = [event: string, props: Record<string, unknown>, at?: string]

let ph: Ph | null = null
let ctx: Ctx | null = null
let started = false
let queue: Sent[] = []
const MAX_QUEUE = 50

function send(ph: Ph, [event, props, at]: Sent) {
  try { ph.capture(event, props, at ? { timestamp: new Date(at) } : undefined) } catch { /* never breaks the app */ }
}

/** Sends one of the 8 events (props cut to the allowed ones). Held until PostHog has started; dropped when it is off. */
export function track(event: EventName, props: Record<string, unknown> = {}, at?: string) {
  try {
    if (ctx && !ctx.enabled) return
    const p = cleanEvent(event, props)
    if (!p) return
    if (event === "draft_sent" && p.utm_content === undefined && ctx?.touch?.utm_content) p.utm_content = ctx.touch.utm_content
    if (ph) return send(ph, [event, p, at])
    if (queue.length < MAX_QUEUE) queue.push([event, p, at])
  } catch { /* never breaks the app */ }
}

async function drain() {
  try {
    if (!ph) return
    const { events } = await api<{ events: { id: number; event: string; props: Record<string, unknown>; at: string }[] }>("analytics/pending")
    if (!events.length) return
    for (const e of events) track(e.event as EventName, e.props, e.at)
    await api("analytics/ack", { body: { ids: events.map(e => e.id) } })
  } catch { /* the next tick tries again */ }
}

/** Starts analytics once per page load. Safe to call again; never throws. */
export async function startAnalytics() {
  if (started || typeof window === "undefined") return
  started = true
  try {
    ctx = await api<Ctx>("analytics/context")
    if (!ctx.enabled || !ctx.id || !ctx.key) { queue = []; return }
    const { default: posthog } = await import("posthog-js")
    posthog.init(ctx.key, {
      api_host: API_HOST,
      ui_host: UI_HOST,
      persistence: "localStorage+cookie",
      person_profiles: "identified_only",
      disable_session_recording: true, // privacy: replay stays off, and would need masking
      autocapture: { dom_event_allowlist: ["click"], element_allowlist: ["a", "button"], capture_copied_text: false },
      capture_pageview: "history_change",
      capture_pageleave: false,
      mask_all_text: true, mask_all_element_attributes: true,
      disable_surveys: true,
      before_send: scrubCapture, // addresses cut to utm_* and lv, no words from the page, no keys outside the allow-list
    })
    posthog.identify(ctx.id, cleanPerson(ctx.person))
    if (ctx.workspace) posthog.group("workspace", ctx.workspace)
    ph = posthog
    for (const s of queue) send(posthog, s)
    queue = []
    // the sign-up, once, by the server's say
    if (ctx.signedUp) {
      const r = await api<{ ok: boolean; touch?: Record<string, string>; last?: Record<string, string>; draft?: boolean }>("analytics/signed-up", { body: {} }).catch(() => null)
      if (r?.ok) track("signed_up", { ...r.touch, ...r.last, draft_present: r.draft ?? new URLSearchParams(location.search).has("draft") })
    }
    void drain()
    setInterval(() => { if (!document.hidden) void drain() }, 20_000)
    document.addEventListener("visibilitychange", () => { if (!document.hidden) void drain() })
  } catch (err) {
    ph = null; queue = []
    console.warn("[analytics] not started:", (err as Error).message)
  }
}
