// P154: when a widget cannot be drawn ("This part could not be shown"), why, and the shape of what it was given, for the crash
// log. Never the text itself: an AI agent's cards hold senders and subjects (the crash log keeps no message content, crashlog.ts).
// Pure and client-safe, tested in fallback.test.ts.
import type { WidgetSchema, WidgetSpec } from "./types"

export type Why = "unknown type" | "missing prop" | "wrong value type" | "crashed" | "bad JSON"

/** A value's shape: its kind and size, never its contents (strings as their length, arrays as their length and first item). */
export function shapeOf(v: unknown, depth = 0): unknown {
  if (v === null) return "null"
  if (Array.isArray(v)) return depth > 2 ? `array(${v.length})` : { array: v.length, first: v.length ? shapeOf(v[0], depth + 1) : undefined }
  if (typeof v === "object") return depth > 2 ? "object" : Object.fromEntries(Object.entries(v as Record<string, unknown>).slice(0, 12).map(([k, x]) => [k.slice(0, 40), shapeOf(x, depth + 1)]))
  if (typeof v === "string") return `string(${v.length})`
  return typeof v
}

/** Why a spec does not fit its schema: unknown type, required props missing, or an array prop that is not one. */
export function whyNot(spec: WidgetSpec, schema: WidgetSchema | undefined): { why: Why; missing?: string[]; wrong?: string[] } | null {
  if (!schema) return { why: "unknown type" }
  const s = schema.props as { required?: string[]; properties?: Record<string, { type?: string }> }
  const props = (spec.props ?? {}) as Record<string, unknown>
  const missing = (s.required ?? []).filter(k => props[k] == null)
  if (missing.length) return { why: "missing prop", missing }
  const wrong = Object.entries(s.properties ?? {}).filter(([k, p]) => props[k] != null && p.type === "array" && !Array.isArray(props[k])).map(([k]) => k)
  return wrong.length ? { why: "wrong value type", wrong } : null
}

/** The crash-log entry for one fallback, at most 2 KB. */
export function fallbackEntry(spec: WidgetSpec, why: { why: Why; missing?: string[]; wrong?: string[]; error?: string }, where: string) {
  const entry = { type: String(spec?.type ?? "").slice(0, 40), ...why, ...(why.error ? { error: why.error.slice(0, 200) } : {}), where: where.slice(0, 120), shape: shapeOf(spec?.props) }
  let json = JSON.stringify(entry)
  if (json.length > 2048) json = JSON.stringify({ ...entry, shape: "too large" })
  return JSON.parse(json) as Record<string, unknown>
}

const sent = new Set<string>()
/** Posts one fallback to the crash log, once per spec and reason per page load, at most 10 per load; never throws. */
export function reportFallback(spec: WidgetSpec, why: { why: Why; missing?: string[]; wrong?: string[]; error?: string }) {
  try {
    const where = typeof location !== "undefined" ? location.pathname.replace(/[a-z]+-[a-z0-9]{8,}/gi, ":id") : ""
    const entry = fallbackEntry(spec, why, where), key = JSON.stringify(entry)
    if (sent.has(key) || sent.size >= 10) return
    sent.add(key)
    void fetch("/api/admin/widget-fallback", { method: "POST", headers: { "content-type": "application/json" }, body: key, credentials: "same-origin" }).catch(() => {})
  } catch { /* reporting never breaks a screen */ }
}
