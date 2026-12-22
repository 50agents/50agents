// Which agents the sidebar and the /agents filters show (D340, 26 Nov). Pure: no screens, so a test can read it.
type Row = { status: string; draft?: boolean; held?: string | null; last?: { waits?: number; status?: string } | null }
export type Pick = "live" | "paused" | "drafts" | "all"
export const PICKS: { key: Pick; label: string }[] = [{ key: "live", label: "Live" }, { key: "paused", label: "Paused" }, { key: "drafts", label: "Drafts" }, { key: "all", label: "All" }]

/** What is working: live, building or needing a look. Not paused by you, not a draft, not held. */
export const working = (a: Row) => !a.draft && !a.held && a.status !== "paused"
/** Whether the filter `pick` shows this agent. */
export const shows = (a: Row, pick: Pick) =>
  pick === "all" ? true : pick === "live" ? working(a) : pick === "drafts" ? !!a.draft : !a.draft && (a.status === "paused" || !!a.held)
/** The pick from `?show=`; with none (or a wrong one) Live, or All when nothing is live but agents exist. */
export function pickOf(search: string, list: Row[]): Pick {
  const v = new URLSearchParams(search).get("show")
  if (PICKS.some(p => p.key === v)) return v as Pick
  return list.length && !list.some(a => shows(a, "live")) ? "all" : "live"
}

// ---------- groups (D379, 30 Nov): several agents one job, shown as one (Automations' systems) ----------
/** A card's group, from `GET /api/agents` (`groupOf` in server.ts); absent for every agent not in one. */
export type Grp = { id: string; name: string; path: string; size: number }
export type Folded<T> = { agent: T; group?: undefined; parts?: undefined } | { group: Grp; parts: T[]; agent?: undefined }
/** The list with each group's cards folded into one row, at its first part's place, parts in list order. A list with no
 *  group comes back as one row per agent, in the same order. */
export function foldGroups<T extends object>(list: T[]): Folded<T>[] {
  const out: Folded<T>[] = [], at = new Map<string, { group: Grp; parts: T[] }>()
  for (const a of list) {
    const g = (a as { group?: Grp | null }).group
    if (!g) { out.push({ agent: a }); continue }
    const had = at.get(g.id)
    if (had) { had.parts.push(a); continue }
    const row = { group: g, parts: [a] }
    at.set(g.id, row); out.push(row)
  }
  return out
}
/** One row as the filters and the sidebar read it: an agent as it is; a group as one, so each pick counts it once. A part
 *  that is working and needs the person (it waits on them, or its last run failed or it is broken) keeps the group working
 *  and in Live, whatever its siblings are, so its badge never drops out of the sidebar (seam check, 30 Nov). Else a part
 *  not built yet makes it building; any draft makes it a draft; any held part holds it; any paused part pauses it; any
 *  broken one breaks it; else live. */
export function rowOf<T extends Row>(r: Folded<T>): Row {
  if (!r.group) return r.agent
  const p = r.parts
  const needs = p.filter(x => working(x) && (!!x.last?.waits || x.last?.status === "failed" || x.status === "broken"))
  if (needs.length) return { status: needs.some(x => x.status === "broken") ? "broken" : "live", draft: false, held: null }
  const status = p.some(x => x.status === "paused") ? "paused" : p.length < r.group.size || p.some(x => x.status === "building") ? "building" : p.some(x => x.status === "broken") ? "broken" : "live"
  return { status, draft: p.some(x => !!x.draft), held: p.find(x => x.held)?.held ?? null }
}
