// List: rows with a title, a line under it, and a link when there is one.
import { ExternalLink } from "lucide-react"
import type { WidgetView } from "../../types"

const safe = (u?: string) => (u && /^https?:\/\//.test(u) ? u : undefined)
const View: WidgetView<{ title?: string; items: { title: string; sub?: string; url?: string }[] }> = ({ props }) => (
  <div className="flex flex-col gap-1.5">
    {props.title && <p className="text-sm font-medium">{props.title}</p>}
    <div className="divide-y rounded-xl border text-sm">
      {props.items.map((it, i) => {
        const url = safe(it.url), body = <><span className="min-w-0 flex-1"><span className="block font-medium">{it.title}</span>{it.sub && <span className="block text-muted-foreground">{it.sub}</span>}</span>{url && <ExternalLink className="mt-0.5 size-4 shrink-0 text-muted-foreground" />}</>
        return url ? <a key={i} href={url} target="_blank" rel="noreferrer" className="flex gap-3 px-3.5 py-2.5 hover:bg-muted/50">{body}</a> : <div key={i} className="flex gap-3 px-3.5 py-2.5">{body}</div>
      })}
    </div>
  </div>
)
export default View
