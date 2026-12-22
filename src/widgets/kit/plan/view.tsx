// Plan: what will keep running, step by step, to approve before it is built.
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { AppLogo } from "../../app-logo"
import type { WidgetView } from "../../types"

const View: WidgetView<{ title: string; summary?: string; steps: string[]; apps?: string[]; asksFirst?: string[] }> = ({ props, act }) => (
  <Card size="sm">
    <CardHeader><CardTitle>{props.title}</CardTitle>{props.summary && <CardDescription>{props.summary}</CardDescription>}</CardHeader>
    <CardContent className="flex flex-col gap-4">
      <ol className="flex list-decimal flex-col gap-1.5 pl-5">{props.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
      {!!props.apps?.length && <div className="flex flex-wrap items-center gap-1.5 text-muted-foreground">Uses {props.apps.map(a => <Badge key={a} variant="secondary" className="gap-1"><AppLogo name={a} size={14} />{a}</Badge>)}</div>}
      {!!props.asksFirst?.length && <p className="text-muted-foreground">Asks you first: {props.asksFirst.join(", ")}</p>}
    </CardContent>
    {/* X4: actions on the right, one primary, the other ghost before it */}
    <CardFooter className="justify-end gap-2"><Button variant="ghost" onClick={() => act("change", props.title)}>Change something</Button><Button onClick={() => act("approve", props.title)}>Build it</Button></CardFooter>
  </Card>
)
export default View
