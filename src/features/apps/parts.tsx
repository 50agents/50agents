// The screen parts an app is assembled from: numbers, board, table, and the record panel. Each draws one
// part of the spec over the app's records, with its phone layout built in. Records are written only through our API,
// as the person's edits; every change lands in the record's story.
import { useMemo, useState, type ReactNode } from "react"
import { ArrowDown, ArrowUp, Search } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { DangerButton, DetailBody, DetailHeader, DetailSection } from "@/components/detail"
import { api, refresh, useApi } from "@/lib/api"
import { cn } from "@/lib/utils"
import { useIsMobile } from "@/hooks/use-mobile"
import { CHIEF } from "@/lib/product"
import { Widget } from "@/widgets/Widget"
import { CrewLast, CrewNeeds, type CrewRow } from "./crew-view"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { tintOf } from "./tints"
import { BlockSafe } from "./safe"
export { BlockSafe }
import { ACTIVITY_MAX, fieldOf, figure, flatParts, isFileField, listOf, meets, shown, stagesOf, valueOf, type AppSpec, type Field, type List, type Number_, type Part, type Rec } from "./spec"
import { FilesField } from "./files-field"
import { lookFor } from "./blocks"
import { PAD } from "./look"
import { ago, FieldInput, LinksScope, Loading, Quiet, sortBy, titleOf, useNarrowed, useScope, useText, Value } from "./bits"
export { FilterScope } from "./bits"
import { CalendarPart, CardsPart, ChartPart, FilterBar, FormPart } from "./blocks-view"
import { relatedOf, weekly } from "./views"
import { ButtonsBlock, CommentsBlock, FileListBlock, GalleryBlock, ProgressBlock, RecCtx, RecordHeaderBlock } from "./record-blocks"

export type AppData = { id: string; name: string; job: string; face: string; status: string; spec: AppSpec; counts: Record<string, number>; checks: string[]; crew: CrewRow[] }
export type Change = { id: number; record: number; by: { kind: "you" | "chief" | "agent" | "import"; name: string }; what: string; before: Record<string, unknown> | null; after: Record<string, unknown> | null; at: string }
/** What a part asks of its page: open a record (or a new one in a list, `data` prefilled: Related's "Add <one>"). */
export type Open = (r: { id: number } | { list: string; data?: Record<string, unknown> }) => void

export const useRecords = (app: string) => useApi<Rec[]>(`apps/${app}/records`, { every: 15_000 })
export const refreshApp = (app: string) => refresh(`apps/${app}`)


// ---------- numbers ----------

export function NumberValue({ spec, n, recs }: { spec: AppSpec; n: Number_; recs: Rec[] }) {
  const v = figure(n, recs).value
  return <>{n.sum ? shown(fieldOf(listOf(spec, n.list), n.sum), v) || "0" : v.toLocaleString()}</>
}

/** Up to 4 numbers; tapping one shows the rows behind it under them (the plan: "numbers open their rows"). Looks (B2): strip (no
 *  look, today's tiles), big (the first large, the rest small beside it), trend (each with its last 8 weeks), list (rows in one card). */
export function Numbers({ spec, items, recs, onOpen, look = "" }: { spec: AppSpec; items: Number_[]; recs: Rec[]; onOpen: Open; look?: string }) {
  const [on, setOn] = useState<number | null>(null)
  const n = on === null ? undefined : items[on]
  const rows = n ? figure(n, recs).rows : []
  const l = n && listOf(spec, n.list)
  const tap = (i: number) => ({ onClick: () => setOn(on === i ? null : i), "aria-pressed": on === i })
  const tile = (x: Number_, i: number, size: "big" | "small" | "plain", trend?: boolean) => (
    <button key={i} {...tap(i)}
      className={cn("flex min-w-0 flex-col items-start gap-2 rounded-2xl border text-left transition-colors hover:bg-muted/40", size === "big" ? `justify-end ${PAD.numBig}` : size === "small" ? PAD.numSmall : PAD.numPlain, on === i && "border-foreground ring-1 ring-foreground")}>
      <span className="text-sm text-muted-foreground">{x.label}</span>
      <span className={cn("font-semibold tracking-tight tabular-nums break-all", size === "big" ? "text-4xl" : size === "small" ? "text-xl" : "text-2xl")}><NumberValue spec={spec} n={x} recs={recs} /></span>
      {trend && <Spark values={weekly(x, recs)} />}
    </button>
  )
  const body = look === "big" ? (
    // by the room the box has, not the window (P171: with the chat docked and a record open the old 2fr/1fr split squeezed the small ones): the big one on top, the rest in a row that wraps
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-4">
      <div className="col-span-full grid">{tile(items[0], 0, "big")}</div>
      {items.slice(1).map((x, i) => tile(x, i + 1, "small"))}
    </div>
  ) : look === "list" ? (
    <div className="divide-y rounded-2xl border">
      {items.map((x, i) => (
        <button key={i} {...tap(i)} className={cn("flex w-full items-baseline gap-3 px-4 py-3 text-left text-sm hover:bg-muted/40", on === i && "bg-muted")}>
          <span className="min-w-0 flex-1 truncate text-muted-foreground">{x.label}</span>
          <span className="text-base font-semibold tabular-nums"><NumberValue spec={spec} n={x} recs={recs} /></span>
        </button>
      ))}
    </div>
  ) : (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(10rem,1fr))] gap-4">{items.map((x, i) => tile(x, i, "plain", look === "trend"))}</div>
  )
  return (
    <div className="flex flex-col gap-4">
      {body}
      {n && l && <div className="flex flex-col gap-2">
        <p className="text-sm text-muted-foreground">{rows.length ? `The ${rows.length === 1 ? "record" : `${rows.length} records`} behind ${n.label}:` : `Nothing behind ${n.label} right now.`}</p>
        {!!rows.length && <Rows list={l} rows={rows.slice(0, 50)} columns={l.fields.filter(f => f.key !== l.title).slice(0, 3).map(f => f.key)} onOpen={onOpen} />}
      </div>}
    </div>
  )
}

/** The trend look's 8 weeks as small bars, oldest first; this week in ink, the rest lighter. */
function Spark({ values }: { values: number[] }) {
  const max = Math.max(1, ...values)
  return (
    <span className="flex h-6 w-full items-end gap-1" role="img" aria-label={`Last 8 weeks: ${values.join(", ")}`}>
      {values.map((v, i) => <span key={i} className={cn("flex-1 rounded-sm", i === values.length - 1 ? "bg-foreground" : "bg-foreground/20")} style={{ height: `${Math.max(8, (v / max) * 100)}%` }} />)}
    </span>
  )
}

// ---------- table ----------

function Rows({ list, rows, columns, onOpen, sort, onSort, empty }: { list: List; rows: Rec[]; columns: string[]; onOpen: Open; sort?: { field: string; desc?: boolean }; onSort?: (f: string) => void; empty?: string }) {
  const phone = useIsMobile(), text = useText()
  const cols = columns.filter(c => c !== list.title)
  if (phone && !rows.length) return <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">{empty}</p>
  if (phone) return (
    <div className="divide-y rounded-2xl border">
      {rows.map(r => (
        <button key={r.id} onClick={() => onOpen(r)} className={cn("flex w-full flex-col items-start gap-1 px-4 text-left hover:bg-muted/40", PAD.rowY)}>
          <span className="text-sm font-medium">{titleOf(list, r)}</span>
          <span className="text-xs text-muted-foreground">{cols.slice(0, 3).filter(c => !["percent", "image"].includes(fieldOf(list, c)?.type ?? "")).map(c => text(fieldOf(list, c), valueOf(r, c))).filter(Boolean).join(" · ")}</span>
          {cols.slice(0, 3).map(c => { const f = fieldOf(list, c); return f && ["percent", "image"].includes(f.type) && r.data[c] != null ? <Value key={c} f={f} v={r.data[c]} /> : null })}
        </button>
      ))}
    </div>
  )
  const head = (key: string, label: string) => (
    <th key={key} className={cn("px-4 text-left text-xs font-medium whitespace-nowrap text-muted-foreground", PAD.cellY)}>
      {onSort ? <button className="inline-flex items-center gap-1 hover:text-foreground" onClick={() => onSort(key)}>{label}{sort?.field === key && (sort.desc ? <ArrowDown className="size-3" /> : <ArrowUp className="size-3" />)}</button> : label}
    </th>
  )
  return (
    <div className="overflow-x-auto rounded-2xl border">
      <table className="w-full text-sm">
        <thead className="border-b bg-muted/30"><tr>{head(list.title, fieldOf(list, list.title)?.label ?? "Name")}{cols.map(c => head(c, fieldOf(list, c)?.label ?? (c === "_created" ? "Added" : "Changed")))}</tr></thead>
        <tbody className="divide-y">
          {!rows.length && <tr><td colSpan={cols.length + 1} className="px-4 py-8 text-center text-muted-foreground">{empty}</td></tr>}
          {rows.map(r => (
            <tr key={r.id} onClick={() => onOpen(r)} className="cursor-pointer hover:bg-muted/40">
              <td className={cn("px-4 font-medium", PAD.cellY)}>{titleOf(list, r)}</td>
              {cols.map(c => <td key={c} className={cn("max-w-64 truncate px-4 text-muted-foreground", PAD.cellY)}>{c.startsWith("_") ? new Date(String(valueOf(r, c))).toLocaleDateString() : <Value f={fieldOf(list, c)} v={r.data[c]} />}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}


export function TablePart({ spec, part, recs, onOpen, preview }: { spec: AppSpec; part: Extract<Part, { type: "table" }>; recs: Rec[]; onOpen: Open; preview?: boolean }) {
  const l = listOf(spec, part.list), narrowed = useNarrowed(part.list)
  const [q, setQ] = useState(""), [sort, setSort] = useState(part.sort)
  const rows = useMemo(() => {
    let r = recs.filter(x => x.list === part.list && meets(x, part.where))
    if (q.trim()) { const t = q.trim().toLowerCase(); r = r.filter(x => Object.values(x.data).some(v => String(v ?? "").toLowerCase().includes(t))) }
    return sort ? sortBy(l, r, sort.field, sort.desc) : r
  }, [recs, part, q, sort, l])
  if (!l) return null
  const all = recs.filter(x => x.list === part.list).length
  return (
    <div className="flex flex-col gap-3">
      {!preview && <div className="flex items-center gap-2">
        <div className="relative max-w-xs flex-1"><Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" /><Input value={q} onChange={e => setQ(e.target.value)} placeholder={`Search ${l.name.toLowerCase()}`} className="pl-9" aria-label={`Search ${l.name}`} /></div>
        <span className="text-sm text-muted-foreground">{rows.length === all ? `${all}` : `${rows.length} of ${all}`}</span>
      </div>}
      <Rows list={l} rows={rows} columns={part.columns ?? []} onOpen={onOpen} sort={sort} onSort={f => setSort(s => ({ field: f, desc: s?.field === f ? !s.desc : false }))}
        empty={all ? (q ? "Nothing matches that." : "Nothing here right now.") : `No ${l.name.toLowerCase()} ${narrowed ? "match" : "yet"}.`} />
    </div>
  )
}

// ---------- board ----------

/** Records in columns by a choice field. Looks (B2): no look is today's board exactly (columns on a desktop, stage pills on a phone);
 *  columns (the same; a stack on a phone), totals (columns with a large total in each head; a stack on a phone), stack (the stages
 *  as groups in one list), lanes (a row per value of the `lanes` choice field, a column per stage; drop a card in a cell to set both). */
export function BoardPart({ app, spec, part, recs, onOpen, preview }: { app: string; spec: AppSpec; part: Extract<Part, { type: "board" }>; recs: Rec[]; onOpen: Open; preview?: boolean }) {
  const l = listOf(spec, part.list), g = fieldOf(l, part.group), phone = useIsMobile(), narrowed = useNarrowed(part.list), text = useText()
  const [drag, setDrag] = useState<number | null>(null), [over, setOver] = useState<string | null>(null), [pick, setPick] = useState(0)
  const rows = recs.filter(x => x.list === part.list && meets(x, part.where))
  if (!l || !g) return null
  const look = lookFor("board", part.look, phone)
  const lane = look === "lanes" ? fieldOf(l, part.lanes ?? "") : undefined
  const cols = [...(g.options ?? [])]
  const none = rows.filter(r => !cols.includes(String(r.data[g.key] ?? "")))
  if (none.length) cols.unshift("")
  const inCol = (c: string, from = rows) => (c ? from.filter(r => r.data[g.key] === c) : from.filter(r => !cols.includes(String(r.data[g.key] ?? "")) || r.data[g.key] === "" || r.data[g.key] == null))
  const totalOf = (c: string, from = rows) => (part.total ? shown(fieldOf(l, part.total), inCol(c, from).reduce((t, r) => t + (Number(r.data[part.total!]) || 0), 0)) : "")
  const total = (c: string) => totalOf(c)
  const tint = (c: string) => tintOf(c, g.options ?? [])
  const move = async (id: number, set: Record<string, string>) => {
    const r = rows.find(x => x.id === id)
    if (!r || Object.entries(set).every(([k, v]) => (r.data[k] ?? "") === v)) return
    try { await api(`apps/${app}/records/${id}`, { body: { set: Object.fromEntries(Object.entries(set).map(([k, v]) => [k, v || null])) } }); await refreshApp(app) } catch (err) { toast.error((err as Error).message) }
  }
  /** Drop handlers for a place on the board: a column, a stack group, or a lane's cell. */
  const dropTo = (key: string, set: Record<string, string>) => phone || preview ? {} : {
    onDragOver: (e: React.DragEvent) => { e.preventDefault(); setOver(key) },
    onDragLeave: () => setOver(o => (o === key ? null : o)),
    onDrop: (e: React.DragEvent) => { e.preventDefault(); if (drag !== null) void move(drag, set); setDrag(null); setOver(null) },
  }
  const card = (r: Rec) => (
    <button key={r.id} draggable={!phone} onDragStart={() => setDrag(r.id)} onDragEnd={() => { setDrag(null); setOver(null) }} onClick={() => onOpen(r)}
      className={cn("flex w-full flex-col items-start gap-1 rounded-lg border bg-background p-3 text-left text-sm hover:border-foreground/30", drag === r.id && "opacity-40")}>
      <span className="font-medium">{titleOf(l, r)}</span>
      {(part.card ?? []).filter(c => c !== l.title).map(c => {
        const f = fieldOf(l, c)
        if (f && ["percent", "multi", "image"].includes(f.type)) return r.data[c] != null ? <span key={c} className="flex w-full text-xs text-muted-foreground"><Value f={f} v={r.data[c]} /></span> : null
        const s = text(f, valueOf(r, c)); return s ? <span key={c} className="text-xs text-muted-foreground">{f && ["date", "yesno", "number"].includes(f.type) ? `${f.label}: ${s}` : s}</span> : null })}
    </button>
  )
  const stageName = (c: string) => c || `No ${g.label.toLowerCase()}`
  const empty = narrowed && !rows.length && !preview ? <Quiet>No {l.name.toLowerCase()} match.</Quiet> : null

  // stack: each stage a tinted head (name, count, total) over its cards, one list
  const stack = (from: Rec[], hideEmpty = false) => (
    <div className="flex flex-col gap-4">
      {cols.map(c => {
        const t = tint(c), these = inCol(c, from)
        if (hideEmpty && !these.length) return null // a lane on a phone: only the stages it has
        return (
          <section key={c || "none"} aria-label={stageName(c)} {...dropTo(`s:${c}`, { [g.key]: c })} className={cn("flex flex-col gap-2 rounded-xl", over === `s:${c}` && "ring-2 ring-foreground/20")}>
            <header className="flex items-baseline gap-2 rounded-lg px-3 py-2 text-sm" style={t ? { background: t.bg } : { background: "var(--muted)" }}>
              <span className="truncate font-semibold">{stageName(c)}</span>
              <span className="text-muted-foreground tabular-nums">{preview ? "" : these.length}</span>
              {part.total && !preview && <span className="ml-auto truncate text-xs tabular-nums text-muted-foreground">{totalOf(c, from)}</span>}
            </header>
            {these.map(card)}
          </section>
        )
      })}
    </div>
  )
  if (empty) return empty
  if (look === "stack") return stack(rows)
  if (look === "lanes" && lane) {
    const lanes = [...(lane.options ?? [])]
    if (rows.some(r => !lanes.includes(String(r.data[lane.key] ?? "")))) lanes.push("")
    const inLane = (v: string) => rows.filter(r => (v ? r.data[lane.key] === v : !lanes.includes(String(r.data[lane.key] ?? "")) || !r.data[lane.key]))
    const laneName = (v: string) => v || `No ${lane.label.toLowerCase()}`
    const laneHead = (v: string, n: number) => { const t = tintOf(v, lane.options ?? []); return (
      <span className="flex min-w-0 items-center gap-2 text-sm font-semibold"><span className="size-2 shrink-0 rounded-full bg-muted-foreground" style={t ? { background: t.dot } : undefined} /><span className="truncate">{laneName(v)}</span>{!preview && <span className="font-normal text-muted-foreground tabular-nums">{n}</span>}</span>
    ) }
    if (phone) return (
      <div className="flex flex-col gap-6">
        {lanes.map(v => { const these = inLane(v); return <div key={v || "none"} className="flex flex-col gap-3">{laneHead(v, these.length)}{these.length ? stack(these, true) : <p className="text-sm text-muted-foreground">Nothing here.</p>}</div> })}
      </div>
    )
    return (
      <div className="overflow-x-auto pb-2">
        <div className="grid gap-2" style={{ gridTemplateColumns: `minmax(7rem, 10rem) repeat(${cols.length}, minmax(11rem, 1fr))` }}>
          <span />
          {cols.map(c => { const t = tint(c); return <span key={c || "none"} className="flex items-baseline gap-2 px-1 text-sm">{t && <span className="size-2 shrink-0 self-center rounded-full" style={{ background: t.dot }} />}<span className="truncate font-semibold">{stageName(c)}</span>{!preview && <span className="text-muted-foreground tabular-nums">{inCol(c).length}</span>}</span> })}
          {lanes.map(v => {
            const these = inLane(v)
            return [
              <div key={`h:${v}`} className="self-start pt-2.5">{laneHead(v, these.length)}</div>,
              ...cols.map(c => {
                const key = `l:${v}:${c}`, t = tint(c)
                return <div key={key} {...dropTo(key, { [g.key]: c, [lane.key]: v })} style={t ? { background: t.bg } : undefined}
                  className={cn("flex min-h-16 flex-col gap-2 rounded-xl bg-muted/50 p-2", over === key && "ring-2 ring-foreground/20")}>{inCol(c, these).map(card)}</div>
              }),
            ]
          })}
        </div>
      </div>
    )
  }
  if (phone) {
    const c = cols[Math.min(pick, cols.length - 1)] ?? ""
    return (
      <div className="flex flex-col gap-3">
        <nav className="-mx-4 flex gap-1.5 overflow-x-auto px-4 [scrollbar-width:none]">
          {cols.map((x, i) => <button key={x || "none"} onClick={() => setPick(i)} style={x !== c && tint(x) ? { background: tint(x)!.bg, borderColor: tint(x)!.border } : undefined} className={cn("shrink-0 rounded-full border px-3 py-1 text-sm", x === c ? "border-foreground bg-foreground text-background" : "text-foreground")}>{x || `No ${g.label.toLowerCase()}`} <span className="opacity-70">{inCol(x).length}</span></button>)}
        </nav>
        {part.total && <p className="text-sm text-muted-foreground">{total(c)} in {c || "no stage"}</p>}
        <div className="flex flex-col gap-2">{inCol(c).map(card)}</div>
        {!inCol(c).length && <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">Nothing in {c || "here"}.</p>}
      </div>
    )
  }
  // columns: today's board ("" and "columns"); totals puts a large total in each column's head
  const big = look === "totals" && !!part.total
  return (
    <div className="flex gap-4 overflow-x-auto pb-2">
      {cols.map(c => (
        <section key={c || "none"} aria-label={c || `No ${g.label}`} {...dropTo(c, { [g.key]: c })}
          style={tint(c) ? { background: tint(c)!.bg } : undefined}
          className={cn("flex flex-1 basis-0 flex-col gap-2.5 self-start rounded-2xl bg-muted/50 p-3", preview ? "min-w-0" : "min-w-52", over === c && "ring-2 ring-foreground/20")}>
          <header className="flex items-baseline gap-2 px-1 pt-0.5 text-sm">
            {tint(c) && <span className="size-2 shrink-0 self-center rounded-full" style={{ background: tint(c)!.dot }} />}
            <span className="truncate font-semibold">{c || `No ${g.label.toLowerCase()}`}</span>
            {!preview && <span className="text-muted-foreground">{inCol(c).length}</span>}
            {part.total && !preview && !big && <span className="ml-auto truncate text-xs tabular-nums text-muted-foreground">{total(c)}</span>}
          </header>
          {big && !preview && <p className="-mt-1 px-1 text-xl font-semibold tracking-tight tabular-nums">{total(c)}</p>}
          {inCol(c).map(card)}
          {preview && !inCol(c).length && [0, 1].map(i => <div key={i} className="flex flex-col gap-1.5 rounded-lg border border-dashed bg-background/60 p-3"><span className="h-2 w-3/4 rounded bg-muted" /><span className="h-1.5 w-1/2 rounded bg-muted" /></div>)}
        </section>
      ))}
    </div>
  )
}

// ---------- the other blocks (B1) ----------


/** The app's recent changes, from `GET /api/apps/:id/changes?lists=&max=` (filtered and limited on the server): who did what, newest first. */
function Activity({ app, spec, part, recs, onOpen }: { app: string; spec: AppSpec; part: Extract<Part, { type: "activity" }>; recs: Rec[]; onOpen: Open }) {
  const qs = new URLSearchParams({ max: String(part.max ?? ACTIVITY_MAX) })
  if (part.lists?.length) qs.set("lists", part.lists.join(","))
  const q = useApi<Change[]>(`apps/${app}/changes?${qs}`, { every: 15_000 })
  const byId = new Map(recs.map(r => [r.id, r]))
  const rows = q.data ?? []
  return (
    <DetailSection title="Recent activity">
      {rows.length ? rows.map(c => {
        const r = byId.get(c.record), l = listOf(spec, r?.list ?? "")
        return (
          <button key={c.id} onClick={() => r && onOpen(r)} disabled={!r} className="block w-full text-left enabled:hover:bg-muted/40">
            <StoryLine c={c} list={l} />
            {r && <span className="-mt-1.5 block px-4 pb-2.5 text-xs text-muted-foreground">{titleOf(l, r)}</span>}
          </button>
        )
      }) : <p className="px-4 py-3 text-sm text-muted-foreground">{q.data ? "Nothing has changed yet." : "Loading…"}</p>}
    </DetailSection>
  )
}

const TONE = { plain: "text-sm text-muted-foreground", note: "rounded-xl border bg-muted/40 px-4 py-3 text-sm", warning: "rounded-xl border border-warning/30 bg-warning/10 px-4 py-3 text-sm" }

type View = { app: string; spec: AppSpec; recs: Rec[]; onOpen: Open; preview?: boolean; /** the records are still loading (B2 blocks draw their shape) */ loading?: boolean; /** the app's crew, for the needs and crew blocks */ crew?: CrewRow[]; /** a section's Open link goes to a screen */ onGo?: (screen: string) => void }

/** One block of a screen. `preview` (the plan's sketch, an empty app): no records are read, the crew blocks and activity are a quiet line.
 *  Inside a `FilterScope` (a screen with a filter bar) every block but the bar and a form draws only the records its list's filter passes. */
export function PartView(props: View & { part: Part }) {
  // a relation shows its linked record's title from every record (not the filter's), and a tap opens it (B3)
  return <LinksScope value={{ spec: props.spec, recs: props.recs, onOpen: props.preview ? undefined : props.onOpen }}><PartInner {...props} /></LinksScope>
}
function PartInner({ part, ...v0 }: View & { part: Part }) {
  const scope = useScope()
  const narrowedRecs = useMemo(() => (scope ? scope.apply(v0.recs) : v0.recs), [scope, v0.recs])
  const v = part.type === "filter" || part.type === "form" ? v0 : { ...v0, recs: narrowedRecs }
  const { app, spec, recs, onOpen, preview, loading } = v
  const kids = (ps: Part[]) => (Array.isArray(ps) ? ps : []).map((p, i) => <BlockSafe key={i}><PartView {...v0} part={p} /></BlockSafe>)
  switch (part.type) {
    case "numbers": return part.items?.length ? <Numbers spec={spec} items={part.items} recs={recs} onOpen={onOpen} look={lookFor("numbers", part.look, false)} /> : null
    case "cards": return <CardsPart spec={spec} part={part} recs={recs} onOpen={onOpen} onGo={v.onGo} preview={preview} loading={loading} />
    case "calendar": return <CalendarPart spec={spec} part={part} recs={recs} onOpen={onOpen} preview={preview} loading={loading} />
    case "chart": return <ChartPart spec={spec} part={part} recs={recs} onOpen={onOpen} preview={preview} loading={loading} />
    case "form": return <FormPart app={app} spec={spec} part={part} recs={recs} onOpen={onOpen} />
    case "filter": return <FilterBar spec={spec} part={part} recs={recs} onOpen={onOpen} preview={preview} loading={loading} />
    case "board": return <BoardPart app={app} spec={spec} part={part} recs={recs} onOpen={onOpen} preview={preview} />
    case "table": return <TablePart spec={spec} part={part} recs={recs} onOpen={onOpen} preview={preview} />
    case "needs": return v.crew ? <CrewNeeds crew={v.crew} max={part.max} /> : preview ? <Quiet>What your crew asks of you shows here.</Quiet> : null
    case "crew": return v.crew ? <CrewLast crew={v.crew} /> : preview ? <Quiet>Your crew shows here.</Quiet> : null
    case "activity": return preview || !app ? <Quiet>Recent changes show here.</Quiet> : <Activity app={app} spec={spec} part={part} recs={recs} onOpen={onOpen} />
    case "text": return <p className={TONE[part.tone ?? "plain"]}>{part.text}</p>
    // B4: the record-page blocks draw only inside a record's layout (check() keeps them off screens); the other three draw in both
    case "record_header": return <RecordHeaderBlock part={part} />
    case "file_list": return <FileListBlock app={app} part={part} />
    case "comments": return <CommentsBlock app={app} part={part} />
    case "progress": return <ProgressBlock spec={spec} part={part} recs={recs} preview={preview} loading={loading} />
    case "gallery": return <GalleryBlock spec={spec} part={part} recs={recs} onOpen={onOpen} preview={preview} loading={loading} />
    case "buttons": return <ButtonsBlock app={app} part={part} onOpen={onOpen} preview={preview} />
    case "section": return (
      <section className="flex flex-col gap-4">
        <div className="flex items-baseline gap-3"><h2 className="text-base font-semibold">{part.title}</h2>{part.open && v.onGo && <button className="ml-auto text-sm text-muted-foreground hover:text-foreground" onClick={() => v.onGo!(part.open!)}>Open</button>}</div>
        {part.note && <p className="-mt-2 text-sm text-muted-foreground">{part.note}</p>}
        {kids(part.parts)}
      </section>
    )
    case "columns": return (
      <div className={cn("grid grid-cols-1 gap-6", (part.cols ?? []).length >= 3 ? "md:grid-cols-3" : "md:grid-cols-2")}>
        {(part.cols ?? []).map((c, i) => <div key={i} className="flex min-w-0 flex-col gap-6">{kids(c)}</div>)}
      </div>
    )
    case "tabs": return (
      <Tabs defaultValue="0">
        <TabsList variant="line">{(part.tabs ?? []).map((t, i) => <TabsTrigger key={i} value={String(i)}>{t.name}</TabsTrigger>)}</TabsList>
        {(part.tabs ?? []).map((t, i) => <TabsContent key={i} value={String(i)} className="flex flex-col gap-4">{kids(t?.parts)}</TabsContent>)}
      </Tabs>
    )
  }
}

// ---------- one record ----------

const who = (c: Change) => (c.by.kind === "you" ? "You" : c.by.kind === "chief" ? CHIEF : c.by.kind === "import" ? `From ${c.by.name}` : c.by.name)

/** One line of a record's story: who did what. */
export function StoryLine({ c, list }: { c: Change; list?: List }) {
  const text = useText()
  const changed = c.after ? Object.keys(c.after).map(k => {
    const f = fieldOf(list, k), to = f?.type === "link" && c.after![k] != null ? text(f, c.after![k]) || "a record now gone" : text(f, c.after![k])
    return `${f?.label ?? k} ${to ? `to ${to}` : "cleared"}`
  }) : []
  if (c.what === "files") { const a = (c.after ?? {}) as { field?: string; added?: string; removed?: string }, f = fieldOf(list, a.field ?? ""); return <div className="flex gap-3 px-4 py-2.5 text-sm"><span className="min-w-0 flex-1 break-words"><span className="font-medium">{who(c)}</span> {a.added ? `added ${a.added}` : `removed ${a.removed ?? "a file"}`}{f ? ` ${a.added ? "to" : "from"} ${f.label}` : ""}</span><span className="shrink-0 text-xs text-muted-foreground">{ago(c.at)}</span></div> }
  if (c.what === "note") return <div className="flex gap-3 px-4 py-2.5 text-sm"><span className="min-w-0 flex-1"><span className="font-medium">{who(c)}</span>: {String((c.after as { note?: string })?.note ?? "")}</span><span className="shrink-0 text-xs text-muted-foreground">{ago(c.at)}</span></div>
  const what = c.what === "added" ? (c.by.kind === "import" ? `brought it in` : "added it") : c.what === "removed" ? "removed it" : c.what === "restored" ? "brought it back" : `changed ${changed.join(", ")}`
  return <div className="flex gap-3 px-4 py-2.5 text-sm"><span className="min-w-0 flex-1"><span className="font-medium">{who(c)}</span> {what}</span><span className="shrink-0 text-xs text-muted-foreground">{ago(c.at)}</span></div>
}

/** A record (or a new one): its fields to edit, Save, its story, Remove. Lives in DetailPanel. Its story is keyed on the record's updatedAt and polls every 15 s, so a crew member's change shows while the panel is open. */
export function RecordView(props: { app: string; spec: AppSpec; open: { id: number } | { list: string; data?: Record<string, unknown> }; recs: Rec[]; onClose: () => void; onSaved: (id: number) => void; onOpen?: Open }) {
  return <LinksScope value={{ spec: props.spec, recs: props.recs, onOpen: props.onOpen }}><RecordInner {...props} /></LinksScope>
}
function RecordInner({ app, spec, open, recs, onClose, onSaved, onOpen }: { app: string; spec: AppSpec; open: { id: number } | { list: string; data?: Record<string, unknown> }; recs: Rec[]; onClose: () => void; onSaved: (id: number) => void; onOpen?: Open }) {
  const rec = "id" in open ? recs.find(r => r.id === open.id) : undefined
  const l = listOf(spec, rec?.list ?? ("list" in open ? open.list : ""))
  const [edit, setEdit] = useState<Record<string, unknown>>(() => {
    // a new one starts in the first stage, so it shows up on the board at once
    const l0 = !("id" in open) ? listOf(spec, open.list) : undefined, st = l0 && stagesOf(spec, l0)
    // Related's "Add <one>" fills its link; only fields the list has and that are typed in (never files)
    const pre = !("id" in open) && l0 ? Object.fromEntries(Object.entries(open.data ?? {}).filter(([k]) => { const f = fieldOf(l0, k); return f && !isFileField(f) })) : {}
    return { ...(st?.options?.length ? { [st.key]: st.options[0] } : {}), ...pre }
  }), [busy, setBusy] = useState(false)
  const story = useApi<Change[]>(`apps/${app}/records/${rec?.id}/story?v=${encodeURIComponent(rec?.updatedAt ?? "")}`, { enabled: !!rec, every: 15_000 })
  if (!l) return null
  // B4: the list's record layout (when it has one) is drawn above the details, scoped to this record; its comments block takes the notes out of "What happened"
  const layout = rec && Array.isArray(l.record) && l.record.length ? l.record : null
  const noted = !!layout && flatParts(layout).some(p => p.type === "comments")
  if ("id" in open && !rec) return <DetailBody><p className="pt-6 text-sm text-muted-foreground">This record is gone.</p></DetailBody>
  const val = (k: string) => (k in edit ? edit[k] : rec?.data[k])
  const dirty = Object.keys(edit).length > 0, ready = rec ? dirty : !!(l && edit[l.title])
  async function save() {
    setBusy(true)
    try {
      const out = rec ? await api<Rec>(`apps/${app}/records/${rec.id}`, { body: { set: edit } }) : await api<Rec>(`apps/${app}/records`, { body: { list: l!.key, data: edit } })
      setEdit({}); await refreshApp(app); onSaved(out.id)
      toast.success(rec ? "Saved." : `${l!.one} added.`)
    } catch (err) { toast.error((err as Error).message) }
    setBusy(false)
  }
  async function remove() {
    if (!rec) return
    await api(`apps/${app}/records/${rec.id}/delete`, { body: {} }); await refreshApp(app); onClose()
    toast(`${titleOf(l, rec)} removed.`, { action: { label: "Undo", onClick: async () => { await api(`apps/${app}/records/${rec.id}/restore`, { body: {} }); await refreshApp(app) } } })
  }
  return (
    <>
      <DetailHeader title={rec ? titleOf(l, rec) : `New ${l.one.toLowerCase()}`} subtitle={rec ? `${l.one} · added ${ago(rec.createdAt)}` : `In ${l.name}`}
        actions={(dirty || !rec) && <>
          <Button onClick={save} disabled={busy || !ready}>{busy ? "Saving…" : rec ? "Save" : `Add ${l.one.toLowerCase()}`}</Button>
          <Button variant="outline" onClick={() => (rec ? setEdit({}) : onClose())}>{rec ? "Discard" : "Cancel"}</Button>
        </>} />
      <DetailBody>
        {rec && [...new Set((story.data ?? []).map(c => (c.after as { need?: string } | null)?.need).filter((n): n is string => !!n))].map(n => <Widget key={n} spec={{ type: "needs", props: { id: n } }} act={() => {}} />)}
        {layout && rec && <RecCtx.Provider value={{ rec, list: l }}><div className="flex flex-col gap-6">{layout.map((p, i) => <BlockSafe key={i}><PartView app={app} spec={spec} recs={recs} onOpen={onOpen ?? (() => {})} part={p} /></BlockSafe>)}</div></RecCtx.Provider>}
        {rec && (() => { const rows = (story.data ?? []).filter(c => !(noted && c.what === "note")); return <DetailSection title="What happened">{rows.length ? rows.map(c => <StoryLine key={c.id} c={c} list={l} />) : <p className="px-4 py-3 text-sm text-muted-foreground">{story.data ? "Nothing has happened yet." : "Loading…"}</p>}</DetailSection> })()}
        <DetailSection title="Details" bare>
          <form className="flex flex-col gap-4" onSubmit={e => { e.preventDefault(); if (dirty) void save() }}>
            {l.fields.map(f => isFileField(f) ? (
              <div key={f.key} className="flex flex-col gap-2">
                <span className="text-sm text-muted-foreground">{f.label}</span>
                {rec ? <FilesField app={app} record={rec.id} f={f} value={rec.data[f.key]} /> : <p className="text-sm text-muted-foreground">Add the {l.one.toLowerCase()} first, then add {f.type === "image" ? "pictures" : "files"} here.</p>}
              </div>
            ) : (
              <div key={f.key} className={cn("flex gap-2", f.type === "yesno" ? "flex-row items-center justify-between" : "flex-col")}>
                <label htmlFor={`field-${f.key}`} className="text-sm text-muted-foreground">{f.label}</label>
                <FieldInput f={f} value={val(f.key)} onChange={v => setEdit(e => ({ ...e, [f.key]: v }))} recs={recs} spec={spec} />
                {f.type === "link" && rec && !(f.key in edit) && rec.data[f.key] != null && onOpen && <span className="text-xs"><Value f={f} v={rec.data[f.key]} /></span>}
              </div>
            ))}
          </form>
        </DetailSection>
        {rec && <Related spec={spec} rec={rec} recs={recs} onOpen={onOpen} />}
        {rec && <DangerButton onClick={remove}>Remove {l.one.toLowerCase()}</DangerButton>}
      </DetailBody>
    </>
  )
}

/** A short empty state that says what will appear and how. */
export const Empty = ({ children }: { children: ReactNode }) => <p className="rounded-xl border border-dashed px-4 py-10 text-center text-sm text-muted-foreground">{children}</p>

/** B3: the records of other lists that point to this one by a relation, each opening its record, with "Add <one>" that starts a new
 *  one with the relation already filled. Nothing shows when no list links here. */
function Related({ spec, rec, recs, onOpen }: { spec: AppSpec; rec: Rec; recs: Rec[]; onOpen?: Open }) {
  const groups = relatedOf(spec, rec, recs)
  if (!groups.length) return null
  return (
    <DetailSection title="Related">
      {groups.map(g => (
        <div key={`${g.list.key}.${g.field.key}`} className="flex flex-col">
          <div className="flex items-center gap-3 px-4 py-2.5">
            <span className="min-w-0 flex-1 truncate text-sm font-medium">{g.list.name}{groups.filter(x => x.list.key === g.list.key).length > 1 ? ` · ${g.field.label}` : ""} <span className="font-normal text-muted-foreground tabular-nums">{g.rows.length}</span></span>
            {onOpen && <Button type="button" variant="outline" size="sm" onClick={() => onOpen({ list: g.list.key, data: { [g.field.key]: rec.id } })}>Add {g.list.one.toLowerCase()}</Button>}
          </div>
          {g.rows.length ? g.rows.slice(0, 50).map(r => (
            <button key={r.id} type="button" onClick={() => onOpen?.({ id: r.id })} disabled={!onOpen} className="block w-full truncate px-4 py-2 text-left text-sm enabled:hover:bg-muted/40">{titleOf(g.list, r)}</button>
          )) : <p className="px-4 pb-3 text-sm text-muted-foreground">No {g.list.name.toLowerCase()} point here yet.</p>}
          {g.rows.length > 50 && <p className="px-4 pb-3 text-xs text-muted-foreground">and {g.rows.length - 50} more</p>}
        </div>
      ))}
    </DetailSection>
  )
}
