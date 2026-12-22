// Stats: a few numbers, each with its label.
import { Card, CardContent } from "@/components/ui/card"
import type { WidgetView } from "../../types"

const View: WidgetView<{ items: { label: string; value: string; note?: string }[] }> = ({ props }) => (
  <div className="grid grid-cols-2 gap-2 sm:grid-cols-[repeat(auto-fit,minmax(9rem,1fr))]">
    {props.items.map((s, i) => (
      <Card key={i} size="sm" className="gap-1">
        <CardContent className="flex flex-col gap-0.5"><span className="text-muted-foreground">{s.label}</span><span className="text-xl font-semibold tabular-nums">{String(s.value)}</span>{s.note && <span className="text-xs text-muted-foreground">{s.note}</span>}</CardContent>
      </Card>
    ))}
  </div>
)
export default View
