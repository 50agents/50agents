// Usage's charge log (every row of the ledger with filters and a CSV, so nothing is missing) and the spending limits
// every agent has. Cards carry no coloured left ribbons ("no left ribbons on cards").
import { useEffect, useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { ByFace } from "@/features/tasks/parts"
import { api, refresh, useApi } from "@/lib/api"
import { cn } from "@/lib/utils"
import { creditWords } from "./pricing"

const when = (iso: string) => {
  const d = new Date(iso), today = new Date()
  const same = d.toDateString() === today.toDateString()
  return same ? `Today ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` : d.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
}

type Row = { id: number; at: string; owner: string; who: string; kind: string; what: string; app: string | null; credits: number; type: string }
/** A log row as it is in the ledger, to the hundredth, so the rows add up to the balance. */
const exact = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 })
const TYPES = [{ id: "", label: "All" }, { id: "ai", label: "AI answers" }, { id: "action", label: "App actions" }, { id: "automation", label: "Automations" }, { id: "added", label: "Credits added" }]
const WINDOWS = [{ d: 7, label: "Last 7 days" }, { d: 30, label: "Last 30 days" }, { d: 90, label: "Last 90 days" }, { d: 0, label: "All time" }]

/** Every charge (and every credit added), newest first, with who, what, the app and the credits. */
export function ChargeLog({ owners }: { owners: { owner: string; name: string }[] }) {
  const [owner, setOwner] = useState(""), [type, setType] = useState(""), [days, setDays] = useState(30)
  const [more, setMore] = useState<Row[]>([]), [next, setNext] = useState<number | null | undefined>(undefined)
  const qs = new URLSearchParams({ ...(owner ? { owner } : {}), ...(type ? { type } : {}), ...(days ? { days: String(days) } : {}) }).toString()
  const page = useApi<{ rows: Row[]; next: number | null }>(`settings/log?${qs}`, { every: 30_000 }).data
  const reset = (f: () => void) => { f(); setMore([]); setNext(undefined) }
  const rows = [...(page?.rows ?? []), ...more], cursor = next === undefined ? page?.next : next
  const loadMore = async () => {
    if (!cursor) return
    const r = await api<{ rows: Row[]; next: number | null }>(`settings/log?${qs}&before=${cursor}`)
    setMore(m => [...m, ...r.rows]); setNext(r.next)
  }
  return (
    <section className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-medium">Every charge</h2>
        <Button asChild size="sm" variant="outline"><a href={`/api/settings/log.csv?${qs}`} download>Download CSV</a></Button>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {TYPES.map(t => <button key={t.id} onClick={() => reset(() => setType(t.id))} className={cn("rounded-full border px-3 py-1 text-xs", type === t.id ? "border-foreground bg-foreground text-background" : "hover:bg-muted")}>{t.label}</button>)}
        <select aria-label="Who" className="h-7 rounded-md border bg-background px-2 text-xs" value={owner} onChange={e => reset(() => setOwner(e.target.value))}>
          <option value="">Everyone</option>{owners.map(o => <option key={o.owner} value={o.owner}>{o.name}</option>)}
        </select>
        <select aria-label="When" className="h-7 rounded-md border bg-background px-2 text-xs" value={days} onChange={e => reset(() => setDays(Number(e.target.value)))}>
          {WINDOWS.map(w => <option key={w.d} value={w.d}>{w.label}</option>)}
        </select>
      </div>
      {!page ? <Skeleton className="h-40 rounded-xl" />
        : rows.length === 0 ? <p className="rounded-xl border p-4 text-sm text-muted-foreground">Nothing here for these filters.</p>
        : <div className="divide-y rounded-xl border">
          <div className="hidden grid-cols-[8rem_minmax(0,12rem)_minmax(0,1fr)_7rem_5rem] gap-3 px-4 py-2 text-xs text-muted-foreground md:grid">
            <span>When</span><span>Who</span><span>What</span><span>App</span><span className="text-right">Credits</span>
          </div>
          {rows.map(r => (
            <div key={r.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 px-4 py-2.5 text-sm md:grid-cols-[8rem_minmax(0,12rem)_minmax(0,1fr)_7rem_5rem]">
              <span className="hidden text-muted-foreground md:block">{when(r.at)}</span>
              <span className="flex min-w-0 items-center gap-2">
                {r.type === "added" ? <span className="grid size-[22px] flex-none place-items-center rounded-full bg-muted text-[10px]">50</span>
                  : <ByFace by={{ name: r.who, kind: r.kind as "chief", id: r.owner }} size={22} />}
                <span className="truncate">{r.type === "added" ? "50agents" : r.who}</span>
              </span>
              <span className={cn("text-right tabular-nums md:order-last", r.credits > 0 && "font-medium")}>{r.credits > 0 ? `+${exact(r.credits)}` : exact(-r.credits)}</span>
              <span className="col-span-2 truncate text-muted-foreground md:col-span-1 md:text-foreground">{r.what}<span className="md:hidden"> · {when(r.at)}{r.app ? ` · ${r.app}` : ""}</span></span>
              <span className="hidden truncate text-muted-foreground md:block">{r.app ?? ""}</span>
            </div>
          ))}
        </div>}
      {cursor ? <div><Button size="sm" variant="outline" onClick={loadMore}>Show more</Button></div> : null}
    </section>
  )
}

type Limits = { run: number; day: number; own?: boolean }
/** Two whole-number boxes and Save: the limits for every agent, or one agent's own. */
function LimitsForm({ value, onSave, onReset, busy }: { value: Limits; onSave: (l: Limits) => void; onReset?: () => void; busy: boolean }) {
  const [run, setRun] = useState(String(value.run)), [day, setDay] = useState(String(value.day))
  const changed = Number(run) !== value.run || Number(day) !== value.day
  return (
    <div className="flex flex-col gap-2">
      <label className="flex items-center justify-between gap-3 text-sm">One run, at most
        <span className="flex items-center gap-2"><Input className="h-8 w-24 text-right" inputMode="numeric" value={run} onChange={e => setRun(e.target.value.replace(/[^0-9]/g, ""))} />credits</span></label>
      <label className="flex items-center justify-between gap-3 text-sm">One day, at most
        <span className="flex items-center gap-2"><Input className="h-8 w-24 text-right" inputMode="numeric" value={day} onChange={e => setDay(e.target.value.replace(/[^0-9]/g, ""))} />credits</span></label>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={busy || !changed || !Number(run) || !Number(day)} onClick={() => onSave({ run: Number(run), day: Number(day) })}>Save</Button>
        {onReset && value.own && <Button size="sm" variant="outline" disabled={busy} onClick={onReset}>Use every agent's limits</Button>}
      </div>
    </div>
  )
}

/** Usage: the limits every agent has (D214: a runaway stops with a plain reason). */
export function LimitsCard({ canChange }: { canChange: boolean }) {
  const l = useApi<Limits>("settings/limits").data
  const [busy, setBusy] = useState(false)
  if (!l) return null
  const save = async (v: Limits) => {
    setBusy(true)
    try { await api("settings/limits", { body: v }); toast.success("Limits saved"); refresh("settings/limits") } catch (e) { toast.error((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <section className="flex flex-col gap-3 rounded-xl border p-5">
      <div><p className="font-medium">Limits for every agent</p>
        <p className="text-sm text-muted-foreground">An agent that reaches one stops with the reason in its run. Captain's own chats only stop when credits run out. An agent can have its own limits in Settings, Autonomy.</p></div>
      {canChange ? <LimitsForm key={`${l.run}-${l.day}`} value={l} onSave={save} busy={busy} />
        : <p className="text-sm">{creditWords(l.run)} credits a run · {creditWords(l.day)} a day</p>}
    </section>
  )
}

/** An AI or browser agent's panel: its own limits, or every agent's. */
export function AgentLimits({ owner, canChange }: { owner: string; canChange: boolean }) {
  const l = useApi<Limits>(`settings/limits/${owner}`).data
  const [busy, setBusy] = useState(false)
  if (!l) return null
  const send = async (body: object) => {
    setBusy(true)
    try { await api(`settings/limits/${owner}`, { body }); refresh(`settings/limits/${owner}`) } catch (e) { toast.error((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <div className="flex flex-col gap-2 px-4 py-3">
      <p className="text-xs text-muted-foreground">{l.own ? "Its own limits" : "Every agent's limits"}</p>
      {canChange ? <LimitsForm key={`${l.run}-${l.day}-${l.own}`} value={l} onSave={v => send(v)} onReset={() => send({ reset: true })} busy={busy} />
        : <p className="text-sm">{creditWords(l.run)} credits a run · {creditWords(l.day)} a day</p>}
    </div>
  )
}

// ---------- Automation builds (operator only) ----------
// The automation builder's caps for all of 50agents: owned by Automations (`/api/automations/admin/caps`,
// operator only), shown here beside the other operator controls.
type Caps = { build: number; day: number }
export function BuildCaps() {
  const c = useApi<Caps>("automations/admin/caps").data
  const [draft, setDraft] = useState<{ build: string; day: string } | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (c) setDraft({ build: String(c.build), day: String(c.day) }) }, [c])
  if (!c || !draft) return null
  const build = Number(draft.build), day = Number(draft.day)
  const changed = build !== c.build || day !== c.day
  const save = async () => {
    setBusy(true)
    try { await api("automations/admin/caps", { body: { build, day } }); toast.success("Saved"); refresh("automations/admin/caps") }
    catch (e) { toast.error((e as Error).message) }
    finally { setBusy(false) }
  }
  const box = (k: "build" | "day", label: string) => (
    <Input className="h-8 w-24" inputMode="numeric" aria-label={label} value={draft[k]} onChange={e => setDraft(d => d && ({ ...d, [k]: e.target.value.replace(/[^0-9]/g, "") }))} />
  )
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3 text-sm">
      <span className="min-w-0 flex-1 basis-full sm:basis-0"><span className="font-medium">Automation builds</span>
        <span className="block text-xs text-muted-foreground">{creditWords(c.build)} a build, {creditWords(c.day)} a day per person</span></span>
      <span className="flex flex-wrap items-center gap-2">
        {box("build", "Credits a build")}<span className="text-xs text-muted-foreground">a build</span>
        {box("day", "Credits a day per person")}<span className="text-xs text-muted-foreground">a day</span>
        <Button size="sm" variant="outline" disabled={!changed || !build || !day || busy} onClick={save}>Save</Button>
      </span>
    </div>
  )
}

