// What Settings uses from other features, only through helpers they export on purpose (never their tables): Needs you
// (a change Chief proposes waits for the person's tap), Activity (a receipt for every change), Agents (names, and
// rescheduleAll when the time zone changes).
// Loaded by path, so Settings runs (with less) when one is missing.
import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"
import type { NeedItem } from "@/server/feature"

type Needs = {
  openNeed: (item: NeedItem) => string
  closeNeed?: (id: string, note?: string) => boolean
  openNeedsOf?: (feature: string) => { id: string; kind: string }[]
}
type Activity = { receipt: (r: { agent: string; what: string; quiet?: boolean }) => void }
type Agents = {
  getAgent?: (id: string) => { id: string; name: string; kind: string } | undefined
  allAgents?: () => { id: string; name: string; kind: string }[]
  /** Moves every stored next run time to the workspace's (new) zone. */
  rescheduleAll?: () => unknown
}
export type Deps = { needs: Needs | null; activity: Activity | null; agents: Agents | null }

const here = import.meta.dirname
async function load<T>(rel: string): Promise<T | null> {
  const file = path.join(here, "../..", rel)
  if (!fs.existsSync(file)) return null
  try { return (await import(pathToFileURL(file).href)) as T } catch (err) { console.error(`[settings] ${rel} did not load`, err); return null }
}
let cache: Promise<Deps> | undefined
export const deps = () => (cache ??= Promise.all([load<Needs>("needs/server.ts"), load<Activity>("activity/server.ts"), load<Agents>("agents/server.ts")])
  .then(([needs, activity, agents]) => ({ needs, activity, agents })))

/** Tests only. */
export const depsForTest = (d: Partial<Deps>) => { cache = Promise.resolve({ needs: null, activity: null, agents: null, ...d }) }
