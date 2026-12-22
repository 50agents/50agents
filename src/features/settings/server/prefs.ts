// Care's rules and the workspace (name, time zone): small values kept in kv, each read through a helper other features
// call (Care: careRules(); Tasks and Agents: workspaceTz()). Defaults are what those features do today.
import { kv } from "@/server/db"

export type CareRules = {
  /** Run a failed run again once when the cause was passing (a timeout, a restart). */
  rerun: boolean
  /** Fix an agent's instructions on its own: a version, tested with one run, kept only if it works, with Undo. */
  fix: boolean
  /** An agent that keeps failing: ask the person to pause it, or pause it alone and say so. */
  pause: "ask" | "alone"
  /** Grow: Care suggests one change at a time to the person's agents (a Needs you item each). */
  grow: boolean
}
export const CARE_DEFAULT: CareRules = { rerun: true, fix: true, pause: "ask", grow: true }
export const careRules = (): CareRules => ({ ...CARE_DEFAULT, ...kv.get<Partial<CareRules>>("settings:care", {}) })
export function setCareRules(p: Partial<Record<keyof CareRules, unknown>>): CareRules | string {
  const next = careRules()
  if (p.rerun !== undefined) { if (typeof p.rerun !== "boolean") return "rerun is true or false"; next.rerun = p.rerun }
  if (p.fix !== undefined) { if (typeof p.fix !== "boolean") return "fix is true or false"; next.fix = p.fix }
  if (p.grow !== undefined) { if (typeof p.grow !== "boolean") return "grow is true or false"; next.grow = p.grow }
  if (p.pause !== undefined) { if (p.pause !== "ask" && p.pause !== "alone") return "pause is ask or alone"; next.pause = p.pause }
  kv.set("settings:care", next)
  return next
}

/** Today's zone until the person sets one (Tasks' and Agents' shortcut). */
export const TZ_DEFAULT = process.env.WORKSPACE_TZ || "UTC"
export type Workspace = { name: string; tz: string }
export const workspace = (): Workspace => ({ name: "", tz: TZ_DEFAULT, ...kv.get<Partial<Workspace>>("settings:workspace", {}) })
export const workspaceTz = () => workspace().tz
const validTz = (tz: string) => { try { new Intl.DateTimeFormat("en", { timeZone: tz }); return true } catch { return false } }
export function setWorkspace(p: { name?: unknown; tz?: unknown }): Workspace | string {
  const next = workspace()
  if (p.name !== undefined) { if (typeof p.name !== "string" || p.name.length > 80) return "The name is up to 80 characters."; next.name = p.name.trim() }
  if (p.tz !== undefined) { if (typeof p.tz !== "string" || !validTz(p.tz)) return "That is not a time zone (try Asia/Kolkata or Europe/London)."; next.tz = p.tz }
  kv.set("settings:workspace", next)
  return next
}
