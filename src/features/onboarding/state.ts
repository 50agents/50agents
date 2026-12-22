// Where a workspace is in onboarding (pure, tested in state.test.ts). The steps fill only from what really happened.
//   new     : nothing made yet; the Start here block shows
//   live    : the first agent went live while new; the block says so once, until Close
//   closed  : done and closed; never shows again
//   skipped : the person skipped it; Undo brings it back while nothing is live
//   old     : the workspace had work before onboarding existed (a live agent or a task); never shows

export type Status = "new" | "live" | "closed" | "skipped" | "old"
export type Signals = { connected: boolean; result: boolean; live: { id: string; name: string } | null; anyWork: boolean }
export type Row = { status: Status; agentId: string | null; agentName: string | null }

/** The row after this look at the workspace; null when it is unchanged. */
export function next(row: Row | null, s: Signals): Row | null {
  if (!row) return s.anyWork ? { status: "old", agentId: null, agentName: null } : { status: "new", agentId: null, agentName: null }
  if (row.status === "new" && s.live) return { status: "live", agentId: s.live.id, agentName: s.live.name }
  return null
}

/** Skip from new; Undo of a skip goes back to new, or straight to live when an agent went live meanwhile. */
export function skip(row: Row, on: boolean, s: Signals): Row | null {
  if (on && row.status === "new") return { ...row, status: "skipped" }
  if (!on && row.status === "skipped") return s.live ? { status: "live", agentId: s.live.id, agentName: s.live.name } : { ...row, status: "new" }
  return null
}

export const close = (row: Row): Row | null => (row.status === "live" ? { ...row, status: "closed" } : null)

export const steps = (s: Signals) => ({ connected: s.connected, result: s.result || !!s.live, live: !!s.live })
