// The review on screen (Care's Grow for apps): checks that must hold, suggestions from the app's own data with one tap
// to add (a version "by Care", with Undo), and the add-ons that fit. "Add to app" opens the same library from the header.
import { useState } from "react"
import { Loader2, Plus, Sparkles } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { DetailBody, DetailHeader, DetailSection } from "@/components/detail"
import { api, refresh, useApi } from "@/lib/api"
import { refreshApp } from "./parts"
import { reviewLine } from "./review"

type Check = { ok: boolean; text: string; rows?: number[]; member?: string }
type Suggestion = { id: number; title: string; why: string; what: string; changes: number; at: string }
type Addon = { key: string; name: string; why: string; kind: "field" | "screen" | "crew"; changes: string[] }
export type ReviewData = { checks: Check[]; suggestions: Suggestion[]; addons: Addon[]; lastReview: string | null }
export const useReview = (app: string) => useApi<ReviewData>(`apps/${app}/review`, { every: 20_000 })
const after = async (app: string) => { await Promise.all([refreshApp(app), refresh(`agents/${app}`)]) }

function AddonRow({ app, x }: { app: string; x: Addon }) {
  const [busy, setBusy] = useState(false)
  return (
    <div className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
      <div className="min-w-0 flex-1">
        <p className="font-medium">{x.name}</p><p className="text-muted-foreground">{x.why}</p>
        {x.changes.length > 0 && <ul className="mt-1.5 flex flex-col gap-0.5 text-xs text-muted-foreground">{x.changes.map(c => <li key={c} className="flex gap-1.5"><span className="text-foreground/40">+</span>{c}</li>)}</ul>}
      </div>
      <Button variant="outline" size="sm" disabled={busy} onClick={async () => {
        setBusy(true)
        try { await api(`apps/${app}/addons/${x.key}`, { body: {} }); await after(app); toast.success(`${x.name} added. Undo it from Setup.`) } catch (err) { toast.error((err as Error).message) }
        setBusy(false)
      }}>{busy ? <Loader2 className="animate-spin" /> : <Plus />}Add</Button>
    </div>
  )
}

/** The library for this app: add-ons that fit, and asking for anything else. */
export function AddToApp({ app, name, onAsk }: { app: string; name: string; onAsk: () => void }) {
  const r = useReview(app).data
  return (
    <>
      <DetailHeader icon={<Sparkles className="size-5 text-muted-foreground" />} title={`Add to ${name}`} subtitle="Ready pieces that fit this app. Each one can be undone." />
      <DetailBody>
        {r?.addons.length ? <DetailSection title="Ready to add">{r.addons.map(x => <AddonRow key={x.key} app={app} x={x} />)}</DetailSection>
          : <p className="text-sm text-muted-foreground">{r ? "Everything in the library is in already." : "Loading…"}</p>}
        <DetailSection title="Something else" bare>
          <p className="text-sm text-muted-foreground">Say what you want.</p>
          <Button variant="outline" className="self-start" onClick={onAsk}>Describe it</Button>
        </DetailSection>
      </DetailBody>
    </>
  )
}

function SuggestionCard({ app, x }: { app: string; x: Suggestion }) {
  const [busy, setBusy] = useState<"add" | "dismiss" | null>(null)
  const act = async (action: "add" | "dismiss") => {
    setBusy(action)
    try { await api(`apps/${app}/suggestions/${x.id}`, { body: { action } }); await Promise.all([after(app), refresh(`apps/${app}/review`)]); if (action === "add") toast.success("Added. Undo it from Setup.") } catch (err) { toast.error((err as Error).message) }
    setBusy(null)
  }
  return (
    <div className="flex flex-col gap-2 rounded-xl border p-4">
      <p className="font-medium">{x.title}</p>
      <p className="text-sm text-muted-foreground">{x.why}</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={!!busy} onClick={() => act("add")}>{busy === "add" ? "Adding…" : "Add it"}</Button>
        <Button size="sm" variant="outline" disabled={!!busy} onClick={() => act("dismiss")}>Not now</Button>
      </div>
    </div>
  )
}

/** The Review section: checks, suggestions, ready add-ons; Review now. */
export function ReviewSection({ app, onShow }: { app: string; onShow: (rows: number[]) => void }) {
  const q = useReview(app), r = q.data
  const [busy, setBusy] = useState(false)
  if (!r) return <p className="text-sm text-muted-foreground">Loading…</p>
  const looked = r.lastReview ? new Date(r.lastReview).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" }) : null
  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1"><h2 className="text-lg font-semibold">Review</h2><p className="text-sm text-muted-foreground">{reviewLine(looked)}</p></div>
        <Button variant="outline" disabled={busy} onClick={async () => { setBusy(true); try { await api(`apps/${app}/review`, { body: {} }); await refresh(`apps/${app}/review`) } catch (err) { toast.error((err as Error).message) } setBusy(false) }}>{busy ? <><Loader2 className="animate-spin" />Looking…</> : "Review now"}</Button>
      </div>
      <DetailSection title="Checks">
        {r.checks.map(c => (
          <div key={c.text} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
            <span className={c.ok ? "size-2 shrink-0 rounded-full bg-success" : "size-2 shrink-0 rounded-full bg-destructive"} />
            <span className="min-w-0 flex-1">{c.text}</span>
            {!!c.rows?.length && <Button variant="outline" size="sm" onClick={() => onShow(c.rows!)}>Show {c.rows.length === 1 ? "it" : "them"}</Button>}
          </div>
        ))}
      </DetailSection>
      {r.suggestions.length > 0 && <section className="flex flex-col gap-2.5"><h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Suggestions</h3>{r.suggestions.map(x => <SuggestionCard key={x.id} app={app} x={x} />)}</section>}
      {r.addons.length > 0 && <DetailSection title="Apps like this one also have">{r.addons.map(x => <AddonRow key={x.key} app={app} x={x} />)}</DetailSection>}
    </div>
  )
}

/** One line on Overview when something needs a look. */
export function ReviewLine({ app, onOpen }: { app: string; onOpen: () => void }) {
  const r = useReview(app).data
  const bad = r?.checks.filter(c => !c.ok) ?? [], n = bad.length + (r?.suggestions.length ?? 0)
  if (!r || !n) return null
  return (
    <button onClick={onOpen} className="flex w-full items-center gap-3 rounded-xl border px-4 py-3 text-left text-sm hover:bg-muted/40">
      <span className={bad.length ? "size-2 shrink-0 rounded-full bg-destructive" : "size-2 shrink-0 rounded-full bg-info"} />
      <span className="min-w-0 flex-1">{bad[0]?.text ?? r.suggestions[0].title}{n > 1 ? <span className="text-muted-foreground"> and {n - 1} more</span> : null}</span>
      <span className="text-muted-foreground">Review</span>
    </button>
  )
}
