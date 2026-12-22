// Needs you: every item waiting for the person's yes, from any feature, one card each (the same card as in the
// chat it came from), and a block on Home. An answered card stays a few seconds (Undo, or the answer), then leaves.
import { useState } from "react"
import { CircleAlert } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { useMe } from "@/account"
import { cn } from "@/lib/utils"
import { Page } from "@/components/page"
import { api, refresh, useApi } from "@/lib/api"
import { go } from "@/lib/router"
import type { ClientFeature } from "@/features/types"
import { ago, ByFace, Dormant } from "@/features/tasks/parts"
import { HOLD_SECONDS } from "@/features/tasks/hold"
import { GroupCard, NeedView, useAnswer, type Need } from "./card"
import { groupNeeds } from "./group"
import { Review } from "./review"
import { useOut } from "@/features/chief/home"

function Needs() {
  // Owners and Admins can see everyone's items (auth); a Member sees only their own.
  const me = useMe().data, lead = me?.role === "Owner" || me?.role === "Admin"
  const [all, setAll] = useState(false)
  const q = useApi<Need[]>(all && lead ? "needs?all=1" : "needs", { every: 5_000 })
  const open = q.data?.filter(x => x.status === "open") ?? [], n = open.length
  return (
    <Page title="Needs you" description={n ? `${n} waiting · oldest ${ago(open[0].createdAt)}` : undefined}
      actions={<button className="text-sm text-muted-foreground underline" onClick={() => go("/activity")}>What was decided is in Activity</button>}>
    <div className="flex flex-col gap-4">
      {lead && me?.signIn && <div className="flex gap-1.5" role="tablist">
        {([[false, "Yours"], [true, "Everyone's"]] as const).map(([v, label]) => <button key={label} role="tab" aria-selected={all === v} onClick={() => setAll(v)} className={cn("rounded-lg px-3 py-1.5 text-sm", all === v ? "bg-primary font-semibold text-primary-foreground" : "hover:bg-muted")}>{label}</button>)}
      </div>}
      {q.isLoading && <p className="text-sm text-muted-foreground">Loading…</p>}
      {q.isError && <p className="text-sm text-muted-foreground">This could not be loaded. <button className="underline" onClick={() => q.refetch()}>Try again</button></p>}
      {!!q.data?.length && <div className="grid items-start gap-6 md:grid-cols-2">{groupNeeds(q.data).map(e => "one" in e
        ? <div key={e.one.id} className="flex flex-col gap-1.5">{e.one.for && !e.one.for.you && <p className="text-xs text-muted-foreground">For {e.one.for.name}</p>}<NeedView need={e.one} /></div>
        : <div key={e.group.key} className="md:col-span-2"><GroupCard group={e.group} items={e.items} /></div>)}</div>}
      {q.data && !q.data.length && <Dormant text="Nothing needs you" />}
    </div>
    </Page>
  )
}

/** On Home (D217, slot main, first): up to three open items, each answered on its row in one tap with the item's own
 *  choices; the words open Needs you for the whole card. With agents but nothing open, one quiet line so the place is
 *  always there; nothing at all on an empty workspace. At 0 credits the answers wait (greyed out). */
function HomeBlock() {
  const q = useApi<Need[]>("needs", { every: 10_000 }), out = useOut()
  const agents = useApi<{ agents: unknown[] }>("agents", { every: 10_000 }).data?.agents.length ?? 0
  const open = q.data?.filter(x => x.status === "open") ?? []
  if (!q.data || (!open.length && !agents)) return null
  return (
    <section>
      <h2 className="mb-2.5 flex items-center gap-2 text-[15px] font-semibold">{open.length > 0 && <span className="size-[7px] rounded-full bg-warning" />}Needs you {open.length > 0 && <span className="font-normal text-muted-foreground">{open.length}</span>}
        {open.length > 3 && <button onClick={() => go("/needs")} className="ml-auto text-sm font-normal text-muted-foreground hover:text-foreground">See all</button>}</h2>
      {open.length
        ? <div className="divide-y overflow-hidden rounded-[14px] border">{groupNeeds(open).slice(0, 3).map(e => "one" in e ? <NeedRow key={e.one.id} n={e.one} out={out} /> : <GroupRow key={e.group.key} title={e.group.title} items={e.items} />)}</div>
        : <p className="px-0.5 text-sm text-muted-foreground">Nothing needs you</p>}
    </section>
  )
}

/** A run's asks on Home (stage 8 B): one row that opens Needs you, with no answers here, since each item must be seen first. */
function GroupRow({ title, items }: { title: string; items: Need[] }) {
  return (
    <button onClick={() => go("/needs")} className="flex w-full items-center gap-3 px-3.5 py-3 text-left md:px-4">
      <ByFace by={items[0].by} size={26} />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{items.length} things wait from {title}</span>
        <span className="block truncate text-[13px] text-muted-foreground">{items.map(n => n.title).join(" · ")}</span>
      </span>
      <span className="shrink-0 text-sm text-muted-foreground">Review</span>
    </button>
  )
}

function NeedRow({ n, out }: { n: Need; out: boolean }) {
  const { busy, error, answer } = useAnswer(n)
  async function tap(choice: string) {
    const ok = await answer(choice)
    if (!ok) return
    const label = n.choices.find(c => c.id === choice)?.label ?? choice
    // a task's approval waits 10 s before it runs (Tasks' Undo); offer the same Undo here
    if (n.feature === "tasks" && choice === "approve") toast(`You chose ${label}. It runs in ${HOLD_SECONDS} seconds.`, { action: { label: "Undo", onClick: () => void undoTask(n.id) } })
    else toast(`You chose ${label}.`)
  }
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2.5 px-3.5 py-3 md:flex-nowrap md:px-4">
      <ByFace by={n.by} size={26} />
      <button onClick={() => go("/needs")} className="min-w-0 flex-1 text-left">
        <span className="block text-sm font-medium">{n.title}</span>
        <span className="block truncate text-[13px] text-muted-foreground">{n.by.name}, asked {ago(n.createdAt)}</span>
        {out && <span className="mt-0.5 block text-xs text-warning">Waits until credits are back</span>}
        {error && <span className="mt-0.5 block text-xs text-destructive">{error}</span>}
      </button>
      <span className="flex w-full shrink-0 flex-wrap gap-1.5 pl-[38px] md:w-auto md:pl-0">
        {n.choices.map(c => <Button key={c.id} size="sm" variant="outline" disabled={out || !!busy} onClick={() => tap(c.id)}>{busy === c.id ? "Working…" : c.label}</Button>)}
      </span>
    </div>
  )
}

async function undoTask(needId: string) {
  try {
    const t = await api<{ id: number }>(`tasks/need/${needId}`)
    await api(`tasks/${t.id}/undo`, { body: {} })
    toast("Taken back. It waits in Needs you again.")
  } catch (e) { toast.error((e as Error).message) }
  finally { refresh("needs", "tasks", "activity") }
}

const useCount = () => useApi<{ n: number }>("needs/count", { every: 10_000 }).data?.n || undefined

export default {
  screens: [{ path: "/needs", Component: Needs }, { path: "/needs/review", Component: Review }],
  nav: [{ label: "Needs you", path: "/needs", icon: <CircleAlert />, group: "main", order: 2, useBadge: useCount }],
  Home: { order: 1, slot: "main", Component: HomeBlock },
} satisfies ClientFeature
