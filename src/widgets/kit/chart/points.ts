// The chart widget's numbers, made safe to draw (pure, tested in points.test.ts): at most 12 points (the rest counted, never
// drawn), a value that is not a finite number left out, a negative one drawn at 0 (Apps' clamp), labels as plain short text.
import type { ChartGroup } from "../../chart-axis"

export const MAX_POINTS = 12
export type Point = { label: unknown; value: unknown }
export type Unit = "count" | "money" | "percent"

export function groupsOf(points: Point[] | undefined): { groups: ChartGroup[]; more: number; dropped: number } {
  const ok = (points ?? []).map((p, i) => ({ p, i, n: typeof p?.value === "number" ? p.value : typeof p?.value === "string" && p.value.trim() !== "" ? Number(p.value) : NaN }))
    .filter(x => Number.isFinite(x.n))
  const dropped = (points?.length ?? 0) - ok.length
  const groups = ok.slice(0, MAX_POINTS).map(x => ({ key: `p${x.i}`, label: String(x.p.label ?? "").replace(/\s+/g, " ").trim().slice(0, 40) || `Point ${x.i + 1}`, value: Math.max(0, x.n) }))
  return { groups, more: Math.max(0, ok.length - MAX_POINTS), dropped }
}

/** How a value reads in full (`fmt`) and on the axis (`axis`); counts keep whole numbers on the axis. */
export function formatsOf(unit: Unit | undefined, currency?: string) {
  const cur = typeof currency === "string" && /^[A-Za-z]{3}$/.test(currency) ? currency.toUpperCase() : "USD"
  const nf = (o: Intl.NumberFormatOptions) => { const f = new Intl.NumberFormat(undefined, o); return (v: number) => f.format(v) }
  if (unit === "money") return { fmt: nf({ style: "currency", currency: cur, maximumFractionDigits: 2 }), axis: nf({ style: "currency", currency: cur, notation: "compact", maximumFractionDigits: 1 }), whole: false }
  if (unit === "percent") return { fmt: (v: number) => `${nf({ maximumFractionDigits: 1 })(v)}%`, axis: (v: number) => `${nf({ maximumFractionDigits: 0 })(v)}%`, whole: false }
  return { fmt: nf({ maximumFractionDigits: 2 }), axis: nf({ notation: "compact", maximumFractionDigits: 1 }), whole: unit === "count" }
}

/** A pie keeps at most `PIE_MAX` slices, each its own shade: the first five as given, the rest summed into one "Other" (an "Other"
 *  already there is folded into it). Neutral tints stop being told apart past six (seen at 375 and 1280, 30 Nov). */
export const PIE_MAX = 6
export function pieGroups(groups: ChartGroup[]): ChartGroup[] {
  if (groups.length <= PIE_MAX) return groups
  const keep = groups.slice(0, PIE_MAX - 1), rest = groups.slice(PIE_MAX - 1)
  return [...keep, { key: "other", label: "Other", value: rest.reduce((t, g) => t + g.value, 0) }]
}
