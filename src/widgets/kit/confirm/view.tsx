// Confirm: one action waiting for a yes.
import { Button } from "@/components/ui/button"
import { Card, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import type { WidgetView } from "../../types"

const View: WidgetView<{ title: string; detail?: string; approve?: string }> = ({ props, act }) => (
  <Card size="sm">
    <CardHeader><CardTitle>{props.title}</CardTitle>{props.detail && <CardDescription className="whitespace-pre-wrap">{props.detail}</CardDescription>}</CardHeader>
    {/* X4: actions on the right, one primary, the other ghost before it */}
    <CardFooter className="justify-end gap-2"><Button variant="ghost" onClick={() => act("decline", props.title)}>Decline</Button><Button onClick={() => act("approve", props.title)}>{props.approve || "Approve"}</Button></CardFooter>
  </Card>
)
export default View
