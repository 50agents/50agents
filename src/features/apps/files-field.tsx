// B3: an image or file field on a saved record, in its record panel. Pictures as a grid of thumbnails, files as rows (name, size,
// Open in a new tab); Add by picking or dropping (one upload at a time through POST /api/apps/:id/records/:rid/files, each with its
// own uploading line and, when refused, the reason); Remove asks first ("Remove <name>? It is deleted."). The Add goes at 10.
// Links come fresh from GET /records (an hour), never stored.
import { useRef, useState } from "react"
import { FileText, ImagePlus, Paperclip, X } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { api, refresh } from "@/lib/api"
import { cn } from "@/lib/utils"
import { FILE_LIMITS, filesOf, IMAGE_TYPES, sizeWords, type Field, type FileSort, type FileValue } from "./spec"
import { sortFiles } from "./views"

type Busy = { key: number; name: string; state: "uploading" | "refused"; why?: string }

/** Why a file can't go in before it is sent (the server checks all of it again). */
export function refusedBefore(f: Pick<Field, "type">, file: { name: string; type: string; size: number }): string | null {
  if (file.size > FILE_LIMITS.bytes) return "It is over 25 MB."
  if (f.type === "image" && !IMAGE_TYPES.includes((file.type || "").toLowerCase())) return "That is not a picture this takes. Use a PNG, JPEG, WebP or GIF."
  return null
}

/** `readOnly` (B4, a file list with upload off): no Add, no Remove. `sort` (B4): newest first (the last added), name or size. */
export function FilesField({ app, record, f, value, readOnly, sort }: { app: string; record: number; f: Field; value: unknown; readOnly?: boolean; sort?: FileSort }) {
  const have = filesOf(value), files = sort ? sortFiles(have, sort) : have, pic = f.type === "image"
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState<Busy[]>([]), [over, setOver] = useState(false), [ask, setAsk] = useState<FileValue | null>(null), [removing, setRemoving] = useState(false)
  const uploading = busy.filter(b => b.state === "uploading").length
  const room = readOnly ? 0 : FILE_LIMITS.perField - have.length - uploading

  async function add(list: File[]) {
    let left = room
    for (const file of list) {
      const key = Date.now() + Math.random()
      const why = left <= 0 ? `${f.label} holds ${FILE_LIMITS.perField} already. Remove one first.` : refusedBefore(f, file)
      if (why) { setBusy(b => [...b, { key, name: file.name, state: "refused", why }]); continue }
      left--
      setBusy(b => [...b, { key, name: file.name, state: "uploading" }])
      const body = new FormData()
      body.set("field", f.key); body.set("file", file)
      try {
        const r = await fetch(`/api/apps/${app}/records/${record}/files`, { method: "POST", body })
        const out = await r.json().catch(() => ({})) as { error?: string }
        if (!r.ok) throw new Error(out.error || `It could not be added (${r.status}).`)
        setBusy(b => b.filter(x => x.key !== key))
        await refresh(`apps/${app}`)
      } catch (err) { setBusy(b => b.map(x => (x.key === key ? { ...x, state: "refused", why: (err as Error).message } : x))) }
    }
  }
  async function remove(x: FileValue) {
    setRemoving(true)
    try { await api(`apps/${app}/records/${record}/files/${x.id}/remove`, { body: {} }); await refresh(`apps/${app}`); toast.success(`${x.name} removed.`); setAsk(null) }
    catch (err) { toast.error((err as Error).message) }
    setRemoving(false)
  }

  const removeBtn = (x: FileValue, className?: string) => readOnly ? null : (
    <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove ${x.name}`} onClick={() => setAsk(x)} className={className}><X /></Button>
  )
  return (
    <div className="flex flex-col gap-2"
      onDragOver={e => { if (room > 0) { e.preventDefault(); setOver(true) } }} onDragLeave={() => setOver(false)}
      onDrop={e => { e.preventDefault(); setOver(false); if (room > 0) void add([...e.dataTransfer.files]) }}>
      {pic ? (files.length > 0 && (
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {files.map(x => (
            <div key={x.id} className="group relative aspect-square overflow-hidden rounded-lg border bg-muted">
              {x.url ? <a href={x.url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${x.name}`}><img src={x.url} alt={x.name} loading="lazy" referrerPolicy="no-referrer" className="size-full object-cover" /></a> : <span className="grid size-full place-items-center p-1 text-center text-[11px] text-muted-foreground">{x.name}</span>}
              {removeBtn(x, "absolute top-1 right-1 bg-background/90 hover:bg-background")}
            </div>
          ))}
        </div>
      )) : (files.length > 0 && (
        <div className="divide-y rounded-xl border">
          {files.map(x => (
            <div key={x.id} className="flex items-center gap-3 px-3 py-2 text-sm">
              <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 flex-1"><span className="block truncate">{x.name}</span><span className="text-xs text-muted-foreground">{sizeWords(x.size)}</span></span>
              {x.url && <Button asChild variant="outline" size="sm"><a href={x.url} target="_blank" rel="noopener noreferrer">Open</a></Button>}
              {removeBtn(x)}
            </div>
          ))}
        </div>
      ))}
      {busy.map(b => (
        <p key={b.key} className={cn("flex items-start gap-2 rounded-lg border px-3 py-2 text-sm", b.state === "refused" && "border-destructive/30 bg-destructive/5")} role={b.state === "refused" ? "alert" : "status"}>
          <span className="min-w-0 flex-1"><span className="block truncate font-medium">{b.name}</span><span className={cn("text-xs", b.state === "refused" ? "text-destructive" : "text-muted-foreground")}>{b.state === "uploading" ? "Uploading…" : `Not added. ${b.why}`}</span></span>
          {b.state === "refused" && <Button type="button" variant="ghost" size="icon-sm" aria-label="Dismiss" onClick={() => setBusy(x => x.filter(y => y.key !== b.key))}><X /></Button>}
        </p>
      ))}
      {room > 0 ? (
        <div className={cn("flex flex-wrap items-center gap-3 rounded-xl border border-dashed px-3 py-3", over && "border-foreground bg-muted/40")}>
          <input ref={input} type="file" multiple className="hidden" accept={pic ? IMAGE_TYPES.join(",") : undefined} onChange={e => { void add([...(e.target.files ?? [])]); e.target.value = "" }} />
          <Button type="button" variant="outline" size="sm" onClick={() => input.current?.click()}>{pic ? <ImagePlus /> : <Paperclip />}{pic ? "Add pictures" : "Add files"}</Button>
          <span className="text-xs text-muted-foreground">or drop them here · {have.length} of {FILE_LIMITS.perField} · 25 MB each</span>
        </div>
      ) : readOnly ? (!files.length && <p className="text-sm text-muted-foreground">{pic ? "No pictures yet." : "No files yet."}</p>) : uploading === 0 && <p className="text-xs text-muted-foreground">{FILE_LIMITS.perField} of {FILE_LIMITS.perField}. Remove one to add another.</p>}
      <Dialog open={!!ask} onOpenChange={o => !o && setAsk(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Remove {ask?.name}?</DialogTitle><DialogDescription>It is deleted.</DialogDescription></DialogHeader>
          <DialogFooter><Button variant="outline" onClick={() => setAsk(null)}>Keep it</Button><Button variant="destructive" disabled={removing} onClick={() => ask && void remove(ask)}>{removing ? "Removing…" : "Remove"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
