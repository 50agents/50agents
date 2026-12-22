// Choices: tap one to pick it (tap again to clear), then Send (D363: a tap never sends on its own). Nothing is picked at
// first. Inside one answer with other question cards, the answer's one Send answers sends it with the rest (gather.tsx).
import { Check } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import type { WidgetView } from "../../types"
import { useDraft } from "../../draft"
import { SendRow, useGather } from "../../gather"

const View: WidgetView<{ question?: string; options: string[] }> = ({ props, act }) => {
  // kept per chat until it is gone, so a reload still shows what was picked and sent (D364: done stays done)
  const [pick, setPick] = useDraft<string>("choices", props, () => "")
  const text = !pick ? "" : props.question ? `${props.question.replace(/[?:.]+$/, "")}: ${pick}` : pick
  const gathered = useGather({ done: pick ? 1 : 0, total: 1, text })
  return (
    <div className="flex flex-col gap-3">
      {props.question && <p className="text-sm font-medium">{props.question}</p>}
      <div role="radiogroup" aria-label={props.question} className="flex flex-wrap gap-2">
        {props.options.map(o => (
          <Button key={o} type="button" role="radio" aria-checked={pick === o} size="sm" variant="outline"
            className={cn("h-auto min-h-9 rounded-full px-3.5 py-1.5 whitespace-normal", pick === o && "border-primary bg-primary/10 text-foreground hover:bg-primary/15")}
            onClick={() => setPick(pick === o ? "" : o)}>
            {pick === o && <Check className="size-4" aria-hidden="true" />}{o}
          </Button>
        ))}
      </div>
      {!gathered && <SendRow done={pick ? 1 : 0} total={0} ready={!!pick} label="Send" onSend={() => act("choose", pick)} />}
    </div>
  )
}
export default View
