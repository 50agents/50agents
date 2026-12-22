// An app's page (Agents v3's frame, drawn by this kind through KindScreens.Page): a header, a rail with Overview, its
// chat, its own screens and the app's parts (Data, Setup, Memory), the chat box docked at the bottom, and one record at
// a time in the right column (a sheet on a phone).
import { useEffect, useMemo, useRef, useState, type ComponentType, type CSSProperties, type Ref } from "react"
import { ArrowUp, Download, Plus, X } from "lucide-react"
import { BuilderFace } from "./hat"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Skeleton } from "@/components/ui/skeleton"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { BackButton } from "@/components/back"
import { DangerButton, DetailPanel, DetailSection } from "@/components/detail"
import { AgentFace, VersionLine, type AgentFull } from "@/features/agents/parts"
import { api, refresh, useApi } from "@/lib/api"
import { dateWords, fullWhen } from "@/features/chief/when"
import { go, replace } from "@/lib/router"
import { cn } from "@/lib/utils"
import { useIsMobile } from "@/hooks/use-mobile"
import { useWide } from "@/hooks/use-wide"
import { takeChatStart } from "../chief/start"
import { handOverText } from "../chief/chat-start"
import { YouText } from "../chief/you-text"
import { firstList as listOfScreen, homeOf, listOf, viewWords, type Part } from "./spec"
import { lookVars, PAD } from "./look"
import { StopButton, StoppedLine, useStoppable } from "@/lib/stop"
import { BringIn, ImportReview, PastImports, type ImportView } from "./imports"
import { AppLogo, CrewSection } from "./crew-view"
import { AddToApp, ReviewLine, ReviewSection } from "./review-view"
import { BlockSafe, FilterScope, PartView, RecordView, refreshApp, useRecords, type AppData } from "./parts"

const OwnerMemory = Object.values(import.meta.glob<{ OwnerMemory?: ComponentType<{ owner: string; embedded?: boolean }> }>("../memory/client.tsx", { eager: true }))[0]?.OwnerMemory

type Msg = { id: number; role: "you" | "app"; text: string; version: number | null; at: string }
type Section = { key: string; label: string; group?: string; count?: number }

/** The chat box. Two quiet chips sit left of Send (nothing per block, the header quiet): **Change it** opens the chat for changes
 *  (hidden once it is open) and **Add to app** the add-ons library. Both go while it works. */
function Composer({ name, value, onChange, onSend, busy, building, onStop, onChangeIt, onAddOn, inputRef }: { name: string; value: string; onChange: (s: string) => void; onSend: () => void; busy?: boolean; building?: boolean; onStop?: () => void; onChangeIt?: () => void; onAddOn?: () => void; inputRef?: Ref<HTMLTextAreaElement> }) {
  // **Change it** says what the box is for: its placeholder asks "What should change?" until the person leaves it empty (on desktop the chat also docks, `building`)
  const [asking, setAsking] = useState(false)
  return (
    <form className="rounded-2xl border bg-background shadow-sm focus-within:border-foreground/30" onSubmit={e => { e.preventDefault(); onSend() }}>
      <Textarea ref={inputRef} value={value} onChange={e => onChange(e.target.value)} rows={2} placeholder={building || asking ? "What should change?" : `Ask ${name}, or tell it what to change`} onBlur={() => { if (!value.trim()) setAsking(false) }} aria-label={`Message ${name}`}
        onKeyDown={e => { if (e.key === "Escape" && busy && onStop) { e.preventDefault(); return onStop() } if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); onSend() } }}
        className="max-h-60 min-h-16 resize-none border-0 bg-transparent px-4 pt-3.5 pb-1 text-base shadow-none focus-visible:ring-0 dark:bg-transparent" />
      <div className="flex items-center justify-between gap-2 px-2.5 pb-2.5">
        <div className="flex min-w-0 items-center gap-0.5">{!busy && <>
          {!building && onChangeIt && <Button type="button" variant="ghost" size="xs" className="text-muted-foreground" onClick={() => { setAsking(true); onChangeIt() }}>Change it</Button>}
          {onAddOn && <Button type="button" variant="ghost" size="xs" className="text-muted-foreground" onClick={onAddOn}>Add to app</Button>}
        </>}</div>
        {busy && onStop ? <StopButton onStop={onStop} />
          : <Button key="send" type="submit" size="icon-sm" className="rounded-full" disabled={!value.trim() || busy} aria-label="Send"><ArrowUp /></Button>}
      </div>
    </form>
  )
}

function Chat({ a, pending, builder, stopped }: { a: AgentFull; pending: string | null; builder?: boolean; stopped?: boolean }) {
  const msgs = useApi<Msg[]>(`apps/${a.id}/chat`, { every: 10_000 }).data ?? [] // a fix Care is making says its result here later
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }) }, [msgs.length, pending])
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      {!msgs.length && !pending && !stopped && <p className="py-8 text-center text-sm text-muted-foreground">Say what to change.</p>}
      {msgs.map(m => {
        const v = m.version ? a.versions.find(x => x.n === m.version) : undefined
        return m.role === "you"
          ? <div key={m.id} className="ml-auto flex max-w-[85%] flex-col items-end gap-1.5"><YouText text={m.text} /></div>
          : <div key={m.id} className="flex flex-col gap-2"><div className="flex items-start gap-2.5">{builder ? <BuilderFace size={22} /> : <AgentFace a={a} size={22} />}<p className="min-w-0 flex-1 text-sm whitespace-pre-wrap">{m.text}</p></div>{v && <VersionLine agent={a} v={v} />}</div>
      })}
      {pending && <>{!(msgs.at(-1)?.role === "you" && msgs.at(-1)?.text === pending) && <div className="ml-auto flex max-w-[85%] flex-col items-end gap-1.5"><YouText text={pending} /></div>}<div className="flex items-center gap-2.5 text-sm text-muted-foreground">{builder ? <BuilderFace size={22} mood="busy" /> : <AgentFace a={a} size={22} mood="busy" />}Working on it…</div></>}
      {stopped && !pending && <div className="flex items-center gap-2.5">{builder ? <BuilderFace size={22} /> : <AgentFace a={a} size={22} />}<StoppedLine /></div>}
      <div ref={end} />
    </div>
  )
}

/** `embedded` (the walkthrough): fills its box instead of the screen, sections switch through `onSection`, and an open
 *  record or import can be set from outside with `open`. */
export function AppPage({ a, section, embedded, onSection, initialOpen, initialBuilding }: { a: AgentFull; section: string; embedded?: boolean; onSection?: (k: string) => void; initialOpen?: { id: number } | null; initialBuilding?: boolean }) {
  // "Made <date>" in the header, in the workspace's zone (D340, as on every agent page)
  const tz = useApi<{ tz: string }>("settings/workspace").data?.tz
  const made = a.madeAt && dateWords(a.madeAt) ? <span>· Made <time dateTime={a.madeAt} title={fullWhen(a.madeAt, tz)}>{dateWords(a.madeAt, tz)}</time></span> : null
  const phone = useIsMobile(), wide = useWide()
  const q = useApi<AppData>(`apps/${a.id}`, { every: 5000 }), app = q.data
  const recsQ = useRecords(a.id), recs = recsQ.data ?? []
  const [open, setOpen] = useState<{ id: number } | { list: string; data?: Record<string, unknown> } | { library: true } | { rows: number[] } | null>(initialOpen ?? null)
  useEffect(() => { if (initialOpen) setOpen(initialOpen) }, [initialOpen?.id])
  const [asked] = useState(() => new URLSearchParams(location.search).get("add") === "1")
  useEffect(() => { if (asked) replace(location.pathname) }, [asked])
  const [draft, setDraft] = useState(""), [pending, setPending] = useState<string | null>(null), [del, setDel] = useState(false)
  const runs = useStoppable()
  // X7 (D362, the manager's contract in chief/CLAUDE.md): an ask Captain's transfer card carried here waits in this tab's sessionStorage; take it
  // once on mount (taking removes it, so a reload sends nothing; an ask over 2 minutes old is dropped by `take`) and send it into this app's own chat as
  // the person's message, with a quiet "From Captain" line under it. Not in the walkthrough.
  const tookFor = useRef<string | null>(null)
  useEffect(() => {
    if (embedded || tookFor.current === a.id) return
    tookFor.current = a.id
    const s = takeChatStart({ kind: "thing", thing: "app", id: a.id })
    if (!s || !s.text.trim()) return
    void sendText(handOverText(s.text.trim(), s.from), window.innerWidth < 768) // `phone` is still its first guess (false) on the first render
  }, [a.id, embedded])
  // build mode on an app ("any change or building required - the left chat opens, the builder mode is on")
  const [building, setBuilding] = useState(!!initialBuilding)
  // the chat box's Change it: focus the box once it is on screen (desktop docks it on the left first)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const [focusNext, setFocusNext] = useState(false)
  useEffect(() => { if (focusNext && (phone || building)) { inputRef.current?.focus(); setFocusNext(false) } }, [focusNext, building, phone])
  // an Undo (Agents' VersionLine) changes the spec: read it again
  const undoKey = a.versions.map(v => `${v.n}${v.undone ? "u" : ""}`).join(",")
  useEffect(() => { void refreshApp(a.id) }, [undoKey, a.id])

  const spec = app?.spec
  // the app's own look (B5): variables on the page's own container only; none when it has no theme, so it draws as before
  const vars = lookVars(spec?.theme), look: CSSProperties | undefined = Object.keys(vars).length ? (vars as CSSProperties) : undefined
  const sections: Section[] = useMemo(() => !spec ? [] : [
    { key: "", label: "Overview" },
    ...(phone ? [{ key: "chat", label: "Chat" }] : []),
    ...spec.screens.map(s => ({ key: s.key, label: s.name })),
    { key: "crew", label: "Crew", group: "app", count: app!.crew.length || undefined },
    { key: "review", label: "Review", group: "app" },
    { key: "data", label: "Data", group: "app", count: Object.values(app!.counts).reduce((t, n) => t + n, 0) || undefined },
    { key: "setup", label: "Setup", group: "app" },
    { key: "memory", label: "Memory", group: "app" },
  ], [spec, app, phone])
  if (q.isError) return <div className="p-8 text-sm text-muted-foreground">This app could not be loaded. <button className="underline" onClick={() => go("/agents")}>See all agents</button></div>
  if (!app || !spec) return <div className="p-8"><Skeleton className="h-40 rounded-xl" /></div>

  const cur = sections.find(s => s.key === section) ?? sections[0]
  const screen = spec.screens.find(s => s.key === cur.key)
  const to = (k: string) => { if (onSection) onSection(k); else replace(`/agents/${a.id}${k ? `/${k}` : ""}`); setOpen(null) }
  const firstList = listOfScreen(screen?.parts) ?? spec.lists[0].key
  const addList = listOf(spec, firstList) ?? spec.lists[0]
  const total = Object.values(app.counts).reduce((t, n) => t + n, 0)
  if (asked && !open && !total && recsQ.data) queueMicrotask(() => setOpen(o => o ?? { list: addList.key }))

  const send = () => sendText(draft.trim())
  async function sendText(text: string, onPhone = phone) {
    if (!text || pending) return
    setPending(text); setDraft("")
    if (onPhone) { if (cur.key !== "chat") to("chat") } else setBuilding(true)
    // stopped: the server removes the message once the run ends, so the thread is read again then
    try { if (await runs.send(`apps/${a.id}/chat`, { message: text }) === null) return void refresh(`apps/${a.id}/chat`) } catch (err) { toast.error((err as Error).message); setDraft(text) }
    await Promise.all([refresh(`apps/${a.id}`), refresh(`agents/${a.id}`)])
    setPending(null)
  }
  // Stop: nothing it said is applied; the message leaves the chat and goes back in the box; a quiet "Stopped."
  function stop() {
    if (!pending || !runs.stop()) return
    setDraft(pending); setPending(null)
  }

  const body = (() => {
    if (cur.key === "chat") return <Chat a={a} pending={pending} stopped={runs.stopped} />
    if (cur.key === "memory") return OwnerMemory ? <OwnerMemory owner={a.id} embedded /> : <p className="text-sm text-muted-foreground">Its memory shows here once Memory is in this copy of the app.</p>
    if (cur.key === "data") return <Data app={app} />
    if (cur.key === "crew") return <CrewSection crew={app.crew} />
    if (cur.key === "review") return <ReviewSection app={a.id} onShow={rows => setOpen({ rows })} />
    if (cur.key === "setup") return <Setup a={a} app={app} onDelete={() => setDel(true)} />
    // B2: a screen's filter bar narrows its other blocks of that list; the scope is the screen's (keyed, so leaving it clears it)
    if (screen) return <FilterScope key={screen.key} parts={screen.parts} url={!embedded}><div className={cn("flex flex-col", PAD.stack)}>{screen.parts.map((p, i) => <BlockSafe key={i}><PartView app={a.id} spec={spec} part={p} recs={recs} loading={!recsQ.data} onOpen={setOpen} crew={app.crew} onGo={to} /></BlockSafe>)}</div></FilterScope>
    return <><ReviewLine app={a.id} onOpen={() => to("review")} /><div className="h-8" /><FilterScope key="overview" parts={homeOf(spec)} url={!embedded}><Overview a={a} app={app} recs={recs} onOpen={setOpen} onAdd={() => setOpen({ list: addList.key })} to={to} /></FilterScope></>
  })()

  const panel = !open ? null
    : "library" in open ? <AddToApp app={a.id} name={a.name} onAsk={() => { setOpen(null); if (phone) to("chat"); else setBuilding(true) }} />
    : "rows" in open ? <RowsPanel spec={spec} recs={recs.filter(r => open.rows.includes(r.id))} onOpen={id => setOpen({ id })} />
    : <RecordView key={"id" in open ? open.id : `new-${open.list}-${JSON.stringify(open.data ?? {})}`} app={a.id} spec={spec} open={open} recs={recs} onClose={() => setOpen(null)} onSaved={id => setOpen({ id })} onOpen={setOpen} />
  const addButton = <Button size={phone ? "sm" : "default"} onClick={() => setOpen({ list: addList.key })}><Plus />Add {addList.one.toLowerCase()}</Button>
  // Change it: desktop docks the chat on the left (build mode); a phone's chat box is already on screen, so it takes the focus
  const changeIt = () => { setFocusNext(true); if (!phone) setBuilding(true) }
  const composer = <Composer name={a.name} value={draft} onChange={setDraft} onSend={send} busy={!!pending} building={building} onStop={stop} onChangeIt={changeIt} onAddOn={() => setOpen({ library: true })} inputRef={inputRef} />
  const status = <><span className="inline-block size-2 rounded-full bg-success" /><span>Live</span><span>· {spec.lists.map(l => { const n = app.counts[l.key] ?? 0; return `${n} ${n === 1 ? l.one.toLowerCase() : l.name.toLowerCase()}` }).join(", ")}</span></>
  const delDialog = (
    <Dialog open={del} onOpenChange={setDel}>
      <DialogContent>
        <DialogHeader><DialogTitle>Delete {a.name}?</DialogTitle><DialogDescription>Its {total ? `${total} records, ` : ""}screens and versions go for good. Export its data first if you want to keep it.</DialogDescription></DialogHeader>
        <DialogFooter><Button variant="outline" onClick={() => setDel(false)}>Keep it</Button><Button variant="destructive" onClick={async () => { try { await api(`agents/${a.id}/delete`, { body: {} }) } catch (e) { toast.error((e as Error).message); setDel(false); return } refresh("agents"); toast.success(`${a.name} deleted.`); go("/agents") }}>Delete</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )

  if (phone) return (
    <div className={cn("flex flex-col", embedded ? "h-full" : "h-dvh")} style={look}>
      <div className="flex items-center gap-1 px-3 pt-2 pb-1">
        {!embedded && <BackButton fallback="/agents" />}
        <AppLogo crew={app.crew} size={26} fallback={<AgentFace a={a} size={32} />} />
        <div className="ml-2 min-w-0 flex-1"><h1 className="line-clamp-2 text-lg leading-tight font-semibold break-words">{a.name}</h1><p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">{status}{made}</p></div>
        {addButton}
      </div>
      <nav className="flex gap-1.5 overflow-x-auto border-b px-3 py-2 [scrollbar-width:none]">
        {sections.map(t => <button key={t.key} onClick={() => to(t.key)} className={cn("shrink-0 rounded-full border px-3 py-1 text-sm", t.key === cur.key ? "border-foreground bg-foreground text-background" : "text-muted-foreground")}>{t.label}</button>)}
      </nav>
      <div className="min-h-0 flex-1 overflow-y-auto"><div className="flex flex-col gap-4 px-4 py-4">{body}</div></div>
      {["", "chat", "setup"].includes(cur.key) && <div className="border-t bg-background px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]">{composer}</div>}
      <DetailPanel open={!!open} onClose={() => setOpen(null)} label="Record">{panel}</DetailPanel>
      {delDialog}
    </div>
  )

  let lastGroup: string | undefined
  return (
    <div className={cn("flex min-h-0 flex-col", embedded ? "h-full" : "h-dvh")} style={look}>
      <header className="flex flex-wrap items-center gap-3 border-b px-6 py-4">
        {!embedded && <BackButton fallback="/agents" />}
        <AppLogo crew={app.crew} size={36} fallback={<AgentFace a={a} size={44} />} />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-xl font-semibold">{a.name}</h1>
          <p className="flex items-center gap-1.5 truncate text-sm text-muted-foreground">{status}{made}</p>
        </div>
        {addButton}
      </header>
      <div className="flex min-h-0 flex-1">
        <nav className="flex w-44 shrink-0 flex-col gap-0.5 overflow-y-auto border-r p-3" aria-label={`${a.name}'s sections`}>
          {sections.map(t => {
            const head = t.group && t.group !== lastGroup ? t.group : null
            lastGroup = t.group
            return (
              <div key={t.key} className="contents">
                {head && <hr className="mx-3 my-2" />}
                <button onClick={() => to(t.key)} aria-current={t.key === cur.key ? "page" : undefined}
                  className={cn("flex items-center rounded-md px-3 py-2 text-left text-sm", t.key === cur.key ? "bg-muted font-medium" : "text-muted-foreground hover:bg-muted/50 hover:text-foreground")}>
                  <span className="truncate">{t.label}</span>{!!t.count && <span className="ml-auto text-xs text-muted-foreground">{t.count}</span>}
                </button>
              </div>
            )
          })}
        </nav>
        {/* P171: the docked chat and a record panel together left the Overview about 110 px; the record panel wins while it is open and the chat comes back when it closes (build mode stays on) */}
        {building && !open && <aside className="flex w-2/5 min-w-[360px] max-w-[560px] shrink-0 flex-col border-r bg-muted/20 animate-in slide-in-from-left-4 fade-in" aria-label="Build mode">
          <div className="flex items-center gap-3 border-b px-4 py-3">
            <BuilderFace size={28} mood={pending ? "busy" : ""} />
            <div className="min-w-0 flex-1"><p className="text-sm font-medium">Changing {a.name}</p><p className="text-xs text-muted-foreground">Build mode · each change can be undone</p></div>
            <Button variant="ghost" size="icon-sm" aria-label="Leave build mode" onClick={() => setBuilding(false)}><X /></Button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-4"><Chat a={a} pending={pending} stopped={runs.stopped} builder /></div>
          <div className="p-3">{composer}</div>
        </aside>}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto">
            <div className={cn("mx-auto w-full px-4 pt-6 md:px-10 md:pt-10", cur.key === "memory" ? "pb-6" : "pb-24", screen ? "max-w-7xl" : "max-w-5xl")}>{body}</div>
          </div>
          {!building && cur.key !== "memory" && <div className="relative mx-auto w-full max-w-4xl px-6 pt-2 pb-6 before:pointer-events-none before:absolute before:inset-x-0 before:-top-6 before:h-6 before:bg-gradient-to-t before:from-background before:to-transparent">{composer}</div>}
        </div>
        {open && (wide ? <aside className="relative w-[420px] shrink-0 overflow-y-auto border-l"><DetailPanel open onClose={() => setOpen(null)} label="Record" className="static top-0 max-h-none rounded-none border-0">{panel}</DetailPanel></aside>
          : <DetailPanel open onClose={() => setOpen(null)} label="Record">{panel}</DetailPanel>)}
      </div>
      {delDialog}
    </div>
  )
}

/** Overview: its blocks (`homeOf`: the app's own, or today's page read as blocks: the numbers, what the crew asks, the crew, the
 *  first view), then the other views in words. With no records yet the big "No X yet" box stands where the numbers would, and a
 *  phone leaves the first view out. Your own edits are not echoed here; each one is in its item's history. */
function Overview({ a, app, recs, onOpen, onAdd, to }: { a: AgentFull; app: AppData; recs: ReturnType<typeof useRecords>["data"] & {}; onOpen: (r: { id: number } | { list: string; data?: Record<string, unknown> }) => void; onAdd: () => void; to: (k: string) => void }) {
  const spec = app.spec, l = spec.lists[0], phone = useIsMobile(), empty = !recs.length
  const blocks = homeOf(spec).filter(p => !(empty && phone && p.type === "section" && p.open))
  const at = empty ? blocks.findIndex(p => p.type === "numbers") : -1
  const emptyBox = (
    <div key="empty" className="flex flex-col items-center gap-5 rounded-3xl border border-dashed px-4 py-20 text-center">
      <p className="text-2xl font-semibold tracking-tight text-muted-foreground/60">No {l.name.toLowerCase()} yet</p>
      <div className="flex gap-2"><Button onClick={onAdd}><Plus />Add {l.one.toLowerCase()}</Button><Button variant="outline" onClick={() => to("data")}>Bring them in</Button></div>
    </div>
  )
  const view = (p: Part, i: number) => <BlockSafe key={i}><PartView app={a.id} spec={spec} part={p} recs={recs} onOpen={onOpen} preview={empty} crew={app.crew} onGo={to} /></BlockSafe>
  return (
    <div className={cn("flex flex-col", PAD.stack)}>
      {empty && at < 0 && emptyBox}
      {blocks.map((p, i) => (i === at ? emptyBox : view(p, i)))}
      {spec.screens.length > 1 && <DetailSection title="Also">
        {spec.screens.slice(1).map(s => (
          <button key={s.key} onClick={() => to(s.key)} className="flex w-full items-baseline gap-3 px-4 py-3 text-left text-sm hover:bg-muted/40">
            <span className="font-medium">{s.name}</span><span className="min-w-0 flex-1 truncate text-muted-foreground">{viewWords(spec, s)}</span>
          </button>
        ))}
      </DetailSection>}
    </div>
  )
}

/** "Show them" from a check: the records it is about, each opens. */
function RowsPanel({ spec, recs, onOpen }: { spec: AppData["spec"]; recs: NonNullable<ReturnType<typeof useRecords>["data"]>; onOpen: (id: number) => void }) {
  const l = spec.lists.find(x => x.key === recs[0]?.list) ?? spec.lists[0]
  return (
    <div className="flex flex-col gap-4 p-6">
      <h2 className="pr-8 text-lg font-semibold">{recs.length} {recs.length === 1 ? l.one.toLowerCase() : l.name.toLowerCase()}</h2>
      <DetailSection title="Open one to fix it">{recs.map(r => <button key={r.id} onClick={() => onOpen(r.id)} className="block w-full px-4 py-3 text-left text-sm hover:bg-muted/40">{String(r.data[l.title] ?? "Untitled")}</button>)}</DetailSection>
    </div>
  )
}

function Data({ app }: { app: AppData }) {
  const [imp, setImp] = useState<ImportView | null>(null)
  // ?import=<id>: a file brought from Chief's chat, waiting to be checked
  useEffect(() => {
    const id = new URLSearchParams(location.search).get("import")
    if (!id) return
    replace(location.pathname)
    api<ImportView>(`apps/${app.id}/imports/${id}`).then(v => v.status === "open" && setImp(v)).catch(() => {})
  }, [app.id])
  if (imp) return <ImportReview app={app.id} spec={app.spec} v={imp} onChange={setImp} onClose={() => setImp(null)} />
  return (
    <div className="flex flex-col gap-6">
      {app.spec.lists.map(l => (
        <div key={l.key} className="flex flex-col gap-3">
          <BringIn app={app.id} l={l} onStarted={setImp} />
          <DetailSection title={l.name} note="Your data is yours: take it out any time as a file any spreadsheet opens.">
            <div className="flex flex-wrap items-center gap-3 px-4 py-3">
              <span className="flex-1 text-sm">{(app.counts[l.key] ?? 0).toLocaleString()} {l.name.toLowerCase()} · {l.fields.length} details each</span>
              <Button variant="outline" size="sm" onClick={() => { location.href = `/api/apps/${app.id}/csv/${l.key}` }}><Download />Export CSV</Button>
            </div>
          </DetailSection>
        </div>
      ))}
      <PastImports app={app.id} />
    </div>
  )
}

function Setup({ a, app, onDelete }: { a: AgentFull; app: AppData; onDelete: () => void }) {
  return (
    <div className="flex flex-col gap-6">
      <DetailSection title="How it's made" note="Change any of it by asking below.">
        {app.spec.lists.map(l => <div key={l.key} className="px-4 py-3 text-sm"><span className="font-medium">{l.name}</span><span className="text-muted-foreground">: {l.fields.map(f => f.label).join(", ")}</span></div>)}
        <div className="px-4 py-3 text-sm"><span className="font-medium">Views</span><span className="text-muted-foreground">: {app.spec.screens.map(s => s.name).join(", ")}</span></div>
      </DetailSection>
      <DetailSection title="Checks">
        {app.checks.length ? app.checks.map(c => <p key={c} className="flex items-center gap-2 px-4 py-3 text-sm"><span className="size-2 shrink-0 rounded-full bg-destructive" />{c}</p>)
          : <p className="flex items-center gap-2 px-4 py-3 text-sm"><span className="size-2 rounded-full bg-success" />Every view and number fits its lists.</p>}
      </DetailSection>
      <DetailSection title="Versions">
        {a.versions.map(v => <div key={v.n} className="px-4 py-2.5"><VersionLine agent={a} v={v} plain /></div>)}
      </DetailSection>
      <DangerButton onClick={onDelete}>Delete {a.name}</DangerButton>
    </div>
  )
}
