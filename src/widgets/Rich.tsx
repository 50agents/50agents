// One AI message as people see it: short markdown (bold, lists, links, code) and widgets, in order. Any chat uses it.
import { cn } from "@/lib/utils"
import { inline } from "./inline"
import { mdTable, parse } from "./parse"
import { Fallback, Widget } from "./Widget"
import { Gather, QUESTIONS, Quiet, Slot } from "./gather"
import type { WidgetAct, WidgetSpec } from "./types"

/** `quiet`: a host that sends nothing back (a run's write-up, a scripted tour): question cards show no Send and are never gathered (X1 review).
 *  `live(spec)` says whether a widget still takes taps (a chat makes old questions read-only). `folded(spec)`: the same card
 *  is shown again later in the chat, so here it is one quiet line (Captain's chat, `chief/card-once.ts`). */
export function Rich({ content, act, live = () => true, folded = () => false, quiet = false }: { content: string; act: WidgetAct; live?: (w: WidgetSpec) => boolean; folded?: (w: WidgetSpec) => boolean; quiet?: boolean }) {
  const parts = parse(content)
  // One answer, one message (D363, X1): two or more live question cards in one message share one Send answers.
  const gather = parts.filter(p => "widget" in p && QUESTIONS.has(p.widget.type) && live(p.widget) && !folded(p.widget)).length >= 2 && !quiet
  const body = parts.map((p, i) =>
    "text" in p ? <Text key={i} text={p.text} />
      : "broken" in p ? <Fallback key={i} report={{ spec: { type: "(broken block)", props: {} }, why: { why: "bad JSON", error: `${p.why ?? ""}, ${p.size ?? 0} characters` } }} />
      // a card breathes apart from the words around it
      : folded(p.widget) ? <p key={i} className="text-xs text-muted-foreground">Shown again below, as it is now.</p>
      : <div key={i} className={cn("my-2", !live(p.widget) && "pointer-events-none opacity-60")} inert={!live(p.widget)}><Slot id={i}>{live(p.widget) && !quiet ? <Widget spec={p.widget} act={act} /> : <Quiet><Widget spec={p.widget} act={act} /></Quiet>}</Slot></div>,
  )
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {gather ? <Gather onSend={text => act("answers", text)}>{body}</Gather> : body}
    </div>
  )
}

function Text({ text }: { text: string }) {
  const blocks = text.split(/\n{2,}/)
  return (
    <div className="flex flex-col gap-2 text-sm leading-relaxed break-words">
      {blocks.map((b, i) => {
        // Models write markdown tables too: draw them as the table widget, with any line of text before it.
        const at = b.split("\n").findIndex(l => l.trim().startsWith("|")), t = at >= 0 ? mdTable(b.split("\n").slice(at).join("\n")) : null
        if (t) return <div key={i} className="flex flex-col gap-2">{at > 0 && <p className="whitespace-pre-wrap">{inline(b.split("\n").slice(0, at).join("\n"))}</p>}<Widget spec={{ type: "table", props: t }} act={() => {}} /></div>
        const lines = b.split("\n").filter(l => l.trim())
        if (lines.length && lines.every(l => /^\s*[-*•] /.test(l))) return <ul key={i} className="flex list-disc flex-col gap-1 pl-5">{lines.map((l, j) => <li key={j}>{inline(l.replace(/^\s*[-*•] /, ""))}</li>)}</ul>
        if (lines.length && lines.every(l => /^\s*\d+[.)] /.test(l))) return <ol key={i} className="flex list-decimal flex-col gap-1 pl-5">{lines.map((l, j) => <li key={j}>{inline(l.replace(/^\s*\d+[.)] /, ""))}</li>)}</ol>
        if (/^#{1,6} /.test(b)) return <p key={i} className="font-semibold">{inline(b.replace(/^#+ /, ""))}</p>
        return <p key={i} className="whitespace-pre-wrap">{inline(b)}</p>
      })}
    </div>
  )
}
