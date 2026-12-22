// A Needs you item as people see it, from any feature, in the shape every card shares (tasks/parts.tsx): who asks and
// from where, the kind of request and its app, what it is for, the key facts, the asker's pick, then one-tap answers.
// A task's item shows its full task card (what it sends, Undo, the run).
import { useEffect, useState } from "react"
import { Lightbulb } from "lucide-react"
import { toast } from "sonner"
import { HOLD_SECONDS } from "@/features/tasks/hold"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardFooter } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { api, refresh, useApi } from "@/lib/api"
import { go } from "@/lib/router"
import { closedWords } from "./closed"
import { CardHead, Facts, KindLine, MessageView, Purpose, STATUS, TaskCard, when, useOrigin, type By, type Task } from "@/features/tasks/parts"

export type Need = {
  id: string; feature: string; kind: string; title: string; detail: string | null; chat: string | null; status: "open" | "answered"
  choices: { id: string; label: string; connect?: string }[]; fields: { key: string; label: string; value: string; long?: boolean }[]
  choice: string | null; answer: Record<string, string>; createdAt: string; answeredAt: string | null
  /** Who it is for (auth); null: the workspace's Owners and Admins. */
  for?: { id: string; name: string; you: boolean } | null
  label: string | null; by: By; app: { name: string; icon: string | null } | null; purpose: string | null
  facts: { label: string; value: string }[]; source: string | null; recommend: string | null; link: { label: string; path: string } | null
  /** A send as its message (stage 8 A); the group it shows in (stage 8 B). */
  message?: { to?: string; subject?: string; text: string } | null; group?: { key: string; title: string } | null
}

// Connections lends the sign-in popup (connect.ts); found by path, so a card works with or without it.
type ConnectMod = { connectApp: (a: { slug: string }) => Promise<{ connected: boolean; name?: string; error?: string }>; prepareConnect: (a: { slug: string }) => Promise<unknown> }
const connectMod = Object.values(import.meta.glob<ConnectMod>("../connections/connect.ts", { eager: true }))[0]

/** Answering an item, shared by the card and Home's row: sign in first for a `connect` choice, then the answer;
 *  in a chat the asker hears it as the person's message. `draft` holds changed fields (the card's inputs). */
export function useAnswer(n: Need, say?: (text: string) => void) {
  const [busy, setBusy] = useState<string>(), [error, setError] = useState<string>()
  async function dismiss() {
    setBusy("dismissed"); setError(undefined)
    try { await api(`needs/${n.id}/dismiss`, { body: {} }) } catch (err) { setError((err as Error).message) }
    finally { setBusy(undefined); refresh("needs", "activity", "tasks") }
  }
  // a choice that signs in: the popup must open straight from the tap, so what it needs is fetched now
  useEffect(() => { for (const c of n.choices) if (c.connect && n.status === "open") connectMod?.prepareConnect({ slug: c.connect }).catch(() => {}) }, [n.id, n.status]) // eslint-disable-line react-hooks/exhaustive-deps
  async function answer(choice: string, draft: Record<string, string> = {}): Promise<boolean> {
    setBusy(choice); setError(undefined)
    const slug = n.choices.find(c => c.id === choice)?.connect
    if (slug) {
      // sign in first; answer with this choice only once it is connected, else the item stays open
      const r = connectMod ? await connectMod.connectApp({ slug }) : { connected: false, error: "Connecting is not available here." }
      if (!r.connected) { setError(r.error || "Not connected"); setBusy(undefined); return false }
    }
    try {
      await api(`needs/${n.id}/answer`, { body: { choice, fields: draft } })
      const label = n.choices.find(c => c.id === choice)?.label
      const extra = n.fields.map(f => draft[f.key]?.trim() ? `\n${f.label}: ${draft[f.key].trim()}` : "").join("")
      say?.(`I answered "${n.title}": ${label}${extra}`)
      return true
    } catch (err) { setError((err as Error).message); return false }
    finally { setBusy(undefined); refresh("needs", "activity", "tasks") }
  }
  return { busy, error, answer, dismiss }
}

export function NeedCard({ need: n, say }: { need: Need; say?: (text: string) => void }) {
  const [draft, setDraft] = useState<Record<string, string>>({}), [full, setFull] = useState(false)
  const { busy, error, answer: send, dismiss } = useAnswer(n, say)
  const answer = (choice: string) => send(choice, draft)
  const origin = useOrigin(n.chat, n.source)
  const open = n.status === "open", picked = n.choices.find(c => c.id === n.choice)
  return (
    <Card>
      <CardContent className="flex flex-col gap-4">
        <CardHead by={n.by} origin={origin} at={n.createdAt} s={open ? "needs" : "done"} pill={open ? undefined : n.choice === "closed" ? "Closed" : "Answered"} />
        <KindLine icon={n.app?.icon} app={n.app?.name} label={n.label} />
        <p className="text-base font-medium">{n.title}</p>
        <Purpose text={n.purpose} />
        <Facts facts={n.facts} />
        {n.detail && <p className="text-sm whitespace-pre-wrap text-muted-foreground">{n.detail}</p>}
        {open && n.recommend && <p className="flex items-start gap-1.5 rounded-lg bg-muted/50 p-2.5 text-sm"><Lightbulb className="mt-0.5 size-4 shrink-0 text-muted-foreground" /><span><span className="font-medium">{n.by.name} suggests: </span>{n.recommend}</span></p>}
        {n.message && !n.fields.length && <MessageView m={n.message} full={full} setFull={setFull} />}
        {n.fields.length > 0 && <div className="flex flex-col gap-2">{n.fields.map(f => (
          <label key={f.key} className="flex flex-col gap-1 text-xs text-muted-foreground">{f.label}
            {!open ? <span className="text-sm whitespace-pre-wrap text-foreground">{n.answer[f.key] || "Nothing added"}</span>
              : f.long ? <Textarea className="text-sm text-foreground" rows={4} value={draft[f.key] ?? f.value} onChange={e => setDraft(d => ({ ...d, [f.key]: e.target.value }))} />
              : <Input className="text-sm text-foreground" value={draft[f.key] ?? f.value} onChange={e => setDraft(d => ({ ...d, [f.key]: e.target.value }))} />}
          </label>))}</div>}
        {!open && n.choice === "dismissed" && <p className="text-sm text-muted-foreground">Dismissed{n.answeredAt ? ` ${when(n.answeredAt)}` : ""}</p>}
        {!open && n.choice === "closed" && <p className="text-sm text-muted-foreground">{closedWords(n, when)}</p>}
        {!open && n.choice !== "dismissed" && n.choice !== "closed" && <p className="text-sm text-success">You chose {picked?.label ?? n.choice}{n.answeredAt ? `, ${when(n.answeredAt)}` : ""}.</p>}
        {error && <p className="text-sm text-destructive">{error}</p>}
      </CardContent>
      {open && <CardFooter className="flex-wrap gap-2">{n.choices.map((c, i) => (
        <Button key={c.id} size="sm" variant={i ? "outline" : "default"} disabled={!!busy} onClick={() => answer(c.id)}>{busy === c.id ? "Working…" : c.label}</Button>))}
        {n.link && <Button size="sm" variant="outline" disabled={!!busy} onClick={() => go(n.link!.path)}>{n.link.label}</Button>}
        <Button size="sm" variant="ghost" className="ml-auto text-muted-foreground" disabled={!!busy} onClick={dismiss} title="Close it without answering; nothing is done">{busy === "dismissed" ? "Working…" : "Dismiss"}</Button></CardFooter>}
    </Card>
  )
}

/** A task's item: the task card, which follows the task through Undo and the run. */
/** `onShown`: told whether the task's card is on screen (not while it loads, nor when its need does not match), so a group
 *  card approves only what the person could see (manager's hold, 22 Nov). */
function TaskNeed({ id, compact, say, onEditing, onShown }: { id: string; compact?: boolean; say?: (text: string) => void; onEditing?: (on: boolean) => void; onShown?: (on: boolean) => void }) {
  const q = useApi<Task>(`tasks/need/${id}`, { every: 2_000 })
  const shown = !!q.data && String(q.data.needId) === id
  useEffect(() => { onShown?.(shown) }, [shown]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onShown?.(false), []) // eslint-disable-line react-hooks/exhaustive-deps
  return shown ? <TaskCard key={`${id}:${q.data!.id}`} task={q.data!} compact={compact} say={say} onEditing={onEditing} /> : null
}

export const NeedView = ({ need, compact, say, onEditing, onShown }: { need: Need; compact?: boolean; say?: (text: string) => void; onEditing?: (on: boolean) => void; onShown?: (on: boolean) => void }) =>
  need.feature === "tasks" ? <TaskNeed key={need.id} id={need.id} compact={compact} say={say} onEditing={onEditing} onShown={onShown} /> : <NeedCard key={need.id} need={need} say={say} />

/** One card per run (stage 8 B): every item of the group is shown in full, each with its own answer (Approve, Change,
 *  Decline, and Undo once approved). Approve all answers only the items listed when it was tapped, each as shown, and waits
 *  while any of them is being changed or declined. Each answer still goes to its own feature, one item at a time. */
export function GroupCard({ group, items }: { group: { key: string; title: string }; items: Need[] }) {
  const [editing, setEditing] = useState<Record<string, boolean>>({}), [seen, setSeen] = useState<Record<string, boolean>>({})
  const [busy, setBusy] = useState(false), [error, setError] = useState<string>()
  // an item counts only once its own card is on screen; Approve all waits until every open one is (manager's hold, 22 Nov)
  const open = items.filter(n => n.status === "open"), held = Object.values(editing).some(Boolean)
  const onScreen = (n: Need) => n.feature !== "tasks" || !!seen[n.id], loading = !open.every(onScreen)
  async function approveAll() {
    setBusy(true); setError(undefined)
    const shown = open.filter(onScreen).map(n => n.id) // only the cards on screen now
    const failed: string[] = []
    for (const id of shown) {
      const n = items.find(x => x.id === id)!
      const yes = n.choices.find(c => c.id === "approve") ?? n.choices[0]
      try { await api(`needs/${id}/answer`, { body: { choice: yes.id, fields: {} } }) } catch (e) { failed.push(`${n.title}: ${(e as Error).message}`) }
    }
    setBusy(false); refresh("needs", "tasks", "activity")
    if (failed.length) setError(failed.join("\n"))
    else toast(`Approved ${shown.length}. Each runs in ${HOLD_SECONDS} seconds; Undo is on each card.`)
  }
  return (
    <section className="flex flex-col gap-3 rounded-xl border bg-muted/30 p-3" aria-label={group.title}>
      <div className="flex flex-wrap items-center gap-2 px-1">
        <p className="text-sm font-medium">{open.length} things wait from {group.title}</p>
        <Button size="sm" className="ml-auto" disabled={busy || held || loading || !open.length} onClick={approveAll} title={held ? "Finish the card you are changing first" : "Approves each item shown here, as shown"}>
          {busy ? "Working…" : `Approve all ${open.length}`}</Button>
      </div>
      {held && <p className="px-1 text-xs text-muted-foreground">Finish the card you are changing, then Approve all.</p>}
      {error && <p className="px-1 text-sm whitespace-pre-wrap text-destructive">{error}</p>}
      {items.map(n => <NeedView key={n.id} need={n} onEditing={on => setEditing(e => e[n.id] === on ? e : { ...e, [n.id]: on })} onShown={on => setSeen(e => e[n.id] === on ? e : { ...e, [n.id]: on })} />)}
    </section>
  )
}
