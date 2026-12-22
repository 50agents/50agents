// The B2 blocks drawn: cards, calendar, chart, form and the filter bar. Each reads one list's records (already narrowed by the
// screen's filter bar, `FilterScope` in bits.tsx), works out what to show with the pure helpers in `views.ts`, and draws it in the
// 50agents look (DESIGN.md): ink, hairlines, bordered cards, status tints only where they mean a stage. Each has its own empty line,
// a loading shape, and works at 375 and at 1280.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { ChevronLeft, ChevronRight, ImageIcon, Search, X } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { api, refresh } from "@/lib/api"
import { cn } from "@/lib/utils"
import { useIsMobile } from "@/hooks/use-mobile"
import { lookFor } from "./blocks"
import { PAD } from "./look"
import { tintOf } from "./tints"
import { ChartDonut, ChartPlot, useChartWidth } from "@/widgets/chart-draw"
import { Chip, FieldInput, Loading, Quiet, sortBy, titleOf, useNarrowed, useScope, useText, Value } from "./bits"
import { fieldOf, filesOf, flatParts, LIMITS, listOf, meets, picksOf, shown, stagesOf, valueOf, type AppSpec, type Field, type List, type Part, type Rec } from "./spec"
import { addDays, addMonths, agenda, capDay, capGroups, capList, calendarDays, chartGroups, filterOn, formCheck, formValue, monthGrid, NO_FILTER, passes, todayKey, weekOf, WHENS, type FilterState, type Group, type When } from "./views"

type Open = (r: { id: number } | { list: string; data?: Record<string, unknown> }) => void
type Base = { spec: AppSpec; recs: Rec[]; onOpen: Open; preview?: boolean; loading?: boolean }
const lower = (s: string) => s.toLowerCase()
/** "No leads yet." or, while a filter narrows the list, "No leads match." */
const emptyWords = (l: List, narrowed: boolean) => `No ${lower(l.name)} ${narrowed ? "match" : "yet"}.`
const rowsOf = (recs: Rec[], list: string, where: Parameters<typeof meets>[1]) => recs.filter(r => r.list === list && meets(r, where))
/** A field's value in a card line: dates, numbers and yes/no say what they are ("Due: 3 Dec"); words stand alone; a relation is its
 *  linked record's title. A percent, a multi and a picture draw (a bar, chips, a thumbnail) instead (B3). */
const DRAWN = ["percent", "multi", "image"]
const lineOf = (f: Field | undefined, r: Rec, key: string, text: (f: Field | undefined, v: unknown) => string) => {
  const s = text(f, valueOf(r, key))
  return s && f && ["date", "yesno", "number"].includes(f.type) ? `${f.label}: ${s}` : s
}

// ---------- cards ----------

/** Only a real web address is drawn as a photo; an image field (B3) shows its first picture by its fresh link. */
const photoUrl = (v: unknown) => { const f = filesOf(v)[0]; if (f) return f.url ?? null; return typeof v === "string" && /^https?:\/\/\S+$/i.test(v.trim()) ? v.trim() : null }
function Photo({ src, className }: { src: string | null; className?: string }) {
  const [bad, setBad] = useState(false)
  useEffect(() => setBad(false), [src])
  return (
    <div className={cn("grid place-items-center overflow-hidden bg-muted", className)}>
      {src && !bad ? <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBad(true)} className="size-full object-cover" />
        : <ImageIcon className="size-6 text-muted-foreground/50" aria-hidden />}
    </div>
  )
}

export function CardsPart({ spec, part, recs, onOpen, onGo, preview, loading }: Base & { part: Extract<Part, { type: "cards" }>; onGo?: (screen: string) => void }) {
  const l = listOf(spec, part.list), phone = useIsMobile(), narrowed = useNarrowed(part.list), text = useText()
  const look = lookFor("cards", part.look, phone)
  const rows = useMemo(() => { const r = rowsOf(recs, part.list, part.where); return part.sort ? sortBy(l, r, part.sort.field, part.sort.desc) : r }, [recs, part, l])
  if (!l) return null
  if (loading) return <Loading />
  if (!rows.length) return <Quiet>{preview ? `Your ${lower(l.name)} show here as cards.` : emptyWords(l, narrowed)}</Quiet>
  const title = part.title ?? l.title, status = fieldOf(l, part.status ?? ""), chosen = (Array.isArray(part.fields) ? part.fields : []).filter(k => k !== title && k !== part.status && k !== part.image)
  // P178c: a list with a money field always shows it on its cards, first, even when the change left it out
  const money = l.fields.find(f => f.type === "money" && f.key !== title && f.key !== part.status && f.key !== part.image)?.key
  const fields = money ? [money, ...chosen.filter(k => k !== money)] : chosen
  const lines = (r: Rec, n = 4) => fields.slice(0, n).filter(k => !DRAWN.includes(fieldOf(l, k)?.type ?? "")).map(k => lineOf(fieldOf(l, k), r, k, text)).filter(Boolean)
  /** The card's drawn values (B3): a percent bar, multi chips, a thumbnail (not on the image look, whose photo is the card's top). */
  const drawn = (r: Rec, n = 4) => fields.slice(0, n).map(k => fieldOf(l, k)).filter((f): f is Field => !!f && DRAWN.includes(f.type) && r.data[f.key] != null && !(look === "image" && f.type === "image"))
    .map(f => <span key={f.key} className="flex min-w-0 text-xs text-muted-foreground"><Value f={f} v={r.data[f.key]} /></span>)
  const badge = (r: Rec) => { const v = status && shown(status, valueOf(r, status.key)); return v ? <Chip f={status} v={v} className="shrink-0" /> : null }
  const seen = rows.slice(0, LIMITS.cards), more = rows.length - seen.length
  // "and N more" opens a screen with this list's table, when there is one
  const table = spec.screens.find(sc => flatParts(sc.parts).some(p => p.type === "table" && p.list === l.key))
  const name = (r: Rec) => titleOf(l, r, title)

  const body = (() => {
    if (look === "row") return (
      <div className="divide-y rounded-2xl border">
        {seen.map(r => (
          <button key={r.id} onClick={() => onOpen(r)} className={cn("flex w-full items-center gap-3 px-4 text-left hover:bg-muted/40", PAD.cardRowY)}>
            <span className="grid size-9 shrink-0 place-items-center rounded-full bg-muted text-sm font-medium" aria-hidden>{name(r).trim().charAt(0).toUpperCase() || "?"}</span>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="truncate text-sm font-medium">{name(r)}</span>
              {!!lines(r).length && <span className="truncate text-xs text-muted-foreground">{lines(r).join(" · ")}</span>}
              {drawn(r)}
            </span>
            {badge(r)}
          </button>
        ))}
      </div>
    )
    if (look === "image") return (
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
        {seen.map(r => (
          <button key={r.id} onClick={() => onOpen(r)} className="flex min-w-0 flex-col overflow-hidden rounded-xl border text-left hover:border-foreground/30">
            <Photo src={photoUrl(part.image ? valueOf(r, part.image) : null)} className="aspect-[4/3] w-full border-b" />
            <span className={cn("flex min-w-0 flex-col gap-1", PAD.cardTile)}>
              <span className="flex items-start gap-2"><span className="min-w-0 flex-1 truncate text-sm font-medium">{name(r)}</span>{badge(r)}</span>
              {lines(r, 2).map((x, i) => <span key={i} className="truncate text-xs text-muted-foreground">{x}</span>)}
              {drawn(r, 2)}
            </span>
          </button>
        ))}
      </div>
    )
    if (look === "compact") return (
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6">
        {seen.map(r => {
          const second = [status && shown(status, valueOf(r, status.key)), lines(r, 1)[0]].filter(Boolean).join(" · ")
          return (
            <button key={r.id} onClick={() => onOpen(r)} className={cn("flex min-w-0 flex-col gap-0.5 rounded-lg border px-3 text-left hover:border-foreground/30", PAD.cardCompactY)}>
              <span className="truncate text-sm font-medium" title={name(r)}>{name(r)}</span>
              <span className="line-clamp-2 text-xs break-words text-muted-foreground" title={second}>{second || " "}</span>
            </button>
          )
        })}
      </div>
    )
    // tile (the default)
    return (
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {seen.map(r => (
          <button key={r.id} onClick={() => onOpen(r)} className={cn("flex min-h-28 min-w-0 flex-col gap-1.5 rounded-xl border text-left hover:border-foreground/30", PAD.cardImage)}>
            <span className="flex items-start gap-2"><span className="min-w-0 flex-1 text-sm font-medium break-words">{name(r)}</span>{badge(r)}</span>
            {lines(r).map((x, i) => <span key={i} className="truncate text-xs text-muted-foreground">{x}</span>)}
            {drawn(r)}
          </button>
        ))}
      </div>
    )
  })()
  return (
    <div className="flex flex-col gap-3">
      {body}
      {more > 0 && (table && onGo
        ? <button onClick={() => onGo(table.key)} className="self-start text-sm text-muted-foreground hover:text-foreground">and {more} more</button>
        : <p className="text-sm text-muted-foreground">and {more} more</p>)}
    </div>
  )
}

// ---------- calendar ----------

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
const dateOf = (key: string) => new Date(`${key}T12:00:00`)
const dayWords = (key: string, o: Intl.DateTimeFormatOptions) => dateOf(key).toLocaleDateString(undefined, o)

export function CalendarPart({ spec, part, recs, onOpen, preview, loading }: Base & { part: Extract<Part, { type: "calendar" }> }) {
  const l = listOf(spec, part.list), phone = useIsMobile(), narrowed = useNarrowed(part.list)
  const look = lookFor("calendar", part.look, phone)
  const today = todayKey()
  const [anchor, setAnchor] = useState(today), [picked, setPicked] = useState<string | null>(null), [early, setEarly] = useState(false)
  const rows = useMemo(() => rowsOf(recs, part.list, part.where), [recs, part])
  const { days, undated } = useMemo(() => calendarDays(rows, part.date, part.end), [rows, part.date, part.end])
  if (!l) return null
  if (loading) return <Loading h="h-72" />
  if (!rows.length) return <Quiet>{preview ? `Your ${lower(l.name)} show here by ${lower(fieldOf(l, part.date)?.label ?? "date")}.` : emptyWords(l, narrowed)}</Quiet>
  const color = fieldOf(l, part.color ?? ""), dateLabel = lower(fieldOf(l, part.date)?.label ?? "date")
  const tint = (r: Rec) => (color ? tintOf(String(valueOf(r, color.key) ?? ""), color.options ?? []) : null)
  const on = (k: string) => days.get(k) ?? []
  const chip = (r: Rec) => { const t = tint(r); return (
    <button key={r.id} onClick={() => onOpen(r)} title={titleOf(l, r)} style={t ? { background: t.bg, borderColor: t.border } : undefined}
      className="block w-full truncate rounded-md border bg-background px-1.5 py-0.5 text-left text-xs hover:border-foreground/30">{titleOf(l, r)}</button>
  ) }
  const line = (r: Rec) => { const t = tint(r), c = color && shown(color, valueOf(r, color.key)), end = part.end ? shown(fieldOf(l, part.end), valueOf(r, part.end)) : ""; return (
    <button key={r.id} onClick={() => onOpen(r)} className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm hover:bg-muted/40">
      <span className="size-2 shrink-0 rounded-full bg-foreground/30" style={t ? { background: t.dot } : undefined} aria-hidden />
      <span className="min-w-0 flex-1 truncate">{titleOf(l, r)}</span>
      {(c || end) && <span className="shrink-0 truncate text-xs text-muted-foreground">{[c, end && `to ${end}`].filter(Boolean).join(" · ")}</span>}
    </button>
  ) }
  const lines = (rs: Rec[]) => { const { shown, more } = capList(rs); return <>{shown.map(line)}{more > 0 && <p className="px-4 py-2 text-xs text-muted-foreground">and {more} more</p>}</> }
  const dayHead = (k: string) => <p className="bg-muted/30 px-4 py-2 text-xs font-medium text-muted-foreground uppercase">{k === today ? "Today, " : ""}{dayWords(k, { weekday: "short", day: "numeric", month: "short" })}</p>
  const noDate = undated > 0 && <p className="text-sm text-muted-foreground">{undated} {undated === 1 ? `${lower(l.one)} has` : `${lower(l.name)} have`} no {dateLabel}.</p>
  const nav = (step: (k: string, n: number) => string, label: string) => (
    <div className="flex items-center gap-2">
      <h3 className="min-w-0 flex-1 truncate text-base font-semibold">{label}</h3>
      <Button variant="outline" size="sm" onClick={() => { setAnchor(today); setPicked(null) }} disabled={step(anchor, 0) === step(today, 0)}>Today</Button>
      <Button variant="ghost" size="icon-sm" aria-label="Before" onClick={() => { setAnchor(a => step(a, -1)); setPicked(null) }}><ChevronLeft /></Button>
      <Button variant="ghost" size="icon-sm" aria-label="After" onClick={() => { setAnchor(a => step(a, 1)); setPicked(null) }}><ChevronRight /></Button>
    </div>
  )
  const pickedList = picked && (
    <div className="divide-y rounded-2xl border">{dayHead(picked)}{on(picked).length ? lines(on(picked)) : <p className="px-4 py-3 text-sm text-muted-foreground">Nothing on this day.</p>}</div>
  )

  if (look === "week") {
    const week = weekOf(anchor)
    const label = `${dayWords(week[0], { day: "numeric", month: "short" })} to ${dayWords(week[6], { day: "numeric", month: "short", year: week[6].slice(0, 4) === today.slice(0, 4) ? undefined : "numeric" })}`
    const step = (k: string, n: number) => addDays(weekOf(k)[0], n * 7)
    return (
      <div className="flex flex-col gap-3">
        {nav(step, label)}
        {phone
          ? <div className="divide-y rounded-2xl border">{week.map(k => <div key={k}>{dayHead(k)}{on(k).length ? lines(on(k)) : <p className="px-4 py-2.5 text-sm text-muted-foreground/70">Nothing</p>}</div>)}</div>
          : <div className="grid grid-cols-7 gap-2">
            {week.map((k, i) => (
              <div key={k} className="flex min-h-44 min-w-0 flex-col gap-1.5 rounded-xl border p-2">
                <span className={cn("px-0.5 text-xs", k === today ? "font-semibold text-foreground" : "text-muted-foreground")}>{DAYS[i]} {+k.slice(8, 10)}</span>
                {(({ shown, more }) => <>{shown.map(chip)}{more > 0 && <button onClick={() => setPicked(k)} className="self-start px-1 text-xs text-muted-foreground hover:text-foreground">+{more}</button>}</>)(capDay(on(k)))}
              </div>
            ))}
          </div>}
        {!phone && pickedList}
        {noDate}
      </div>
    )
  }
  if (look === "agenda") {
    const { next, earlier } = agenda(days, today), nextCap = capGroups(next), earlyCap = capGroups(earlier)
    const more = (n: number) => n > 0 && <p className="px-4 py-2 text-xs text-muted-foreground">and {n} more</p>
    return (
      <div className="flex flex-col gap-3">
        {!!earlier.length && <Button variant="outline" size="sm" className="self-start" onClick={() => setEarly(e => !e)}>{early ? "Hide earlier" : `Earlier (${earlier.reduce((t, [, rs]) => t + rs.length, 0)})`}</Button>}
        <div className="divide-y rounded-2xl border">
          {early && <>{earlyCap.shown.map(([k, rs]) => <div key={k} className="opacity-70">{dayHead(k)}{rs.map(line)}</div>)}{more(earlyCap.more)}</>}
          {next.length ? <>{nextCap.shown.map(([k, rs]) => <div key={k}>{dayHead(k)}{rs.map(line)}</div>)}{more(nextCap.more)}</> : <p className="px-4 py-6 text-center text-sm text-muted-foreground">Nothing in the next 30 days.</p>}
        </div>
        {noDate}
      </div>
    )
  }
  if (look === "strip") {
    const week = weekOf(today), sel = picked ?? today
    const n = on(sel).length
    return (
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-7 gap-1.5">
          {week.map((k, i) => (
            <button key={k} onClick={() => setPicked(k)} aria-pressed={k === sel}
              className={cn("flex flex-col items-center gap-1 rounded-xl border py-2 text-xs", k === sel ? "border-foreground bg-foreground text-background" : "hover:bg-muted/40")}>
              <span className={k === sel ? "opacity-80" : "text-muted-foreground"}>{DAYS[i].charAt(0)}</span>
              <span className="text-sm font-semibold tabular-nums">{+k.slice(8, 10)}</span>
              <span className="flex h-1.5 gap-0.5">{on(k).slice(0, 3).map(r => <span key={r.id} className={cn("size-1.5 rounded-full", k === sel ? "bg-background" : "bg-foreground/50")} />)}</span>
            </button>
          ))}
        </div>
        <p className="text-center text-sm text-muted-foreground">{n ? `${n} ${n === 1 ? lower(l.one) : lower(l.name)}` : `No ${lower(l.name)}`} on {sel === today ? "today" : dayWords(sel, { weekday: "long" })}</p>
        {!!n && <div className="divide-y rounded-2xl border">{lines(on(sel))}</div>}
        {noDate}
      </div>
    )
  }
  // month (the default)
  const grid = monthGrid(anchor), month = anchor.slice(0, 7)
  const label = dayWords(`${month}-01`, { month: "long", year: "numeric" })
  const step = (k: string, n: number) => addMonths(k, n)
  return (
    <div className="flex flex-col gap-3">
      {nav(step, label)}
      <div className="overflow-hidden rounded-2xl border">
        <div className="grid grid-cols-7 border-b bg-muted/30">{DAYS.map(d => <span key={d} className="px-2 py-1.5 text-xs text-muted-foreground">{d}</span>)}</div>
        <div className="grid grid-cols-7 gap-px bg-border">
          {grid.flat().map(k => {
            const rs = on(k), out = k.slice(0, 7) !== month
            return (
              <div key={k} className={cn("flex min-h-24 min-w-0 flex-col gap-1 p-1.5", out ? "bg-muted/30" : "bg-background")}>
                <span className={cn("grid size-6 place-items-center rounded-full text-xs tabular-nums", k === today ? "bg-foreground font-semibold text-background" : out ? "text-muted-foreground/60" : "text-muted-foreground")}>{+k.slice(8, 10)}</span>
                {(({ shown, more }) => <>{shown.map(chip)}{more > 0 && <button onClick={() => setPicked(k)} className="self-start px-1 text-xs text-muted-foreground hover:text-foreground">+{more}</button>}</>)(capDay(rs))}
              </div>
            )
          })}
        </div>
      </div>
      {pickedList}
      {noDate}
    </div>
  )
}

// ---------- chart ----------

export function ChartPart({ spec, part, recs, preview, loading }: Base & { part: Extract<Part, { type: "chart" }> }) {
  const l = listOf(spec, part.list), narrowed = useNarrowed(part.list)
  const [ref, w] = useChartWidth<HTMLDivElement>()
  const groups = useMemo(() => chartGroups(part, l, recs), [part, l, recs])
  if (!l) return null
  const any = recs.some(r => r.list === part.list && meets(r, part.where))
  const sumF = fieldOf(l, part.sum ?? "")
  const byWords = typeof part.by === "string" ? lower(fieldOf(l, part.by)?.label ?? part.by) : part.by?.bucket === "month" ? "month" : "week"
  const caption = `${sumF ? sumF.label : `${l.name}${typeof part.by !== "string" && part.by?.field === "_created" ? " added" : ""}`} by ${byWords}`
  const fmt = (v: number) => (sumF ? shown(sumF, v) || "0" : v.toLocaleString())
  const axis = (v: number) => (sumF?.type === "money" ? new Intl.NumberFormat(undefined, { style: "currency", currency: sumF.currency || "USD", notation: "compact", maximumFractionDigits: 1 }).format(v) : new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 }).format(v))
  const frame = (inner: React.ReactNode) => (
    <figure className="flex flex-col gap-3 rounded-2xl border p-4 md:p-5">
      <figcaption className="text-sm font-medium">{caption}</figcaption>
      <div ref={ref} className="min-w-0 text-foreground">{inner}</div>
    </figure>
  )
  if (loading) return frame(<Loading h="h-48" />)
  if (!any) return frame(<p className="py-10 text-center text-sm text-muted-foreground">{preview ? `A chart of your ${lower(l.name)} shows here.` : emptyWords(l, narrowed)}</p>)
  if (part.kind === "donut") { const by = typeof part.by === "string" ? fieldOf(l, part.by) : undefined; return frame(<ChartDonut groups={groups} fmt={fmt} colourOf={g => (by ? tintOf(g.key, by.options ?? [])?.dot : undefined)} />) }
  return frame(<ChartPlot groups={groups} kind={part.kind} w={w} fmt={fmt} axis={axis} label={caption} whole={!sumF} />)
}

// ---------- form ----------

/** A quick add: the record panel's own path (`POST /apps/:id/records`) and its inputs (`FieldInput`), so every field type works
 *  and the server's checks and words are the same. A new one starts in the list's first stage when the stage is not on the form. */
export function FormPart({ app, spec, part, recs, onOpen }: Base & { app: string; part: Extract<Part, { type: "form" }> }) {
  const l = listOf(spec, part.list)
  const [vals, setVals] = useState<Record<string, unknown>>({}), [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(""), [added, setAdded] = useState<{ id: number; title: string } | null>(null)
  if (!l) return null
  const fields = (Array.isArray(part.fields) ? part.fields : []).map(k => fieldOf(l, k)).filter((f): f is Field => !!f)
  const required = new Set([...(part.required ?? []), l.title])
  const stage = stagesOf(spec, l)
  const { missing, wrong } = formCheck(l, fields.map(f => f.key), [...required], vals)
  const touched = Object.values(vals).some(v => v !== "" && v !== undefined && v !== null)
  const off = !app // the plan's sketch has no app; an empty app's Overview (preview) still adds its first one
  const ready = !off && !busy && !missing.length && !wrong.length
  const set = (k: string, v: unknown) => { setVals(x => ({ ...x, [k]: v })); setFailed(""); setAdded(null) }
  async function add() {
    if (!ready) return
    setBusy(true); setFailed("")
    const data: Record<string, unknown> = Object.fromEntries(Object.entries(vals).filter(([k]) => fields.some(f => f.key === k)))
    const st = stagesOf(spec, l!)
    if (st?.options?.length && !(st.key in data)) data[st.key] = st.options[0]
    try {
      const out = await api<Rec>(`apps/${app}/records`, { body: { list: l!.key, data } })
      setVals({}); setAdded({ id: out.id, title: titleOf(l, out) })
      toast.success("Added", { action: { label: "Open it", onClick: () => onOpen({ id: out.id }) } })
      await refresh(`apps/${app}`) // the app and its records (a prefix)
    } catch (err) { setFailed((err as Error).message) }
    setBusy(false)
  }
  const id = `form-${l.key}`
  return (
    <form className="flex flex-col gap-5 rounded-2xl border p-4 md:p-6" onSubmit={e => { e.preventDefault(); void add() }} aria-label={part.button?.trim() || `Add ${lower(l.one)}`}>
      <h3 className="text-base font-semibold">New {lower(l.one)}</h3>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {fields.map(f => (
          <div key={f.key} className={cn("flex min-w-0 gap-2", f.type === "yesno" ? "flex-row items-center justify-between" : "flex-col", f.type === "long" && "md:col-span-2")}>
            <label htmlFor={`${id}-${f.key}`} className="flex items-baseline gap-2 text-sm text-muted-foreground">{f.label}{required.has(f.key) && <span className="text-xs text-muted-foreground/70">Required</span>}</label>
            <FieldInput f={f} value={formValue(vals, f, stage)} onChange={v => set(f.key, v)} recs={recs} spec={spec} idPrefix={id} disabled={off || busy} />
          </div>
        ))}
      </div>
      <div className="flex flex-col items-start gap-2">
        <Button type="submit" variant="outline" disabled={!ready}>{busy ? "Adding…" : part.button?.trim() || `Add ${lower(l.one)}`}</Button>
        {touched && !!missing.length && <p className="text-sm text-muted-foreground">Still needed: {missing.join(", ")}.</p>}
        {touched && wrong.map(w => <p key={w} className="text-sm text-muted-foreground">{w}</p>)}
        {failed && <p role="alert" className="text-sm text-destructive">{failed}</p>}
        {added && !touched && <p className="text-sm text-muted-foreground">Added {added.title}. <button type="button" className="font-medium text-foreground underline-offset-4 hover:underline" onClick={() => onOpen({ id: added.id })}>Open it</button></p>}
      </div>
    </form>
  )
}

// ---------- filter bar ----------

/** Search, a choice's chips (several at once; All clears) and a date range, over the records of its list on this screen: every
 *  other block of that list draws only what passes. Its state is the screen's (`FilterScope`), kept in the URL. */
export function FilterBar({ spec, part, recs, preview, loading }: Base & { part: Extract<Part, { type: "filter" }> }) {
  const l = listOf(spec, part.list), scope = useScope()
  const entry = scope?.of(part.list)
  const [own, setOwn] = useState<FilterState>(NO_FILTER) // with no scope (the plan's sketch) it is only drawn
  // the scope's own filter for this list (compared by content: the spec is read again every few seconds, so objects are new)
  const mine = !!entry && (entry.part === part || JSON.stringify(entry.part) === JSON.stringify(part))
  const state = mine ? entry!.state : own
  const set = (s: FilterState) => (mine ? scope!.set(part.list, s) : setOwn(s))
  const all = useMemo(() => recs.filter(r => r.list === part.list), [recs, part.list])
  const hits = useMemo(() => all.filter(r => passes(r, part, state)).length, [all, part, state])
  if (!l || (entry && !mine)) return null // a second filter of the same list (check() refuses it): the first one rules
  const chip = fieldOf(l, part.chip ?? ""), date = part.date === "_created" ? { label: "Added" } : fieldOf(l, part.date ?? "")
  const search = (part.search ?? []).map(k => fieldOf(l, k)).filter(Boolean) as Field[]
  const on = filterOn(state), off = preview || loading
  const toggle = (o: string) => set({ ...state, chips: state.chips.includes(o) ? state.chips.filter(x => x !== o) : [...state.chips, o] })
  const count = (o: string) => all.filter(r => { const v = valueOf(r, chip!.key); return (Array.isArray(v) ? picksOf(v) : [String(v ?? "")]).some(x => x.toLowerCase() === o.toLowerCase()) }).length
  return (
    <div className="flex flex-col gap-3" role="search" aria-label={`Filter ${lower(l.name)}`}>
      <div className="flex flex-wrap items-center gap-2">
        {!!search.length && <div className="relative w-full min-w-0 md:w-auto md:max-w-sm md:flex-1">
          <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input value={state.q} onChange={e => set({ ...state, q: e.target.value })} disabled={off} placeholder={`Search ${lower(l.name)}`} aria-label={`Search ${lower(l.name)} by ${search.map(f => lower(f.label)).join(", ")}`} className="pl-9" />
        </div>}
        {date && <Select value={state.when || "any"} onValueChange={v => set({ ...state, when: (v === "any" ? "" : v) as When })} disabled={off}>
          <SelectTrigger className="w-auto min-w-40" aria-label={`${date.label}: when`}><span className="text-muted-foreground">{date.label}:</span><SelectValue /></SelectTrigger>
          <SelectContent>{WHENS.map(w => <SelectItem key={w.key || "any"} value={w.key || "any"}>{w.label}</SelectItem>)}</SelectContent>
        </Select>}
        {!off && <span className="text-sm text-muted-foreground tabular-nums">{on ? `${hits} of ${all.length}` : all.length}</span>}
        {on && <Button variant="ghost" size="sm" onClick={() => set(NO_FILTER)}><X />Clear</Button>}
      </div>
      {chip && <nav className="-mx-4 flex gap-1.5 overflow-x-auto px-4 [scrollbar-width:none] md:mx-0 md:flex-wrap md:px-0" aria-label={chip.label}>
        <button onClick={() => set({ ...state, chips: [] })} disabled={off} aria-pressed={!state.chips.length}
          className={cn("shrink-0 rounded-full border px-3 py-1 text-sm", !state.chips.length ? "border-foreground bg-foreground text-background" : "text-foreground hover:bg-muted/40")}>All</button>
        {(chip.options ?? []).map(o => {
          const picked = state.chips.includes(o), t = tintOf(o, chip.options ?? [])
          return (
            <button key={o} onClick={() => toggle(o)} disabled={off} aria-pressed={picked} style={!picked && t ? { background: t.bg, borderColor: t.border } : undefined}
              className={cn("shrink-0 rounded-full border px-3 py-1 text-sm", picked ? "border-foreground bg-foreground text-background" : "text-foreground")}>
              {o}{!off && <span className="ml-1 opacity-60 tabular-nums">{count(o)}</span>}
            </button>
          )
        })}
      </nav>}
      {on && !hits && <div className="flex items-center gap-3 rounded-xl border border-dashed px-4 py-3 text-sm text-muted-foreground">
        <span className="flex-1">No {lower(l.name)} match.</span>
        <Button variant="outline" size="sm" onClick={() => set(NO_FILTER)}>Clear</Button>
      </div>}
    </div>
  )
}
