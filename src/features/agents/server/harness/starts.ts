// Stage 6 (22 Nov): an AI agent wakes on any app's start that viaSocket has, not only Gmail's new email. The starts and
// their fields come from viaSocket's real catalog through Automations' design module (loaded by path, as webhook.ts loads
// its flows), so a key Captain writes is checked against the catalog before anything is made (P70).
import path from "node:path"
import { pathToFileURL } from "node:url"
import fs from "node:fs"
import { rank } from "./find"

type Design = {
  appInfo: (slug: string) => Promise<{ slug: string; serviceId: string; name: string; actions: { key: string; name: string; description: string; type: "action" | "trigger" }[] } | null>
  fieldsOf: (serviceId: string, key: string, kind: "action" | "trigger") => Promise<{ key: string; label?: string; required?: boolean; help?: string; default?: unknown; preset?: unknown; options?: unknown[]; fromAccount?: boolean; shownWhen?: string }[]>
}
let design: Promise<Design | null> | undefined
const load = () => (design ??= (async () => {
  const file = path.join(import.meta.dirname, "../../../automations/server/design.ts")
  if (!fs.existsSync(file)) return null
  try { return (await import(pathToFileURL(file).href)) as Design } catch (err) { console.error("[agents] starts: design did not load", (err as Error).message); return null }
})())

/** The catalog reader (Automations' design module), or null when this copy has none. */
export const catalogOf = () => load()

export type Start = { app: string; event: string; name: string; fields: Record<string, string | number | boolean> }
/** For tests: what reads the catalog. */
export const setDesignForTest = (d: Design | null) => { design = Promise.resolve(d) }

/** An app's start an AI agent may wake on: the one asked for by key (checked against the catalog), Gmail's new email when
 *  none is asked for, and its required fields given. A sentence for Captain when it cannot: which starts exist, or which
 *  fields are missing. */
export async function startOf(app: string, event: string | undefined, given: Record<string, unknown> = {}, words = ""): Promise<Start | string> {
  const d = await load()
  if (!d) return "Waking on an app's events is not in this copy of the app; give it a schedule instead."
  const info = await d.appInfo(app).catch(() => null)
  if (!info) return `${app} is not an app viaSocket knows. Use the app's slug exactly as Connections lists it.`
  const starts = info.actions.filter(a => a.type === "trigger")
  if (!starts.length) return `${info.name} has no starts an AI agent can wake on. Give it a schedule instead (days and time).`
  const key = event?.trim() || (app === "gmail" ? "New_Email_Arrives" : "")
  const t = starts.find(s => s.key === key)
  if (!t) return `${key ? `${info.name} has no start "${key}". ` : `Say which ${info.name} start wakes it, in event. `}${startsList(starts, `${words} ${key}`)}`
  const fields = await d.fieldsOf(info.serviceId, t.key, "trigger").catch(() => [])
  const clean: Start["fields"] = {}
  for (const f of fields) {
    const v = given[f.key]
    if (v !== undefined && v !== null && v !== "" && ["string", "number", "boolean"].includes(typeof v)) clean[f.key] = typeof v === "string" ? v.slice(0, 500) : v as number | boolean
  }
  // blocking: a required field with nothing to fall back on. A fixed list of choices (Gmail's "thread": which emails count)
  // takes viaSocket's own default, as Gmail's watch has on live with no fields since 21 Nov; one from the account (a channel,
  // a sheet) must be given; a field shown only in one mode is not required in the others
  const missing = fields.filter(f => f.required && clean[f.key] === undefined && f.default === undefined && f.preset === undefined && !f.shownWhen
    && !(Array.isArray(f.options) && f.options.length && !f.fromAccount))
  if (missing.length) return `"${t.name}" needs ${missing.map(f => `${f.key}${f.label ? ` (${f.label}${f.help ? `: ${String(f.help).slice(0, 80)}` : ""})` : ""}`).join(", ")} in event_fields. Find the value in the person's app with a read (a channel's id, a sheet's id), or ask the person, then call again.`
  return { app, event: t.key, name: `${t.name} in ${info.name}`.slice(0, 80), fields: clean }
}

/** The start for a draft: on the app its words name; else, when an event key is given, on the first of its apps (at most 5)
 *  whose catalog has that start. Null when no app can be picked; a sentence for Captain when the catalog refuses. */
export async function startFor(named: string | null, apps: string[], event: string | undefined, given: Record<string, unknown>, words: string): Promise<Start | string | null> {
  if (named) return startOf(named, event, given, words)
  if (!event) return null
  let first: string | null = null
  for (const a of apps.slice(0, 5)) {
    const s = await startOf(a, event, given, words)
    if (typeof s !== "string") return s
    first ??= s
  }
  return first
}

/** Every start of an app, the ones that best match what the person said first (by words, as find_action ranks actions), the
 *  first ten with their names and the rest as keys only (stage 6 fix, 22 Nov: a list cut at 25 never showed Stripe's charges
 *  and payments, so Captain guessed a key that was refused). */
export function startsList(starts: { key: string; name: string; description?: string }[], words: string): string {
  const ranked = rank(starts, words)
  const top = ranked.slice(0, 10).map(s => `${s.key} (${s.name})`), rest = ranked.slice(10).map(s => s.key)
  return `Its starts, closest to what was asked first: ${top.join(", ")}${rest.length ? `. Also: ${rest.join(", ")}` : ""}.`.slice(0, 6000)
}
