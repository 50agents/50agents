// Result: the receipt of something done: what, where, a link.
import { CircleAlert, CircleCheck, ExternalLink } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import type { WidgetView } from "../../types"

const View: WidgetView<{ title: string; where?: string; detail?: string; url?: string; ok?: boolean }> = ({ props }) => {
  const failed = props.ok === false, url = props.url && /^https?:\/\//.test(props.url) ? props.url : undefined
  return (
    <Card size="sm">
      <CardContent className="flex flex-row items-start gap-3">
        {failed ? <CircleAlert className="mt-0.5 size-5 shrink-0 text-destructive" /> : <CircleCheck className="mt-0.5 size-5 shrink-0 text-muted-foreground" />}
        <div className="min-w-0 flex-1">
          <p className="font-medium">{props.title}</p>
          {props.where && <p className="text-muted-foreground">{props.where}</p>}
          {props.detail && <p className="mt-1 whitespace-pre-wrap">{props.detail}</p>}
        </div>
        {url && <Button asChild size="sm" variant="outline"><a href={url} target="_blank" rel="noreferrer">Open<ExternalLink /></a></Button>}
      </CardContent>
    </Card>
  )
}
export default View
