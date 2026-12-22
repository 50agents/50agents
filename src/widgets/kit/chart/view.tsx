// Chart (X5, D364, canvas KitShow "Chart"): Captain's numbers drawn with the kit's one chart drawing (chart-draw.tsx, shared with
// Apps' chart blocks). A pie draws as the donut, its slices in a few neutral tints (DESIGN.md: ink, no rainbow). Nothing to tap.
import { ChartDraw, type ChartGroup } from "../../chart-draw"
import { formatsOf, groupsOf, pieGroups, type Point, type Unit } from "./points"
import type { WidgetView } from "../../types"

/** Six neutral slice shades, darkest first: a pie never has more (`pieGroups`), so no two slices share one. */
const TINTS = [100, 78, 58, 42, 28, 16].map(p => (p === 100 ? "var(--foreground)" : `color-mix(in oklab, var(--foreground) ${p}%, var(--background))`))

const View: WidgetView<{ title: string; kind: "line" | "bars" | "pie"; points: Point[]; unit?: Unit; currency?: string; note?: string }> = ({ props }) => {
  const got = groupsOf(props.points), { more, dropped } = got
  const groups = props.kind === "pie" ? pieGroups(got.groups) : got.groups
  const { fmt, axis, whole } = formatsOf(props.unit, props.currency)
  const title = String(props.title ?? "").slice(0, 120)
  const order = new Map(groups.map((g, i) => [g.key, i]))
  const colourOf = (g: ChartGroup) => TINTS[(order.get(g.key) ?? 0) % TINTS.length]
  const left = [more && `${more} more not shown`, dropped && `${dropped} without a number left out`].filter(Boolean).join(" · ")
  return (
    <figure className="flex flex-col gap-3 rounded-2xl border bg-background p-4 md:p-5">
      <figcaption className="text-sm font-medium">{title}</figcaption>
      {groups.length ? <ChartDraw kind={props.kind === "pie" ? "donut" : props.kind === "line" ? "line" : "bars"} groups={groups} label={title} fmt={fmt} axis={axis} whole={whole} colourOf={colourOf} />
        : <p className="py-8 text-center text-sm text-muted-foreground">No numbers to draw.</p>}
      {(props.note || left) && <p className="text-xs text-muted-foreground">{[props.note && String(props.note).slice(0, 200), left].filter(Boolean).join(" · ")}</p>}
    </figure>
  )
}
export default View
