// A form-link start's screens (D334, D335, wireframe automations-form-link, frames 1 to 4): the card that gives the address and
// catches one test entry while the plan is set up, and the pieces its Setup tab shows once it is built. Screens only; the
// rows and the address come from server/form.ts through GET /api/automations/drafts/:id/form.
import { useEffect, useState } from "react"
import { Check, Copy, Loader2, Plus, X } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { api, useApi } from "@/lib/api"
import { cn } from "@/lib/utils"

type Answer = { value: unknown; label: string }
/** After this long with no entry the fallback link is shown more strongly; the same as server/form.ts. */
const FALLBACK_AFTER_MS = 10 * 60_000
// the track's shine (track.tsx SHINE), repeated here because track.tsx imports the set-up cards that import this
const SHINE = "bg-[linear-gradient(90deg,var(--color-muted)_0%,color-mix(in_oklab,var(--color-muted),white_70%)_50%,var(--color-muted)_100%)] bg-[length:200%_100%] motion-safe:animate-[fa-shine_1.6s_ease-in-out_infinite]"

/** "2 min ago", "3 h ago", "4 d ago". */
export const ago = (iso: string, now = Date.now()) => {
  const m = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000))
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`
}

/** The address in a read-only box with Copy. */
export function CopyBox({ value }: { value: string }) {
  const [done, setDone] = useState(false)
  const copy = async () => { try { await navigator.clipboard.writeText(value); setDone(true); setTimeout(() => setDone(false), 1400) } catch { toast.error("Could not copy. Select the address and copy it.") } }
  return (
    <div className="flex items-center gap-2">
      <input readOnly value={value} aria-label={`Address: ${value}`} onFocus={e => e.currentTarget.select()} className="h-9 min-w-0 flex-1 rounded-md border bg-muted/40 px-3 font-mono text-xs" />
      <Button type="button" size="sm" variant="outline" onClick={copy}>{done ? <Check /> : <Copy />}{done ? "Copied" : "Copy"}</Button>
    </div>
  )
}

type Form = { address: string; since: string; caught: { at: string | null; rows: { label: string; value: string }[] } | null }

/** The card's body. `answer` is the card's one answer: { entry: true } (the caught one) or { fields: [...] } (made up). */
export function FormCard({ draft, say, answer, onAnswer }: { draft: string; say: string; answer?: Answer; onAnswer: (a: Answer | null) => void }) {
  const [fallback, setFallback] = useState(() => Array.isArray((answer?.value as { fields?: unknown } | undefined)?.fields))
  const q = useApi<Form>(`automations/drafts/${draft}/form`, { every: 3000 }), f = q.data
  // the clock for "10 minutes with no entry": read again each 30 s, never shown as a timer
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t) }, [])
  const long = !!f && !f.caught && now - Date.parse(f.since) > FALLBACK_AFTER_MS
  // a caught entry that was cleared elsewhere is no longer the answer
  useEffect(() => { if (f && !f.caught && (answer?.value as { entry?: unknown } | undefined)?.entry === true) onAnswer(null) }, [f?.caught]) // eslint-disable-line react-hooks/exhaustive-deps
  const another = async () => { try { await api(`automations/drafts/${draft}/form/clear`, { body: {} }); onAnswer(null); void q.refetch() } catch (err) { toast.error((err as Error).message) } }

  if (fallback) return <Fields onBack={() => { setFallback(false); onAnswer(null) }} answer={answer} onAnswer={onAnswer} />
  if (f?.caught) {
    const used = (answer?.value as { entry?: unknown } | undefined)?.entry === true
    return (
      <div className="flex flex-col gap-3">
        <p className="flex items-center gap-2 text-sm font-medium"><span className="grid size-5 place-items-center rounded-full bg-success/15 text-success"><Check className="size-3.5" /></span>Got your test entry</p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 rounded-lg border p-3 text-sm">
          {f.caught.rows.length ? f.caught.rows.map((r, i) => <div key={i} className="contents"><dt className="text-muted-foreground">{r.label}</dt><dd className="min-w-0 break-words">{r.value || <span className="text-muted-foreground">(empty)</span>}</dd></div>) : <p className="col-span-2 text-muted-foreground">It had no fields to show.</p>}
        </dl>
        <p className="text-xs text-muted-foreground">I'll plan and test with this entry. Nothing is sent to anyone while testing. Anyone with this link can send entries.</p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={used} onClick={() => onAnswer({ value: { entry: true }, label: "The test entry you sent" })}>{used && <Check />}{used ? "Building from this entry" : "Build from this entry"}</Button>
          <Button size="sm" variant="outline" onClick={another}>Catch a different entry</Button>
        </div>
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm font-medium">{say || "Starts when your form sends an entry"}</p>
      {f ? <CopyBox value={f.address} /> : <div className={cn("h-9 rounded-md", SHINE)} aria-busy="true" />}
      <style>{"@keyframes fa-shine{0%{background-position:100% 0}100%{background-position:-100% 0}}"}</style>
      <p className="text-xs text-muted-foreground">Paste this address in your form tool where it says webhook or "send to URL". Anyone with this link can send entries.</p>
      <p className="text-sm">Send one test entry.</p>
      <p className={cn("flex items-center gap-2 rounded-md px-3 py-2 text-sm text-muted-foreground", SHINE)} role="status"><Loader2 className="size-3.5 animate-spin" aria-hidden="true" />Waiting for your test entry…</p>
      <button type="button" onClick={() => setFallback(true)} className={cn("self-start text-left text-sm underline underline-offset-2", long ? "font-medium text-foreground" : "text-muted-foreground hover:text-foreground")}>I can't send a test: tell it the fields instead</button>
      {long && <p className="text-xs text-muted-foreground">Nothing has come in for a while. You can list the fields your form sends, and I'll test on made-up entries.</p>}
    </div>
  )
}

/** Frame 3: the fields the form sends, as names; tested on made-up entries, said so. */
function Fields({ answer, onAnswer, onBack }: { answer?: Answer; onAnswer: (a: Answer | null) => void; onBack: () => void }) {
  const [names, setNames] = useState<string[]>(() => { const v = (answer?.value as { fields?: unknown } | undefined)?.fields; return Array.isArray(v) && v.length ? v.map(String) : ["", ""] })
  const set = (next: string[]) => {
    setNames(next)
    const clean = [...new Set(next.map(x => x.trim()).filter(x => /^[A-Za-z0-9_ -]{1,60}$/.test(x)))]
    onAnswer(clean.length ? { value: { fields: clean }, label: `Made-up entries with: ${clean.join(", ")}` } : null)
  }
  const bad = names.some(x => x.trim() && !/^[A-Za-z0-9_ -]{1,60}$/.test(x.trim()))
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm font-medium">Which fields does your form send?</p>
      <div className="flex flex-col gap-2">
        {names.map((n, i) => (
          <div key={i} className="flex items-center gap-2">
            <Input value={n} placeholder={`Field ${i + 1}`} aria-label={`Field ${i + 1}`} maxLength={60} onChange={e => set(names.map((x, j) => (j === i ? e.target.value : x)))} />
            {names.length > 1 && <Button type="button" size="icon" variant="ghost" aria-label={`Remove field ${i + 1}`} onClick={() => set(names.filter((_, j) => j !== i))}><X /></Button>}
          </div>
        ))}
        {names.length < 30 && <Button type="button" size="sm" variant="outline" className="self-start" onClick={() => setNames([...names, ""])}><Plus />Add a field</Button>}
      </div>
      {bad && <p className="text-xs text-destructive">Use letters, numbers, spaces, dashes and underscores in a field name.</p>}
      <p className="text-xs text-muted-foreground">I'll test on made-up entries in this shape and say so.</p>
      <button type="button" onClick={onBack} className="self-start text-sm text-muted-foreground underline underline-offset-2 hover:text-foreground">Back to waiting for a test</button>
    </div>
  )
}
