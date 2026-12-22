// The chart drawing, shared by app screens (Apps' ChartPart, `features/apps/blocks-view.tsx`) and Captain's chat (`kit/chart`).
// Moved unchanged from Apps' B2 blocks (X5, 30 Nov; manager's contract): it only draws a list of { key, label, value }; what the
// groups are (an app's records by a field or by week) stays with its caller. 50agents look (DESIGN.md): ink, hairlines.
import { useLayoutEffect, useRef, useState } from "react"
import { axisTicks, labelShown, type ChartGroup } from "./chart-axis"

export type { ChartGroup }

/** The block's own width, so the SVG draws at real pixels (text stays its size at 375 and at 1280). */
export function useChartWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null), [w, setW] = useState(600)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === "undefined") return
    const ro = new ResizeObserver(([e]) => setW(Math.max(240, Math.floor(e.contentRect.width))))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, w]
}

export function ChartPlot({ groups, kind, w, fmt, axis, label, whole }: { groups: ChartGroup[]; kind: "bars" | "line" | "area"; w: number; fmt: (v: number) => string; axis: (v: number) => string; label: string; whole: boolean }) {
  const H = 200, top = 18, left = 40, right = 8
  const bottom0 = 26
  const iw = Math.max(40, w - left - right), n = Math.max(1, groups.length)
  const { max, ticks } = axisTicks(Math.max(0, ...groups.map(g => g.value)), whole), slot = iw / n
  const y = (v: number) => top + ih - (Math.max(0, v) / max) * ih, x = (i: number) => left + slot * (i + 0.5)
  const barW = Math.min(44, slot * 0.62), showValues = slot >= 34
  // a value over its bar: whole when the slot is wide, compact ("$46K") when it is narrow, none when narrower still
  const tag = (v: number) => (slot >= 72 ? fmt(v) : axis(v))
  // labels thin out when the slots are narrow, so they never overlap (a phone with 12 groups)
  const every = slot >= 44 ? 1 : slot >= 22 ? 2 : 3, chars = Math.max(3, Math.floor((slot * every) / 6.5))
  // P178b: a label that does not fit wraps onto two lines at its spaces (the last one cut with "…"); the full text is in its tooltip
  const wrap = (s: string): string[] => {
    if (s.length <= chars) return [s]
    const words = s.split(/\s+/), out: string[] = []
    let cur = ""
    for (const w of words) { if (cur && `${cur} ${w}`.length > chars && out.length < 1) { out.push(cur); cur = w } else cur = cur ? `${cur} ${w}` : w }
    out.push(cur)
    return out.map(l => (l.length > chars ? `${l.slice(0, chars - 1)}…` : l))
  }
  const shownLabels = groups.map((g, i) => (labelShown(i, n, every) ? wrap(g.label) : null))
  const bottom = shownLabels.some(l => l && l.length > 1) ? bottom0 + 12 : bottom0
  const ih = H - top - bottom
  const pts = groups.map((g, i) => [x(i), y(g.value)] as const)
  const linePath = pts.map(([px, py], i) => `${i ? "L" : "M"}${px.toFixed(1)},${py.toFixed(1)}`).join(" ")
  return (
    <svg width={w} height={H} viewBox={`0 0 ${w} ${H}`} role="img" aria-label={`${label}: ${groups.map(g => `${g.label} ${fmt(g.value)}`).join(", ")}`} className="block max-w-full overflow-visible">
      {ticks.map(tv => { const t = tv / max; return (
        <g key={tv}>
          <line x1={left} x2={w - right} y1={top + ih * (1 - t)} y2={top + ih * (1 - t)} stroke="var(--border)" strokeWidth={1} />
          <text x={left - 8} y={top + ih * (1 - t)} dy="0.32em" textAnchor="end" className="fill-muted-foreground text-[10px] tabular-nums">{axis(tv)}</text>
        </g>
      ) })}
      {kind === "bars" && groups.map((g, i) => {
        const h = Math.max(0, top + ih - y(g.value)), bx = x(i) - barW / 2
        return (
          <g key={g.key}>
            <title>{`${g.label}: ${fmt(g.value)}`}</title>
            {h > 0 && <path d={roundTop(bx, y(g.value), barW, h, Math.min(5, barW / 2, h))} fill="currentColor" />}
            {showValues && g.value > 0 && <text x={x(i)} y={y(g.value) - 5} textAnchor="middle" className="fill-foreground text-[10px] font-medium tabular-nums">{tag(g.value)}</text>}
          </g>
        )
      })}
      {kind === "area" && <path d={`${linePath} L${x(n - 1).toFixed(1)},${top + ih} L${x(0).toFixed(1)},${top + ih} Z`} fill="currentColor" opacity={0.1} />}
      {kind !== "bars" && <path d={linePath} fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />}
      {kind !== "bars" && pts.map(([px, py], i) => (
        <g key={groups[i].key}>
          <title>{`${groups[i].label}: ${fmt(groups[i].value)}`}</title>
          <circle cx={px} cy={py} r={kind === "line" ? 3.5 : 2.5} fill="var(--background)" stroke="currentColor" strokeWidth={2} />
          {showValues && kind === "line" && groups[i].value > 0 && <text x={px} y={py - 9} textAnchor="middle" className="fill-foreground text-[10px] font-medium tabular-nums">{tag(groups[i].value)}</text>}
        </g>
      ))}
      {groups.map((g, i) => { const ls = shownLabels[i]; return ls ? <text key={g.key} x={x(i)} y={H - 8 - (ls.length - 1) * 12} textAnchor="middle" className="fill-muted-foreground text-[10px]"><title>{g.label}</title>{ls.map((t, k) => <tspan key={k} x={x(i)} dy={k ? 12 : 0}>{t}</tspan>)}</text> : null })}
    </svg>
  )
}
/** A bar with its top corners rounded and its foot square on the axis. */
const roundTop = (x0: number, y0: number, w0: number, h0: number, r0: number) => {
  const [x, y, w, h, r] = [x0, y0, w0, h0, r0].map(n => Math.round(n * 10) / 10)
  return `M${x},${y + h} L${x},${y + r} Q${x},${y} ${x + r},${y} L${x + w - r},${y} Q${x + w},${y} ${x + w},${y + r} L${x + w},${y + h} Z`
}
export function ChartDonut({ groups, fmt, colourOf }: { groups: ChartGroup[]; fmt: (v: number) => string; colourOf?: (g: ChartGroup) => string | undefined }) {
  const total = groups.reduce((t, g) => t + g.value, 0), R = 62, C = 2 * Math.PI * R
  const colour = (g: ChartGroup) => colourOf?.(g) ?? "var(--muted-foreground)"
  let at = 0
  return (
    <div className="flex flex-col items-center gap-6 md:flex-row md:items-center">
      <svg width={168} height={168} viewBox="0 0 168 168" role="img" aria-label={groups.map(g => `${g.label} ${fmt(g.value)}`).join(", ")} className="shrink-0">
        <circle cx={84} cy={84} r={R} fill="none" stroke="var(--muted)" strokeWidth={22} />
        {total > 0 && groups.filter(g => g.value > 0).map(g => {
          const len = (g.value / total) * C, el = <circle key={g.key} cx={84} cy={84} r={R} fill="none" stroke={colour(g)} strokeWidth={22} strokeDasharray={`${len} ${C - len}`} strokeDashoffset={-at} transform="rotate(-90 84 84)"><title>{`${g.label}: ${fmt(g.value)}`}</title></circle>
          at += len
          return el
        })}
        <text x={84} y={80} textAnchor="middle" className="fill-foreground text-lg font-semibold tabular-nums">{fmt(total)}</text>
        <text x={84} y={98} textAnchor="middle" className="fill-muted-foreground text-[10px]">in all</text>
      </svg>
      <ul className="flex w-full min-w-0 flex-col divide-y text-sm">
        {groups.map(g => (
          <li key={g.key} className="flex items-center gap-2.5 py-2">
            <span className="size-2.5 shrink-0 rounded-full" style={{ background: colour(g) }} aria-hidden />
            <span className="min-w-0 flex-1 truncate">{g.label}</span>
            <span className="tabular-nums">{fmt(g.value)}</span>
            <span className="w-10 text-right text-xs text-muted-foreground tabular-nums">{total ? `${Math.round((g.value / total) * 100)}%` : "0%"}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** One chart at its own width: bars, a line, an area or a donut. `fmt` writes a value in full, `axis` short (default: compact
 *  numbers); `whole` keeps the axis to whole numbers (counts); `colourOf` gives a donut slice its colour. */
export function ChartDraw({ kind, groups, label, fmt = v => v.toLocaleString(), axis = v => new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 }).format(v), whole = false, colourOf }: {
  kind: "bars" | "line" | "area" | "donut"; groups: ChartGroup[]; label: string; fmt?: (v: number) => string; axis?: (v: number) => string; whole?: boolean; colourOf?: (g: ChartGroup) => string | undefined }) {
  const [ref, w] = useChartWidth<HTMLDivElement>()
  return <div ref={ref} className="min-w-0 text-foreground">{kind === "donut" ? <ChartDonut groups={groups} fmt={fmt} colourOf={colourOf} /> : <ChartPlot groups={groups} kind={kind} w={w} fmt={fmt} axis={axis} label={label} whole={whole} />}</div>
}
