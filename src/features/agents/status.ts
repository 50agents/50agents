// What an agent is doing, in one line and one face mood, everywhere it is listed (Home, sidebar, board, its header),
// and the board's order and search. Pure: no screens, so a test can read it.
import type { Mood } from "@/face"
import type { AgentCard } from "./parts"

/** Sleeping when paused, busy while it runs or is built, sad when broken or its last run failed, happy for 15 minutes after a good run. */
export const moodOf = (a: AgentCard): Mood =>
  a.held ? "sad" : a.status === "paused" ? "sleep" : a.status === "building" || a.last?.status === "running" ? "busy" : a.status === "broken" || a.last?.status === "failed" ? "sad"
  : a.last?.status === "done" && Date.now() - new Date(a.last.at).getTime() < 15 * 60_000 ? "happy" : ""

export const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
/** "tomorrow 9:00 AM" in the middle of a sentence. */
export const whenIn = (iso: string) => when(iso).replace(/^(Today|Tomorrow|Yesterday)/, w => w.toLowerCase())
export function when(iso: string) {
  const d = new Date(iso), today = new Date()
  const days = Math.round((new Date(today.toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 86_400_000)
  return days === 0 ? `Today ${clock(iso)}` : days === 1 ? `Yesterday ${clock(iso)}` : days === -1 ? `Tomorrow ${clock(iso)}`
    : `${d.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })} ${clock(iso)}`
}

/** A run the person stopped (its recap, set by Agents' runAgent), apart from one a spending limit stopped. */
export const byYou = (recap: string | null | undefined) => recap === "Stopped by you."

/** Its state first (P16: a paused agent read "Last run did not work" on Home): being built, paused, then
 *  what is happening now (working, waits on you), then how its last run went. */
export function statusLine(a: Pick<AgentCard, "status" | "last" | "nextRunAt" | "when" | "held" | "draft">): { text: string; tone: "success" | "warning" | "destructive" | "info" | "muted" } {
  const waits = a.last?.waits ? (a.last.waits === 1 ? "1 thing waits on you" : `${a.last.waits} things wait on you`) : ""
  if (a.status === "building") return { text: "Being built", tone: "info" }
  // held by the product (an automation paused at 0 credits, D214), apart from the person's own pause
  if (a.held) return { text: a.held, tone: "warning" }
  if (a.draft) return { text: "Draft: not live yet", tone: "info" }
  if (a.status === "paused") return waits ? { text: `Paused · ${waits}`, tone: "warning" } : { text: "Paused", tone: "muted" }
  if (a.last?.status === "running") return { text: "Working now", tone: "info" }
  if (waits) return { text: waits, tone: "warning" }
  if (a.status === "broken" || a.last?.status === "failed") return { text: "Last run did not work", tone: "destructive" }
  // the person's own Stop: quiet, never a warning or a failure
  if (a.last?.status === "stopped" && byYou(a.last.recap)) return { text: "Last run stopped by you", tone: "muted" }
  // a spending limit stopped it: its reason, not a failure
  if (a.last?.status === "stopped") return { text: a.last.recap || "Stopped at its credit limit", tone: "warning" }
  return { text: a.nextRunAt ? `Next run: ${when(a.nextRunAt)}` : a.when, tone: "success" }
}

/** The board: paused agents and apps last, each group in its own order; a search keeps the ones whose
 *  name or job holds every word typed. */
export function boardOrder<T extends Pick<AgentCard, "status" | "name" | "job">>(list: T[], query = ""): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const found = words.length ? list.filter(a => { const t = `${a.name} ${a.job}`.toLowerCase(); return words.every(w => t.includes(w)) }) : list
  return [...found.filter(a => a.status !== "paused"), ...found.filter(a => a.status === "paused")]
}
