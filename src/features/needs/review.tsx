// Reviewing what an agent asks to send, one at a time (D313, built by the AI agents builder per D320). `/needs/review?ids=`
// (Needs you item ids, in the run's order). Each item is its own full card (Tasks' TaskCard through NeedView): drawn as the
// email it will be, with Send, Change (edit in place), Decline (an optional reason) and Undo for a few seconds after Send.
// Above it, why it asks and its source. Beside it on desktop, the run's items; on a phone one per screen, swiped.
// Send all appears once the person has seen one, lists exactly what it will send, and sends only those (as Approve all).
import { useEffect, useRef, useState } from "react"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Page } from "@/components/page"
import { api, refresh, useApi } from "@/lib/api"
import { go } from "@/lib/router"
import { cn } from "@/lib/utils"
import { HOLD_SECONDS } from "@/features/tasks/hold"
import { Dormant } from "@/features/tasks/parts"
import { NeedView, type Need } from "./card"
import { sendsOf } from "./group"

const ID = /^need-[0-9a-f-]{1,80}$/ // the same shape the answer route takes
/** The item ids from the address, checked, at most 40, in order. */
export const idsOf = (search: string) => [...new Set((new URLSearchParams(search).get("ids") ?? "").split(",").map(s => s.trim()).filter(s => ID.test(s)))].slice(0, 40)
const line = (n: Need) => n.message?.subject || n.title
const to = (n: Need) => n.message?.to

export function Review() {
  const ids = idsOf(location.search)
  const q = useApi<Need[]>("needs", { every: 4_000 })
  // what it showed first stays in the list after an answer, so the person can go back and Undo
  const kept = useRef(new Map<string, Need>())
  for (const n of q.data ?? []) if (ids.includes(n.id)) kept.current.set(n.id, n)
  const items = ids.map(id => kept.current.get(id)).filter((n): n is Need => !!n)
  const [at, setAt] = useState(0), [seen, setSeen] = useState<Set<string>>(new Set()), [confirm, setConfirm] = useState(false), [busy, setBusy] = useState(false)
  const cur = items[Math.min(at, Math.max(0, items.length - 1))]
  const live = (n: Need) => (q.data ?? []).find(x => x.id === n.id)?.status === "open"
  const open = items.filter(live), rest = open.filter(n => n.id !== cur?.id || !live(n))
  // Send all covers only Tasks' sends (security review, 24 Nov): a delete, access or anything else is answered one at a time
  const sends = sendsOf(open)
  useEffect(() => { if (cur) setSeen(s => s.has(cur.id) ? s : new Set(s).add(cur.id)) }, [cur?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  // phone: swipe left or right
  const touch = useRef<number | null>(null)
  const move = (d: number) => { setConfirm(false); setAt(i => Math.min(Math.max(0, i + d), items.length - 1)) }
  // a skip with a reason teaches the agent: kept as a lesson in its memory, never sent as a chat message (security
  // review, 24 Nov: the item's title is the AI's words and must not reach its chat as the person's)
  const say = (n: Need) => (text: string) => {
    // the card's words are `I declined "<its title>". <reason>`: take only what follows the title (greedy, so a title can
    // never end up in the reason; a reason that itself holds `". ` may lose its start, never gain the title)
    const m = /^I declined "[\s\S]*"\. ([\s\S]*)$/.exec(text), reason = m ? m[1] : ""
    if (!reason.trim()) return
    // anything else keeps its reason with the answer only: never a Captain draft (P131)
    if (n.by?.kind === "agent" && n.by.id) void api(`agents/${n.by.id}/feedback`, { body: { need: n.id, reason } }).then(() => toast("It will remember why.")).catch(() => {})
  }
  async function sendAll() {
    setBusy(true)
    const list = sends.map(n => n.id), failed: string[] = [] // only the sends listed on screen when tapped
    for (const id of list) {
      const n = items.find(x => x.id === id)!
      try { await api(`needs/${id}/answer`, { body: { choice: "approve", fields: {} } }) } catch (e) { failed.push(`${line(n)}: ${(e as Error).message}`) }
    }
    setBusy(false); setConfirm(false); refresh("needs", "tasks", "activity")
    if (failed.length) toast.error(failed.join("\n")); else toast(`Sent ${list.length}. Each goes in ${HOLD_SECONDS} seconds; Undo is on each one.`)
  }

  if (!ids.length) return <Page title="Review"><Dormant text="Nothing to review" /></Page>
  if (q.data && !items.length) return <Page title="Review"><Dormant text="All answered" /><div className="flex justify-center"><Button variant="outline" onClick={() => go("/needs")}>Needs you</Button></div></Page>
  const from = cur?.group?.title ?? cur?.by?.name
  return (
    <Page title="Review" description={cur ? `${at + 1} of ${items.length}${from ? ` · from ${from}` : ""}` : undefined}
      actions={seen.size >= 1 && sends.length > 1 ? <Button variant="outline" onClick={() => setConfirm(c => !c)}>Send all {sends.length}</Button> : undefined}>
      <div className="grid items-start gap-6 lg:grid-cols-[18rem_minmax(0,1fr)]">
        {/* the run's items, beside it on desktop */}
        <ol className="hidden flex-col divide-y overflow-hidden rounded-xl border lg:flex" aria-label="Its items">
          {items.map((n, i) => <li key={n.id}><button onClick={() => { setConfirm(false); setAt(i) }} aria-current={i === at || undefined}
            className={cn("flex w-full flex-col gap-0.5 px-3.5 py-2.5 text-left text-sm hover:bg-muted/40", i === at && "bg-muted/60")}>
            <span className="truncate font-medium">{line(n)}</span>
            <span className={cn("truncate text-xs", live(n) ? "text-muted-foreground" : "text-success")}>{live(n) ? to(n) ?? "Waits for you" : n.choice === "closed" ? "Closed" : "Answered"}</span>
          </button></li>)}
        </ol>
        <div className="flex min-w-0 flex-col gap-3" onTouchStart={e => { touch.current = e.touches[0].clientX }}
          onTouchEnd={e => { const x = touch.current; touch.current = null; if (x == null) return; const d = e.changedTouches[0].clientX - x; if (Math.abs(d) > 60) move(d < 0 ? 1 : -1) }}>
          {confirm && <section className="flex flex-col gap-2 rounded-xl border border-warning/30 bg-warning/10 p-3 text-sm" aria-label="Send all">
            <p className="font-medium">Send these {sends.length}?</p>
            {sends.length < open.length && <p className="text-xs text-muted-foreground">{open.length - sends.length} other {open.length - sends.length === 1 ? "item is" : "items are"} not a send; answer {open.length - sends.length === 1 ? "it" : "them"} one at a time.</p>}
            <ul className="flex flex-col gap-1">{sends.map(n => <li key={n.id} className="truncate">{line(n)}{to(n) ? <span className="text-muted-foreground"> · to {to(n)}</span> : null}</li>)}</ul>
            <div className="flex justify-end gap-2"><Button size="sm" variant="outline" onClick={() => setConfirm(false)}>Not yet</Button><Button size="sm" disabled={busy} onClick={sendAll}>{busy ? "Sending…" : `Send ${sends.length}`}</Button></div>
          </section>}
          {/* why it asks is on the card ("For: …"); its source shows here, above it */}
          {cur?.source && cur.source !== cur.by?.name && <p className="text-sm text-muted-foreground">Source: {cur.source}</p>}
          {cur && <NeedView key={cur.id} need={cur} say={say(cur)} />}
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" disabled={at === 0} onClick={() => move(-1)}><ChevronLeft />Back</Button>
            <span className="flex-1 text-center text-xs text-muted-foreground">{rest.length ? `${rest.length} more wait` : "That's all"}</span>
            {at < items.length - 1 ? <Button size="sm" variant={cur && !live(cur) ? "default" : "outline"} onClick={() => move(1)}>Next<ChevronRight /></Button>
              : <Button size="sm" variant="outline" onClick={() => history.length > 1 ? history.back() : go("/needs")}>Done</Button>}
          </div>
        </div>
      </div>
    </Page>
  )
}
