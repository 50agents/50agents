// Small pieces every block draws with (moved out of parts.tsx in B2 so the B2 blocks share them): a record's title, a sort, a
// quiet line, a choice's tinted chip, one field's input, a loading shape, and the filter scope a screen's filter bar sets.
import { createContext, useContext, useMemo, useState, type ReactNode } from "react"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Switch } from "@/components/ui/switch"
import { Skeleton } from "@/components/ui/skeleton"
import { Progress } from "@/components/ui/progress"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { replace } from "@/lib/router"
import { tintOf } from "./tints"
import { X } from "lucide-react"
import { fieldOf, filesOf, flatParts, listOf, picksOf, shown, valueOf, type AppSpec, type Field, type List, type Part, type Rec } from "./spec"
import { filterOn, linkedRec, narrow, NO_FILTER, readFilter, writeFilter, type FilterState } from "./views"

export const titleOf = (l: List | undefined, r: Rec, key?: string) => (l ? shown(fieldOf(l, key ?? l.title), valueOf(r, key ?? l.title)) : "") || "Untitled"
export const sortBy = (l: List | undefined, rows: Rec[], field: string, desc?: boolean) => {
  const f = fieldOf(l, field), num = f && ["number", "money", "percent"].includes(f.type)
  return [...rows].sort((a, b) => {
    const x = valueOf(a, field), y = valueOf(b, field)
    if (x == null || x === "") return 1
    if (y == null || y === "") return -1
    const c = num ? Number(x) - Number(y) : String(x).localeCompare(String(y))
    return desc ? -c : c
  })
}

/** "just now", "5 min ago", "3 h ago", else the day. */
export const ago = (iso: string) => {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60_000)
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" })
}
export const Quiet = ({ children }: { children: ReactNode }) => <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">{children}</p>
/** While the records load: the block's rough shape, quiet. */
export const Loading = ({ h = "h-40" }: { h?: string }) => <Skeleton className={`${h} w-full rounded-2xl`} aria-label="Loading" />

// ---------- relations and the new field types (B3) ----------

/** What a block's values need to name a linked record: the app's spec, its records (all of them, not a filter's), and how to open one. */
type Links = { spec: AppSpec; recs: Rec[]; onOpen?: (r: { id: number }) => void }
const LinkCtx = createContext<Links | null>(null)
export const LinksScope = ({ value, children }: { value: Links; children: ReactNode }) => <LinkCtx.Provider value={value}>{children}</LinkCtx.Provider>
/** A value in words, a relation as the linked record's title (never its id; "" when it is gone or unknown). */
export function useText() {
  const ctx = useContext(LinkCtx)
  return (f: Field | undefined, v: unknown) => {
    if (f?.type !== "link") return shown(f, v)
    const r = ctx && v != null && v !== "" ? linkedRec(ctx.spec, f, v, ctx.recs) : undefined
    return r ? titleOf(listOf(ctx!.spec, r.list), r) : ""
  }
}

/** A percent as a thin bar with its number ("45%"). */
export function PercentBar({ v, className }: { v: unknown; className?: string }) {
  const n = Math.max(0, Math.min(100, Number(v)))
  if (v == null || v === "" || !Number.isFinite(n)) return null
  return (
    <span className={`inline-flex w-full min-w-20 max-w-40 items-center gap-2 ${className ?? ""}`}>
      <Progress value={n} className="flex-1" aria-label={`${n}%`} />
      <span className="shrink-0 text-xs tabular-nums text-foreground">{shown({ key: "", label: "", type: "percent" }, v)}</span>
    </span>
  )
}
/** A multi's picks as quiet chips, each in its option's tint. */
export function Picks({ f, v, max = 3 }: { f: Field; v: unknown; max?: number }) {
  const ps = picksOf(v)
  if (!ps.length) return null
  return <span className="inline-flex max-w-full flex-wrap gap-1">{ps.slice(0, max).map(p => <Chip key={p} f={f} v={p} />)}{ps.length > max && <span className="self-center text-xs text-muted-foreground">+{ps.length - max}</span>}</span>
}
/** An image field in a cell: its first picture small, and "+N" for the rest. */
export function Thumb({ v, size = "size-8" }: { v: unknown; size?: string }) {
  const fs = filesOf(v)
  if (!fs.length) return null
  return <span className="inline-flex items-center gap-1.5">{fs[0].url ? <img src={fs[0].url} alt={fs[0].name} loading="lazy" referrerPolicy="no-referrer" className={`${size} rounded-md border object-cover`} /> : <span className={`${size} rounded-md border bg-muted`} />}{fs.length > 1 && <span className="text-xs text-muted-foreground">+{fs.length - 1}</span>}</span>
}

/** A choice or multi shows as quiet chips, a percent as a bar, a picture as a thumbnail, a relation as the linked title (a tap opens
 *  it); everything else as words. */
export function Value({ f, v }: { f?: Field; v: unknown }) {
  const ctx = useContext(LinkCtx), text = useText()
  if (f?.type === "percent") return <PercentBar v={v} />
  if (f?.type === "multi") return <Picks f={f} v={v} />
  if (f?.type === "image") return <Thumb v={v} />
  const s = text(f, v)
  if (!s) return null
  if (f?.type === "choice") return <Chip f={f} v={s} />
  if (f?.type === "link" && ctx?.onOpen) {
    const r = linkedRec(ctx.spec, f, v, ctx.recs)!
    return <button type="button" className="max-w-full truncate text-left text-foreground underline decoration-foreground/30 underline-offset-2 hover:decoration-foreground" onClick={e => { e.stopPropagation(); ctx.onOpen!({ id: r.id }) }}>{s}</button>
  }
  return <>{s}</>
}
/** A choice value as its tinted chip (tints.ts: the stage's colour, the same on every block). */
export function Chip({ f, v, className }: { f: Field; v: string; className?: string }) {
  const t = tintOf(v, f.options ?? [])
  return <span className={`inline-block max-w-full truncate rounded-full border px-2 py-0.5 text-xs text-foreground ${className ?? ""}`} style={t ? { background: t.bg, borderColor: t.border } : undefined}>{v}</span>
}

const NONE = "__none"
/** One field's input, for every field type (the record panel and the form block). `idPrefix` keeps two forms' ids apart. */
export function FieldInput({ f, value, onChange, recs, spec, idPrefix = "field", disabled }: { f: Field; value: unknown; onChange: (v: unknown) => void; recs: Rec[]; spec: AppSpec; idPrefix?: string; disabled?: boolean }) {
  const id = `${idPrefix}-${f.key}`, v = value ?? ""
  switch (f.type) {
    case "long": return <Textarea id={id} value={String(v)} onChange={e => onChange(e.target.value)} rows={3} disabled={disabled} />
    case "yesno": return <Switch id={id} checked={!!value} onCheckedChange={onChange} disabled={disabled} />
    case "choice": return (
      <Select value={v === "" ? NONE : String(v)} onValueChange={x => onChange(x === NONE ? "" : x)} disabled={disabled}>
        <SelectTrigger id={id} className="w-full"><SelectValue /></SelectTrigger>
        <SelectContent><SelectItem value={NONE}>None</SelectItem>{f.options?.map(o => <SelectItem key={o} value={o}>{o}</SelectItem>)}</SelectContent>
      </Select>
    )
    case "percent": return (
      <div className="relative">
        <Input id={id} type="number" inputMode="decimal" min={0} max={100} step="any" value={String(v)} onChange={e => onChange(e.target.value)} disabled={disabled} className="pr-8" />
        <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-sm text-muted-foreground">%</span>
      </div>
    )
    case "multi": {
      const picks = picksOf(value), left = (f.options ?? []).filter(o => !picks.includes(o))
      return (
        <div className="flex flex-col gap-2">
          {!!picks.length && <div className="flex flex-wrap gap-1.5">{picks.map(p => (
            <span key={p} className="inline-flex items-center gap-1 rounded-full border py-0.5 pr-1 pl-2.5 text-xs">{p}
              <button type="button" aria-label={`Take off ${p}`} disabled={disabled} onClick={() => onChange(picks.filter(x => x !== p))} className="grid size-4 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"><X className="size-3" /></button>
            </span>))}</div>}
          {left.length > 0 && <Select value="" onValueChange={x => onChange([...picks, x])} disabled={disabled}>
            <SelectTrigger id={id} className="w-full"><SelectValue placeholder={picks.length ? "Add another" : "Pick one or more"} /></SelectTrigger>
            <SelectContent>{left.map(o => <SelectItem key={o} value={o}>{o}</SelectItem>)}</SelectContent>
          </Select>}
        </div>
      )
    }
    case "image": case "file": return null // added on the saved record (RecordView's FilesField), never typed
    case "link": {
      const to = listOf(spec, f.to ?? "")
      return (
        <Select value={v === "" ? NONE : String(v)} onValueChange={x => onChange(x === NONE ? "" : Number(x))} disabled={disabled}>
          <SelectTrigger id={id} className="w-full"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value={NONE}>None</SelectItem>{recs.filter(r => r.list === to?.key).slice(0, 200).map(r => <SelectItem key={r.id} value={String(r.id)}>{titleOf(to, r)}</SelectItem>)}</SelectContent>
        </Select>
      )
    }
    default: return <Input id={id} value={String(v)} onChange={e => onChange(e.target.value)} disabled={disabled}
      type={f.type === "date" ? "date" : f.type === "number" || f.type === "money" ? "number" : f.type === "email" ? "email" : f.type === "url" ? "url" : f.type === "phone" ? "tel" : "text"}
      inputMode={f.type === "number" || f.type === "money" ? "decimal" : undefined} />
  }
}

// ---------- the filter scope (B2) ----------

type FilterPart = Extract<Part, { type: "filter" }>
type Scope = {
  /** The filter bar of a list on this screen (the first one: check() allows one per list) and what it is set to. */
  of: (list: string) => { part: FilterPart; state: FilterState } | undefined
  set: (list: string, s: FilterState) => void
  /** The records with every set filter applied to its own list. */
  apply: (recs: Rec[]) => Rec[]
}
const ScopeCtx = createContext<Scope | null>(null)
export const useScope = () => useContext(ScopeCtx)
/** Is the list's filter narrowing it right now? (Its blocks then say "No <name> match" when empty, not "No <name> yet".) */
export const useNarrowed = (list: string) => { const s = useScope(); return filterOn(s?.of(list)?.state) }

/** Around a screen's blocks (and Overview's): each filter bar's state, read from the URL query and written back (`?q=`, `?chip=`,
 *  `?when=`; a second list's filter keys by its list) unless `url` is off (the walkthrough). Keyed by the screen by its parent, so
 *  leaving the screen (which drops the query) clears it. */
export function FilterScope({ parts, url = true, children }: { parts: Part[]; url?: boolean; children: ReactNode }) {
  // the first filter of each list on the screen; kept by its content so a fresh parts array (Overview's homeOf) changes nothing
  const found = (() => {
    const seen = new Map<string, FilterPart>()
    for (const p of flatParts(parts)) if (p.type === "filter" && typeof p.list === "string" && !seen.has(p.list)) seen.set(p.list, p)
    return [...seen.values()]
  })()
  const sig = JSON.stringify(found)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const filters = useMemo(() => found, [sig])
  const [states, setStates] = useState<Record<string, FilterState>>(() => Object.fromEntries(filters.map((f, i) => [f.list, url && typeof location !== "undefined" ? readFilter(location.search, f.list, i === 0) : NO_FILTER])))
  const scope = useMemo<Scope>(() => ({
    of: list => { const part = filters.find(f => f.list === list); return part ? { part, state: states[list] ?? NO_FILTER } : undefined },
    set: (list, s) => {
      setStates(x => ({ ...x, [list]: s }))
      const i = filters.findIndex(f => f.list === list)
      if (url && i >= 0) replace(`${location.pathname}${writeFilter(location.search, list, i === 0, s)}`)
    },
    apply: recs => filters.reduce((rs, f) => narrow(rs, f, states[f.list] ?? NO_FILTER), recs),
  }), [filters, states, url])
  if (!filters.length) return <>{children}</>
  return <ScopeCtx.Provider value={scope}>{children}</ScopeCtx.Provider>
}
