// Transfer card (X7, D362): the ask in a quote, one line "From <chat> · for <name>", one button "Ask <name>". Nothing else (the team's taste, P157).
// What it shows and what its tap opens come from OUR SERVER, never from the props as written: a model can write a transfer card in its answer, so
// the card asks `POST /api/chief/transfer` (target and source real, named from their own records, the ask whole, P70) and draws the answer; a card
// the server refuses is "This part could not be shown." The tap is the person's: it opens that chat with the ask already sent (`startChat`, the
// ask waits in this tab's sessionStorage for 2 minutes and is taken once).
import { useEffect, useState } from "react"
import { ArrowRight } from "lucide-react"
import { api } from "@/lib/api"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { startChat } from "@/features/chief/start"
import type { TransferProps, WidgetView } from "../../types"

const checked = new Map<string, Promise<TransferProps | null>>()
/** The card as the server says it is, once per card per page load (a redraw never asks again); null when the server refuses it. */
function verify(p: TransferProps): Promise<TransferProps | null> {
  const key = JSON.stringify({ ask: p.ask, why: p.why, to: p.to, from: p.from })
  if (!checked.has(key)) checked.set(key, api<{ ok: boolean; props?: TransferProps }>("chief/transfer", { body: { ask: p.ask, why: p.why, to: p.to, from: p.from } })
    .then(r => (r.ok && r.props ? r.props : null)).catch(() => { checked.delete(key); return null }))
  return checked.get(key)!
}

const View: WidgetView<TransferProps> = ({ props }) => {
  const [v, setV] = useState<TransferProps | null | undefined>(undefined)
  const key = JSON.stringify([props.ask, props.to, props.from])
  useEffect(() => { let on = true; setV(undefined); void verify(props).then(r => { if (on) setV(r) }); return () => { on = false } }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  if (v === undefined) return null // being checked: nothing drawn yet
  if (v === null) return <p className="text-sm text-muted-foreground italic">This part could not be shown.</p>
  const to = v.toName || "Captain", from = v.from.name || "Captain"
  return (
    <Card size="sm">
      <CardContent className="flex flex-col gap-3">
        <blockquote className="max-h-48 overflow-auto border-l-2 pl-3 text-sm whitespace-pre-line">{v.ask}</blockquote>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
          <p className="min-w-0 text-xs text-muted-foreground">From {from} · for {to}</p>
          <Button size="sm" className="shrink-0 self-end sm:self-auto" onClick={() => { startChat(v.to, v.ask, { from: v.from }) }}>Ask {to}<ArrowRight /></Button>
        </div>
      </CardContent>
    </Card>
  )
}
export default View
