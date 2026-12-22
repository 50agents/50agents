// Bringing data in, on an app's Data section: choose a file or paste a table, see where each column goes and what is
// odd, answer the one question (what an unknown status means), then bring it in. Each import can be undone whole.
import { SHOW_CREDITS } from "@/lib/product"
import { useRef, useState } from "react"
import { FileUp, Undo2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Switch } from "@/components/ui/switch"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { DetailSection } from "@/components/detail"
import { api, refresh, useApi } from "@/lib/api"
import { cn } from "@/lib/utils"
import { fieldOf, listOf, shown, type AppSpec, type List } from "./spec"
import type { Review } from "./importer"
import { refreshApp } from "./parts"

type ImportView = { id: string; name: string; list: string; status: string; columns: { name: string; field: string | null; examples: string[] }[]; values: Record<string, Record<string, string | null>>
  add: { index: number; label: string; type: string; column: string; examples: string[]; on: boolean }[]; review: Review }
type Done = { id: string; name: string; list: string; status: "done" | "undone"; added: number; filled: number; at: string; still: number }
const OUT = "__out", EMPTY = "__empty"
const plural = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`
const READABLE = /\.(csv|tsv|txt)$/i, EXCEL = /\.xlsx$/i
/** An Excel file's first sheet as CSV text, read in the browser (the file stays on the person's device until they bring it in). */
async function excelToText(f: File) {
  const { readSheet } = await import("read-excel-file/browser")
  const rows = (await readSheet(f)) as unknown[][]
  const pad = (n: number) => String(n).padStart(2, "0")
  const cell = (v: unknown) => {
    const t = v instanceof Date ? `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}` : v == null ? "" : String(v)
    return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t
  }
  return rows.map(r => r.map(cell).join(",")).join("\n")
}

/** Choose a file or paste: the start of an import. */
export function BringIn({ app, l, onStarted }: { app: string; l: List; onStarted: (v: ImportView) => void }) {
  const [paste, setPaste] = useState(false), [text, setText] = useState(""), [busy, setBusy] = useState(false), [over, setOver] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  // a long text is read by the AI at a cost: it says so first, and reads on the person's go
  const [cost, setCost] = useState<{ name: string; body: string; credits: number; pages: number } | null>(null)
  async function start(name: string, body: string, read = false) {
    setBusy(true)
    try {
      const r = await api<ImportView | { confirm: { credits: number; pages: number } }>(`apps/${app}/imports`, { body: { list: l.key, name, text: body, read } })
      if ("confirm" in r) setCost({ name, body, ...r.confirm }); else { setCost(null); onStarted(r) }
    } catch (err) { toast.error((err as Error).message) }
    setBusy(false)
  }
  async function file(f: File | undefined) {
    if (!f) return
    if (EXCEL.test(f.name)) {
      try { return await start(f.name, await excelToText(f)) } catch { return toast.error(`${f.name} could not be read. Save it as CSV and try again.`) }
    }
    if (!READABLE.test(f.name)) return toast(`${f.name}: this takes Excel (.xlsx) and CSV files. Save it as one of those first.`)
    await start(f.name, await f.text())
  }
  return (
    <div onDragOver={e => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={e => { e.preventDefault(); setOver(false); void file(e.dataTransfer.files[0]) }}
      className={cn("flex flex-col gap-3 rounded-xl border border-dashed p-5", over && "border-foreground bg-muted/40")}>
      <div className="flex flex-wrap items-center gap-3">
        <FileUp className="size-5 text-muted-foreground" />
        <div className="min-w-0 flex-1"><p className="text-sm font-medium">Bring in your {l.name.toLowerCase()}</p><p className="text-sm text-muted-foreground">Excel, CSV, or paste. You check it first.</p></div>
        <input ref={input} type="file" accept=".xlsx,.csv,.tsv,.txt,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="hidden" onChange={e => { void file(e.target.files?.[0]); e.target.value = "" }} />
        <Button variant="outline" size="sm" disabled={busy} onClick={() => input.current?.click()}>{busy ? "Reading it…" : "Choose a file"}</Button>
        <Button variant="ghost" size="sm" disabled={busy} onClick={() => setPaste(p => !p)}>Paste instead</Button>
      </div>
      {cost && <div className="flex flex-wrap items-center gap-3 rounded-lg bg-muted/50 px-3 py-2.5 text-sm">
        <p className="min-w-0 flex-1">About {cost.pages} page{cost.pages > 1 ? "s" : ""} of text. Reading it for {l.name.toLowerCase()} takes a minute{SHOW_CREDITS ? ` and about ${cost.credits} credits` : ""}.</p>
        <Button size="sm" disabled={busy} onClick={() => start(cost.name, cost.body, true)}>{busy ? "Reading it…" : "Read it"}</Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => setCost(null)}>Not now</Button>
      </div>}
      {paste && <div className="flex flex-col gap-2">
        <Textarea value={text} onChange={e => setText(e.target.value)} rows={5} placeholder="Paste rows from a sheet, or any text with your leads in it (an email thread, notes)" aria-label="Paste a table or text" />
        <Button size="sm" className="self-start" disabled={busy || !text.trim()} onClick={() => start("Pasted table", text)}>{busy ? "Reading it…" : "Read it"}</Button>
      </div>}
    </div>
  )
}

/** The review: where each column goes, the one question, what comes in and what is left out. */
export function ImportReview({ app, spec, v, onChange, onClose }: { app: string; spec: AppSpec; v: ImportView; onChange: (v: ImportView) => void; onClose: () => void }) {
  const l = listOf(spec, v.list)!, r = v.review
  const [existing, setExisting] = useState<"skip" | "fill">("skip"), [busy, setBusy] = useState(false)
  const set = async (body: unknown) => { try { onChange(await api<ImportView>(`apps/${app}/imports/${v.id}`, { body })) } catch (err) { toast.error((err as Error).message) } }
  async function run() {
    setBusy(true)
    try {
      const out = await api<{ added: number; filled: number }>(`apps/${app}/imports/${v.id}/run`, { body: { existing } })
      await Promise.all([refreshApp(app), refresh(`apps/${app}/imports`)])
      toast.success(`${plural(out.added, l.one.toLowerCase(), l.name.toLowerCase())} brought in${out.filled ? `, ${out.filled} filled in` : ""}.`, { action: { label: "Undo", onClick: async () => { await api(`apps/${app}/imports/${v.id}/undo`, { body: {} }); await Promise.all([refreshApp(app), refresh(`apps/${app}/imports`)]) } } })
      onClose()
    } catch (err) { toast.error((err as Error).message) }
    setBusy(false)
  }
  const matched = v.columns.filter(c => c.field).length
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold">{v.name}</h2>
          <p className="text-sm text-muted-foreground">{plural(r.total, "row", "rows")}. {matched} of {v.columns.length} columns go into your {l.name.toLowerCase()}; check them below.</p>
        </div>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button onClick={run} disabled={busy || !r.ready && !(existing === "fill" && r.existing.length) || r.unmatched.length > 0}>{busy ? "Bringing in…" : `Bring in ${plural(r.ready, l.one.toLowerCase(), l.name.toLowerCase())}`}</Button>
      </div>

      {r.unmatched.map(u => (
        <section key={u.field} className="flex flex-col gap-3 rounded-xl border border-warning/40 bg-warning/5 p-4">
          <p className="text-sm font-medium">Your file says {u.values.slice(0, -1).join(", ")}{u.values.length > 1 ? " and " : ""}{u.values.at(-1)}. Which {u.label.toLowerCase()} is {u.values.length === 1 ? "it" : "each"}?</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {u.values.map(val => (
              <label key={val} className="flex items-center gap-3 text-sm">
                <span className="w-28 shrink-0 truncate">{val}</span>
                <Select onValueChange={to => set({ value: { field: u.field, from: val, to: to === EMPTY ? null : to } })}>
                  <SelectTrigger className="flex-1"><SelectValue placeholder="Pick one" /></SelectTrigger>
                  <SelectContent>{u.options.map(o => <SelectItem key={o} value={o}>{o}</SelectItem>)}<SelectItem value={EMPTY}>Leave it empty</SelectItem></SelectContent>
                </Select>
              </label>
            ))}
          </div>
        </section>
      ))}

      {v.add?.length > 0 && <DetailSection title="New details worth keeping" note="Columns that fit nothing in your list but are mostly filled. Kept ones are added to the list when you bring it in (you can undo that).">
        {v.add.map(p => (
          <div key={p.index} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
            <div className="min-w-0 flex-1"><p className="font-medium">{p.label} <span className="font-normal text-muted-foreground">· {p.type === "money" ? "an amount" : p.type === "choice" ? "a choice" : p.type === "date" ? "a date" : p.type === "number" ? "a number" : "text"}</span></p><p className="truncate text-xs text-muted-foreground">{p.examples.join(" · ")}</p></div>
            <label className="flex items-center gap-2 text-sm text-muted-foreground">{p.on ? "Keep" : "Leave out"}<Switch checked={p.on} onCheckedChange={on => set({ add: { index: p.index, on } })} aria-label={`Keep ${p.label}`} /></label>
          </div>
        ))}
      </DetailSection>}

      <DetailSection title="Your columns">
        {v.columns.map((c, i) => v.add?.some(p => p.index === i) ? null : (
          <div key={i} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
            <div className="min-w-0 flex-1"><p className="font-medium">{c.name}</p><p className="truncate text-xs text-muted-foreground">{c.examples.join(" · ") || "empty"}</p></div>
            <Select value={c.field ?? OUT} onValueChange={f => set({ column: { index: i, field: f === OUT ? null : f } })}>
              <SelectTrigger className="w-48" aria-label={`Where ${c.name} goes`}><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value={OUT}>Leave it out</SelectItem>{l.fields.filter(f => f.type !== "image" && f.type !== "file").map(f => <SelectItem key={f.key} value={f.key}>{f.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        ))}
      </DetailSection>

      {(r.untitled > 0 || r.repeats > 0 || r.existing.length > 0 || r.odd.length > 0 || (r.files?.length ?? 0) > 0) && <DetailSection title="Worth knowing">
        {(r.files?.length ?? 0) > 0 && <p className="px-4 py-3 text-sm">{r.files.join(" and ")}: <span className="text-muted-foreground">Files are added on each record.</span></p>}
        {r.existing.length > 0 && <div className="flex flex-col gap-2 px-4 py-3 text-sm">
          <p><span className="font-medium">{plural(r.existing.length, `${l.one.toLowerCase()} is`, `${l.name.toLowerCase()} are`)} already here</span> <span className="text-muted-foreground">(same email or name: {r.existing.slice(0, 3).map(e => e.title).join(", ")}{r.existing.length > 3 ? "…" : ""})</span></p>
          <div className="flex gap-2">{(["skip", "fill"] as const).map(k => <Button key={k} size="sm" variant={existing === k ? "default" : "outline"} onClick={() => setExisting(k)}>{k === "skip" ? "Leave them as they are" : "Fill in what they're missing"}</Button>)}</div>
        </div>}
        {r.untitled > 0 && <p className="px-4 py-3 text-sm">{plural(r.untitled, "row has", "rows have")} no {fieldOf(l, l.title)?.label.toLowerCase()}: <span className="text-muted-foreground">left out.</span></p>}
        {r.repeats > 0 && <p className="px-4 py-3 text-sm">{plural(r.repeats, "row repeats", "rows repeat")} an earlier one: <span className="text-muted-foreground">left out.</span></p>}
        {r.odd.map(o => <p key={o.field} className="px-4 py-3 text-sm">{plural(o.count, "value", "values")} in {o.label} didn't fit ({o.examples.map(x => `"${x}"`).join(", ")}): <span className="text-muted-foreground">left empty.</span></p>)}
      </DetailSection>}

      {r.sample.length > 0 && <DetailSection title={`How they come in (first ${r.sample.length})`}>
        {r.sample.map((d, i) => (
          <div key={i} className="px-4 py-2.5 text-sm">
            <p className="font-medium">{String(d[l.title] ?? "")}</p>
            <p className="truncate text-xs text-muted-foreground">{l.fields.filter(f => f.key !== l.title && f.type !== "link" && d[f.key] != null).map(f => `${f.label}: ${shown(f, d[f.key])}`).join(" · ")}</p>
          </div>
        ))}
      </DetailSection>}
    </div>
  )
}

/** Past imports: what each brought, and Undo for the whole of it. */
export function PastImports({ app }: { app: string }) {
  const list = useApi<Done[]>(`apps/${app}/imports`).data ?? []
  if (!list.length) return null
  return (
    <DetailSection title="Brought in">
      {list.map(i => (
        <div key={i.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
          <div className="min-w-0 flex-1"><p className="font-medium">{i.name}</p><p className="text-xs text-muted-foreground">{i.status === "undone" ? "Undone" : `${i.added} added${i.filled ? `, ${i.filled} filled in` : ""} · ${new Date(i.at).toLocaleDateString(undefined, { day: "numeric", month: "short" })}`}</p></div>
          {i.status === "done" && <Button variant="outline" size="sm" onClick={async () => {
            const out = await api<{ removed: number }>(`apps/${app}/imports/${i.id}/undo`, { body: {} })
            await Promise.all([refreshApp(app), refresh(`apps/${app}/imports`)]); toast.success(`Took out ${out.removed} from ${i.name}.`)
          }}><Undo2 />Undo import</Button>}
        </div>
      ))}
    </DetailSection>
  )
}

export type { ImportView }
