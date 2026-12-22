// Open: one line saying why, and a button to the screen. The host navigates.
import { ArrowRight } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import type { WidgetView } from "../../types"

const View: WidgetView<{ label: string; path: string; why?: string }> = ({ props, act }) => (
  <Card size="sm">
    <CardContent className="flex flex-row items-center gap-3">
      <p className="min-w-0 flex-1 text-muted-foreground">{props.why || "Open it to see or change it."}</p>
      <Button size="sm" onClick={() => act("open", props.path)}>{props.label}<ArrowRight /></Button>
    </CardContent>
  </Card>
)
export default View
