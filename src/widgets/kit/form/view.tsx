// Form: several fields at once; Submit hands the host { label: value }.
// Taps first (Captain step 8, D329): a short select is a row of taps, several values a checklist, a date or time a pick.
// Sent once (D363, X1): nothing is picked for the person (a choice field opens empty whatever value the model gave),
// Send waits until every choice and pick is answered, and inside one answer with other cards the answer's one Send answers sends it.
import { Check } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"
import type { WidgetView } from "../../types"
import { useDraft } from "../../draft"
import { SendRow, useGather } from "../../gather"
import { asTaps, datetimeOut, joinPicks, picksOut, splitPicks } from "./values"
import { formLines, needsAnswer, startValue, type Field } from "./send"


const tap = (on: boolean) => cn("h-auto min-h-11 rounded-full px-4 py-2 whitespace-normal", on && "border-primary bg-primary/10 text-foreground hover:bg-primary/15")

function Taps({ id, options, value, onChange }: { id: string; options: string[]; value: string; onChange: (v: string) => void }) {
  return (
    <div id={id} role="radiogroup" className="flex flex-wrap gap-2">
      {options.map(o => <Button key={o} type="button" role="radio" aria-checked={value === o} variant="outline" size="sm" className={tap(value === o)} onClick={() => onChange(value === o ? "" : o)}>{o}</Button>)}
    </div>
  )
}

function Checklist({ id, options, value, onChange }: { id: string; options: string[]; value: string; onChange: (v: string) => void }) {
  const picked = splitPicks(options, value)
  const flip = (o: string) => { const next = new Set(picked); if (next.has(o)) next.delete(o); else next.add(o); onChange(joinPicks(options, next)) }
  const all = picked.size === options.length
  return (
    <div id={id} className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        {options.map(o => (
          <Button key={o} type="button" role="checkbox" aria-checked={picked.has(o)} variant="outline" size="sm" className={tap(picked.has(o))} onClick={() => flip(o)}>
            {picked.has(o) && <Check className="size-4" aria-hidden="true" />}{o}
          </Button>
        ))}
      </div>
      {options.length > 2 && <Button type="button" variant="link" size="sm" className="h-auto self-start p-0 text-muted-foreground" onClick={() => onChange(all ? "" : joinPicks(options, new Set(options)))}>{all ? "Clear all" : `Choose all ${options.length}`}</Button>}
    </div>
  )
}

const View: WidgetView<{ title?: string; submit?: string; fields: Field[] }> = ({ props, act }) => {
  // Kept per chat and per form until sent, so switching panels or reloading never loses what was typed (P29).
  const [v, setV] = useDraft<Record<string, string>>("form", props, () => Object.fromEntries(props.fields.map(f => [f.name, startValue(f)])))
  const set = (k: string) => (x: string) => setV(s => ({ ...s, [k]: x }))
  const out = (f: Field) => { const x = v[f.name] ?? ""; return f.kind === "datetime" ? datetimeOut(x) : f.kind === "multiselect" && f.options?.length ? picksOut(f.options, x) : x }
  const need = props.fields.filter(needsAnswer), done = need.filter(f => (v[f.name] ?? "").trim()).length
  const ready = need.length ? done === need.length : props.fields.some(f => (v[f.name] ?? "").trim())
  const gathered = useGather(need.length ? { done, total: need.length, text: ready ? formLines(props.fields, out) : "" } : { done: ready ? 1 : 0, total: 1, text: ready ? formLines(props.fields, out) : "" })
  return (
    <Card size="sm">
      {props.title && <CardHeader><CardTitle>{props.title}</CardTitle></CardHeader>}
      {/* the draft is kept after Send, so a reload shows the card as it was sent (D364: done stays done) */}
      <form onSubmit={e => { e.preventDefault(); if (ready && !gathered) act("submit", Object.fromEntries(props.fields.map(f => [f.label, out(f)]))) }} className="contents">
        <CardContent className="flex flex-col gap-5">
          {props.fields.map(f => {
            const id = `f-${f.name}`, value = v[f.name] ?? "", opts = f.options ?? []
            const multi = f.kind === "multiselect" && opts.length > 0
            return (
              <div key={f.name} role={multi || (f.kind === "select" && asTaps(opts)) ? "group" : undefined} aria-labelledby={`${id}-l`} className="flex flex-col gap-1.5">
                <Label id={`${id}-l`} htmlFor={id}>{f.label}</Label>
                {multi ? <Checklist id={id} options={opts} value={value} onChange={set(f.name)} />
                  : f.kind === "select" && opts.length && asTaps(opts) ? <Taps id={id} options={opts} value={value} onChange={set(f.name)} />
                  : (f.kind === "select" || f.kind === "multiselect") && opts.length ? (
                    <Select value={value} onValueChange={set(f.name)}><SelectTrigger id={id} className="w-full"><SelectValue placeholder="Pick one" /></SelectTrigger><SelectContent>{opts.map(o => <SelectItem key={o} value={o}>{o}</SelectItem>)}</SelectContent></Select>
                  ) : f.kind === "longtext" ? <Textarea id={id} value={value} onChange={e => set(f.name)(e.target.value)} />
                  : f.kind === "date" || f.kind === "time" || f.kind === "datetime" ? <Input id={id} type={f.kind === "datetime" ? "datetime-local" : f.kind} className="h-11 w-full sm:w-auto" value={value} onChange={e => set(f.name)(e.target.value)} />
                  : <Input id={id} type={f.kind === "number" || f.kind === "email" ? f.kind : "text"} value={value} onChange={e => set(f.name)(e.target.value)} />}
              </div>
            )
          })}
        </CardContent>
        {!gathered && <CardFooter className="justify-end"><SendRow done={done} total={need.length} ready={ready} label={props.submit || "Send"} /></CardFooter>}
      </form>
    </Card>
  )
}
export default View
