// The B4 blocks drawn: record header, file list, comments (a record's own page only), progress, gallery and buttons (a screen or a
// record page). Each works out what to show with the pure helpers in `views.ts` (tested in `blocks-b4.test.ts`), reads only the
// 50agents look (ink, hairlines, bordered cards; amber only on a bar below its warning, always with words), and has its own empty
// line. Links to files come fresh from GET /records and are never stored. Nothing here starts a crew duty or calls anything outside.
import { createContext, useContext, useMemo, useState } from "react"
import { ImageIcon, Mail, Phone } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Textarea } from "@/components/ui/textarea"
import { DetailSection } from "@/components/detail"
import { api, refresh, useApi } from "@/lib/api"
import { cn } from "@/lib/utils"
import { CHIEF } from "@/lib/product"
import { ago, Loading, Quiet, titleOf, useText } from "./bits"
import { FilesField } from "./files-field"
import { fieldOf, filesOf, isFileField, LIMITS, listOf, safeLink, type AppSpec, type ButtonItem, type List, type Part, type Rec } from "./spec"
import { contactHref, galleryPicks, notesOf, progressBars, progressWords, recordPictures, recordProgress, type Bar } from "./views"

type Open = (r: { id: number } | { list: string; data?: Record<string, unknown> }) => void

/** The record whose page is being drawn, for the blocks of its record layout. */
export type RecScope = { rec: Rec; list: List }
export const RecCtx = createContext<RecScope | null>(null)
export const useRec = () => useContext(RecCtx)

type Change = { id: number; record: number; by: { kind: string; name: string }; what: string; after: Record<string, unknown> | null; at: string }

// ---------- record header ----------

/** A picture that falls back to a quiet square when it is missing or fails to load (never a broken-image icon). */
function Pic({ src, alt, className }: { src: string | null | undefined; alt: string; className?: string }) {
  const [bad, setBad] = useState(false)
  return (
    <span className={cn("grid shrink-0 place-items-center overflow-hidden bg-muted", className)}>
      {src && !bad ? <img src={src} alt={alt} loading="lazy" referrerPolicy="no-referrer" onError={() => setBad(true)} className="size-full object-cover" /> : <ImageIcon className="size-5 text-muted-foreground/50" aria-hidden />}
    </span>
  )
}

export function RecordHeaderBlock({ part }: { part: Extract<Part, { type: "record_header" }> }) {
  const ctx = useRec(), text = useText()
  if (!ctx) return null
  const { rec, list } = ctx, title = titleOf(list, rec)
  const sub = part.subtitle ? text(fieldOf(list, part.subtitle), rec.data[part.subtitle]) : ""
  const pic = part.image && fieldOf(list, part.image)?.type === "image" ? filesOf(rec.data[part.image])[0] : undefined
  const contacts = (Array.isArray(part.contacts) ? part.contacts : []).slice(0, LIMITS.contacts).flatMap(k => {
    const f = fieldOf(list, k), c = f && (f.type === "email" || f.type === "phone") ? contactHref(f.type, rec.data[k]) : null
    return c ? [{ key: k, ...c }] : []
  })
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-xl border p-4">
      {pic && <Pic src={pic.url} alt={pic.name} className="size-14 rounded-xl border" />}
      <div className="min-w-0 flex-1">
        <p className="truncate text-base font-semibold">{title}</p>
        {sub && <p className="truncate text-sm text-muted-foreground">{sub}</p>}
      </div>
      {contacts.length > 0 && (
        <div className="flex shrink-0 gap-2">
          {contacts.map(c => <Button key={c.key} asChild variant="outline" size="sm"><a href={c.href}>{c.label === "Call" ? <Phone /> : <Mail />}{c.label}</a></Button>)}
        </div>
      )}
    </div>
  )
}

// ---------- file list ----------

export function FileListBlock({ app, part }: { app: string; part: Extract<Part, { type: "file_list" }> }) {
  const ctx = useRec()
  const f = ctx && fieldOf(ctx.list, part.field)
  if (!ctx || !f || !isFileField(f)) return null
  return <DetailSection title={f.label} bare><FilesField app={app} record={ctx.rec.id} f={f} value={ctx.rec.data[f.key]} readOnly={part.upload === false} sort={part.sort ?? "newest"} /></DetailSection>
}

// ---------- comments ----------

const authorOf = (by: { kind: string; name: string }) => (by.kind === "you" ? "You" : by.kind === "chief" ? CHIEF : by.name)

/** The thread: the record's story rows that are notes (people's comments and crew notes), newest first, written as plain text. */
export function CommentsBlock({ app, part }: { app: string; part: Extract<Part, { type: "comments" }> }) {
  const ctx = useRec()
  const q = useApi<Change[]>(`apps/${app}/records/${ctx?.rec.id}/story?notes=1`, { enabled: !!ctx, every: 15_000 })
  const [text, setText] = useState(""), [busy, setBusy] = useState(false)
  if (!ctx) return null
  const notes = notesOf(q.data ?? [], Math.min(part.max ?? 20, LIMITS.comments)), post = part.post !== false
  const ready = !!text.trim() && text.trim().length <= LIMITS.comment && !busy
  async function send() {
    if (!ready) return
    setBusy(true)
    try { await api(`apps/${app}/records/${ctx!.rec.id}/comment`, { body: { text } }); setText(""); await refresh(`apps/${app}/records/${ctx!.rec.id}/story`) }
    catch (err) { toast.error((err as Error).message) }
    setBusy(false)
  }
  return (
    <DetailSection title="Comments" bare>
      <div className="flex flex-col gap-3">
        {post && (
          <div className="flex flex-col gap-2">
            <Textarea value={text} onChange={e => setText(e.target.value)} placeholder="Write a comment" aria-label="Write a comment" rows={2} maxLength={LIMITS.comment + 100} />
            <div className="flex items-center gap-3">
              <Button type="button" size="sm" onClick={() => void send()} disabled={!ready}>{busy ? "Posting…" : "Post"}</Button>
              {text.trim().length > LIMITS.comment - 100 && <span className={cn("text-xs tabular-nums", text.trim().length > LIMITS.comment ? "text-destructive" : "text-muted-foreground")}>{text.trim().length.toLocaleString()} of {LIMITS.comment.toLocaleString()}</span>}
            </div>
          </div>
        )}
        {q.data === undefined ? <Loading h="h-16" /> : notes.length ? (
          <ul className="divide-y rounded-xl border">
            {notes.map(n => (
              <li key={n.id} className="flex flex-col gap-1 px-4 py-3 text-sm">
                <p className="flex items-baseline gap-2"><span className="font-medium">{authorOf(n.by)}</span><span className="text-xs text-muted-foreground">{ago(n.at)}</span></p>
                <p className="break-words whitespace-pre-wrap">{n.text}</p>
              </li>
            ))}
          </ul>
        ) : <p className="rounded-xl border border-dashed px-4 py-4 text-center text-sm text-muted-foreground">No comments yet.</p>}
      </div>
    </DetailSection>
  )
}

// ---------- progress ----------

/** One bar: the label and its percent (the truth, even past 100), the bar capped at full, and the sum in words. Amber only below the
 *  warning, and then the words say so as well. */
function BarRow({ b, unit, warnBelow }: { b: Bar; unit?: string; warnBelow?: number }) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline gap-3 text-sm"><span className="min-w-0 flex-1 truncate">{b.label}</span><span className="font-medium tabular-nums">{b.pct}%</span></div>
      <span role="progressbar" aria-label={`${b.label}: ${b.pct}%`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(b.pct, 100)} className="block h-1.5 overflow-hidden rounded-full bg-muted">
        <span className={cn("block h-full rounded-full", b.warn ? "bg-warning" : "bg-primary")} style={{ width: `${b.bar}%` }} />
      </span>
      <p className="text-xs text-muted-foreground">{progressWords(b, unit)}{b.warn && warnBelow !== undefined ? ` · Below ${warnBelow}% of the target` : ""}{b.over ? " · Over the target" : ""}</p>
    </div>
  )
}

export function ProgressBlock({ spec, part, recs, preview, loading }: { spec: AppSpec; part: Extract<Part, { type: "progress" }>; recs: Rec[]; preview?: boolean; loading?: boolean }) {
  const ctx = useRec()
  const bars = useMemo(() => (ctx ? [] : progressBars(part, listOf(spec, part.list ?? ""), recs)), [ctx, part, spec, recs])
  if (ctx) {
    const b = recordProgress(part, ctx.list, ctx.rec), f = fieldOf(ctx.list, part.field ?? "")
    return <div className="rounded-xl border px-4 py-3">{b ? <BarRow b={b} unit={part.unit} warnBelow={part.warn_below} /> : <p className="text-sm text-muted-foreground">{f ? `${f.label} is not set yet.` : "Nothing to show."}</p>}</div>
  }
  if (!listOf(spec, part.list ?? "")) return null
  if (preview) return <Quiet>A progress bar shows here.</Quiet>
  if (loading) return <Loading h="h-24" />
  if (!bars.length) return <Quiet>Nothing to show yet.</Quiet>
  return <div className="flex flex-col gap-4 rounded-2xl border p-5">{bars.map(b => <BarRow key={b.key || "all"} b={b} unit={part.unit} warnBelow={part.warn_below} />)}</div>
}

// ---------- gallery ----------

const COLS = { 2: "sm:grid-cols-2", 3: "sm:grid-cols-3", 4: "sm:grid-cols-4" } as const

export function GalleryBlock({ spec, part, recs, onOpen, preview, loading }: { spec: AppSpec; part: Extract<Part, { type: "gallery" }>; recs: Rec[]; onOpen: Open; preview?: boolean; loading?: boolean }) {
  const ctx = useRec(), text = useText()
  const l = ctx ? ctx.list : listOf(spec, part.list ?? "")
  const tiles = useMemo(() => {
    if (!l) return []
    if (ctx) return recordPictures(ctx.rec, part.field).map(file => ({ key: file.id, rec: ctx.rec, file }))
    return galleryPicks(recs, l.key, part.field).map(x => ({ key: `${x.rec.id}:${x.file.id}`, ...x }))
  }, [ctx, l, recs, part.field])
  if (!l) return null
  if (!ctx && preview) return <Quiet>Pictures show here.</Quiet>
  if (!ctx && loading) return <Loading />
  if (!tiles.length) return <Quiet>{ctx ? "No pictures yet." : `No pictures in ${l.name.toLowerCase()} yet.`}</Quiet>
  const cols = COLS[part.columns === 2 || part.columns === 4 ? part.columns : 3]
  return (
    <div className={cn("grid grid-cols-2 gap-3", cols)}>
      {tiles.map(t => {
        const title = part.title ? text(fieldOf(l, part.title), t.rec.data[part.title]) : "", caption = part.caption ? text(fieldOf(l, part.caption), t.rec.data[part.caption]) : ""
        const pic = <Pic src={t.file.url} alt={title || t.file.name} className="aspect-square w-full rounded-lg border" />
        return (
          <figure key={t.key} className="flex min-w-0 flex-col gap-1.5">
            {ctx ? <a href={t.file.url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${t.file.name}`}>{pic}</a>
              : <button type="button" onClick={() => onOpen({ id: t.rec.id })} aria-label={`Open ${title || titleOf(l, t.rec)}`} className="text-left">{pic}</button>}
            {(title || caption) && <figcaption className="min-w-0 text-sm">{title && <span className="block truncate font-medium">{title}</span>}{caption && <span className="block truncate text-xs text-muted-foreground">{caption}</span>}</figcaption>}
          </figure>
        )
      })}
    </div>
  )
}

// ---------- buttons ----------

const VARIANT = { plain: "outline", primary: "default", danger: "destructive" } as const

/** Up to 4 buttons. Add opens the new-record panel filled in (it never writes by itself); Set changes one field of this record through
 *  the record's own Save route, so it lands in its story as "You changed ..."; Link opens https or mailto in a new tab. A button with
 *  "confirm" asks first. Nothing here starts a crew duty. */
export function ButtonsBlock({ app, part, onOpen, preview }: { app: string; part: Extract<Part, { type: "buttons" }>; onOpen: Open; preview?: boolean }) {
  const ctx = useRec()
  const [ask, setAsk] = useState<ButtonItem | null>(null), [busy, setBusy] = useState(false)
  const items = (Array.isArray(part.items) ? part.items : []).filter((x): x is ButtonItem => !!x && typeof x === "object" && typeof x.label === "string").slice(0, LIMITS.buttons)
  if (!items.length) return null
  async function run(it: ButtonItem) {
    if (it.action === "add" && it.list) { onOpen({ list: it.list, data: it.data && typeof it.data === "object" ? Object.fromEntries(Object.entries(it.data).slice(0, LIMITS.buttonData)) : undefined }); return }
    if (it.action === "set" && ctx && it.field && typeof it.value === "string") {
      setBusy(true)
      try { await api(`apps/${app}/records/${ctx.rec.id}`, { body: { set: { [it.field]: it.value } } }); await refresh(`apps/${app}`); toast.success("Saved.") }
      catch (err) { toast.error((err as Error).message) }
      setBusy(false)
      return
    }
    if (it.action === "link") { const href = safeLink(it.url); if (href) window.open(href, "_blank", "noopener,noreferrer") }
  }
  const press = (it: ButtonItem) => { if (it.confirm) setAsk(it); else void run(it) }
  const usable = (it: ButtonItem) => !preview && (it.action === "add" ? !!it.list : it.action === "set" ? !!ctx && !!it.field : it.action === "link" ? !!safeLink(it.url) : false)
  return (
    <>
      <div className="flex flex-wrap gap-2">
        {items.map((it, i) => {
          const variant = VARIANT[it.tone ?? "plain"] ?? "outline", href = it.action === "link" && !it.confirm ? safeLink(it.url) : null
          return href && usable(it)
            ? <Button key={i} asChild variant={variant}><a href={href} target="_blank" rel="noopener noreferrer">{it.label}</a></Button>
            : <Button key={i} type="button" variant={variant} disabled={!usable(it) || busy} onClick={() => press(it)}>{it.label}</Button>
        })}
      </div>
      <Dialog open={!!ask} onOpenChange={o => !o && setAsk(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>{ask?.label}</DialogTitle><DialogDescription>{ask?.confirm}</DialogDescription></DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAsk(null)}>Cancel</Button>
            <Button variant={ask?.tone === "danger" ? "destructive" : "default"} onClick={() => { const it = ask; setAsk(null); if (it) void run(it) }}>Confirm</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
