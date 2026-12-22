// Memory: the workspace's facts (Chief always knows them) and knowledge (looked up when needed), and each agent's, app's and automation's own memory.
// Desktop: three panes that never move, [sections | content | right], the right one showing Recently learned or the selected item.
// Phone: three tabs, one column, the detail in a bottom sheet.
import { useEffect, useState, type ReactNode } from "react"
import { Brain, Clock, ClipboardList, FileText, Link2, MessageCircle, Pencil, RefreshCw, Search, ShieldCheck, StickyNote, Store, Tag, Trash2, Users, type LucideIcon } from "lucide-react"
import { toast } from "sonner"
import { Page } from "@/components/page"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DangerButton, DetailBody, DetailHeader, DetailPanel, DetailRow, DetailSection } from "@/components/detail"
import { useWide } from "@/hooks/use-wide"
import { Face, CREW, type Member } from "@/face"
import { api, refresh, useApi } from "@/lib/api"
import { CHIEF } from "@/lib/product"
import { go, replace } from "@/lib/router"
import { cn } from "@/lib/utils"
import type { ClientFeature } from "@/features/types"

type How = "told" | "confirmed" | "corrected" | "added" | "agent" | "run" | "feedback" | "agent-chat"
type Item = { id: string; text: string; title: string | null; kind: string; topic: string; how: How; chat: string | null; at: string; status?: string }
type Gone = Item & { daysLeft: number }
/** An open Needs you item Memory raised: a price or policy to save, or a conflict to settle. */
type Need = { id: string; feature: string; kind: string; title: string; status: string; chat: string | null; choices: { id: string; label: string }[]; fields: { key: string; value: string }[]; facts: { label: string; value: string }[]; createdAt: string }
type Workspace = { facts: Item[]; docs: Item[]; forgotten: Gone[]; /** D324: the signed-in person's own facts */ mine?: Item[]; mineForgotten?: Gone[] }
type OwnerRow = { owner: string; notes: number; at: string; learned: number; lessons: number; docs: number; lastRun: { text: string; at: string } | null }
type Owner = { owner: string; instructions: string; notes: string; /** the app's brief, and the app a crew member shares its memory with */ brief?: string; sharedWith?: string | null; facts: Item[]; lessons: Item[]; runs: { id: string; text: string; at: string }[]; forgotten: Gone[]; docs: { id: string; title: string; allowed: boolean }[] }
type Detail = {
  id: string; owner: string | null; kind: string; title: string | null; text: string; summary: string; topic: string; how: How; at: string; created: string
  chat: string | null; chatTitle: string | null; versions: { version: number; text: string; change: string; at: string }[]
  url?: string | null; status?: string; error?: string | null; body?: string; usedBy?: { owner: string; allowed: boolean }[]
}
type Found = { id: string; owner: string | null; kind: string; title: string | null; text: string }
type Sel = { id: string; owner?: string }

/**
 * Each topic and each kind of document has a crew colour ("proper color usage"), shown only on the chips of the
 * cards in the middle column; every other chip is grey ("colored only in middle cards and grey everywhere else").
 */
type Look = { name: string; icon: LucideIcon; colour: string }
const TOPIC: Record<string, Look> = {
  business: { name: "Your business", icon: Store, colour: "#12B5C9" },
  hours: { name: "Hours", icon: Clock, colour: "#F2A516" },
  prices: { name: "Prices", icon: Tag, colour: "#2FA36B" },
  policies: { name: "Policies", icon: ShieldCheck, colour: "#6C5CE7" },
  people: { name: "People", icon: Users, colour: "#F0559A" },
  tone: { name: "Tone with customers", icon: MessageCircle, colour: "#FF7A4D" },
  other: { name: "Other", icon: StickyNote, colour: "#8A8E96" },
}
const TOPICS = Object.keys(TOPIC)
const topicOf = (t: string) => TOPIC[t] ?? TOPIC.other
const DOC: Record<string, Look> = {
  link: { name: "Link", icon: Link2, colour: "#3BA7F0" },
  file: { name: "File", icon: FileText, colour: "#8A6CFF" },
  text: { name: "Pasted text", icon: ClipboardList, colour: "#0E9F8E" },
}
const docOf = (k: string) => DOC[k] ?? DOC.text
/** Grey (ink icon on the muted fill) everywhere, in colour only on the cards in the middle column. */
const Chip = ({ look, size = "md", colour }: { look: Look; size?: "sm" | "md"; colour?: boolean }) => {
  const I = look.icon
  return <span className={cn("grid shrink-0 place-items-center rounded-lg", size === "sm" ? "size-6" : "size-8", !colour && "bg-muted text-foreground")} style={colour ? { background: `${look.colour}1F`, color: look.colour } : undefined}><I className={size === "sm" ? "size-3.5" : "size-4"} /></span>
}

const HOW: Record<How, string> = { told: `Told to ${CHIEF}`, confirmed: "You confirmed it in a chat", corrected: "Edited by you", added: "Added by you", agent: "Learned while working", run: "Learned from a run", feedback: "Noticed from your choices", "agent-chat": "Told to an AI agent in its chat" }
const KIND: Record<string, string> = { agent: "AI agent", app: "App", auto: "Automation" }
/** Search excerpts are raw document text: drop Markdown heading marks. */
const plain = (t: string) => t.replace(/#{1,6}\s+/g, "")
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" })
/** Where it came from and when, in words: "Told to Chief, 11 Nov". */
const source = (it: Pick<Item, "how" | "at">) => `${HOW[it.how]}, ${day(it.at)}`
const TEACH = `/chief/new?draft=${encodeURIComponent("Remember that ")}`
/** An agent as Agents lists it (`GET /api/agents`): its name and the one crew member it is everywhere. */
type AgentCard = { id: string; name: string; crew: string; face: Member["kind"] }
/** A crew member picked from the id, for an owner Agents does not list (or before Agents is in this copy). */
const fallbackFace = (owner: string): Member => {
  let h = 0
  for (const c of owner) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return { id: CREW[h % CREW.length], name: owner, kind: owner.startsWith("auto-") ? "flow" : "ai" }
}
/** Each owner's name and face, from Agents when it has them, so an agent looks the same here as everywhere else. */
function useWho() {
  const q = useApi<{ agents: AgentCard[] }>("agents")
  const find = (owner: string) => q.data?.agents.find(a => a.id === owner)
  return {
    name: (owner: string) => find(owner)?.name ?? owner,
    face: (owner: string): Member => { const a = find(owner); return a ? { id: a.crew, name: a.name, kind: a.face } : fallbackFace(owner) },
    /** In words, as the product says it: "AI agent", "Browser agent", "Automation", "App". */
    kind: (owner: string) => { const a = find(owner); return a ? ({ ai: "AI agent", browser: "Browser agent", flow: "Automation" } as Record<string, string>)[a.face] ?? "AI agent" : KIND[owner.split("-")[0]] ?? "Memory" },
  }
}
/** The selected item stands out: an ink ring. */
const picked = (on: boolean) => (on ? "ring-2 ring-foreground ring-offset-0" : "")


async function call(path: string, body: unknown, ok?: string) {
  try { await api(`memory/${path}`, { body }); await refresh("memory"); if (ok) toast(ok) }
  catch (err) { toast.error((err as Error).message); throw err }
}
const forget = (id: string, owner?: string | null) =>
  call("forget", { id, owner }).then(() => toast("Forgotten. Kept for 30 days.", { action: { label: "Undo", onClick: () => call("restore", { id, owner }).catch(() => {}) } })).catch(() => {})

const Empty = ({ children, teach }: { children: ReactNode; teach?: boolean }) => (
  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed p-4">
    <p className="text-sm text-muted-foreground">{children}</p>
    {teach && <Button size="sm" variant="outline" onClick={() => go(TEACH)}>Teach {CHIEF}</Button>}
  </div>
)
/** One fact or lesson in a list. A click opens its detail. */
function Row({ it, selected, onOpen }: { it: Item; selected: boolean; onOpen: () => void }) {
  return (
    <button onClick={onOpen} aria-pressed={selected} className={cn("block w-full px-4 py-3 text-left transition-colors", selected ? "bg-muted shadow-[inset_3px_0_0_var(--foreground)]" : "hover:bg-muted/50")}>
      <p className={cn("text-sm", selected && "font-medium")}>{it.text}</p>
      <p className="mt-0.5 text-xs text-muted-foreground">{source(it)}</p>
    </button>
  )
}
/** A topic's card: a coloured chip, the name and count, then its rows. */
const TopicCard = ({ look, count, children }: { look: Look; count: number; children: ReactNode }) => (
  <section className="overflow-hidden rounded-xl border bg-card">
    <h2 className="flex items-center gap-3 px-4 pt-3.5 pb-3"><Chip look={look} size="sm" colour /><span className="flex-1 text-sm font-semibold">{look.name}</span><span className="text-xs text-muted-foreground">{count}</span></h2>
    <div className="divide-y border-t">{children}</div>
  </section>
)

/** The selected item in full, built from the shared detail parts. */
function ItemDetail({ sel, onClose }: { sel: Sel; onClose: () => void }) {
  const q = useApi<Detail>(`memory/item?${new URLSearchParams({ id: sel.id, ...(sel.owner ? { owner: sel.owner } : {}) })}`), who = useWho()
  const [editing, setEditing] = useState(false), [text, setText] = useState(""), [busy, setBusy] = useState(false)
  useEffect(() => setEditing(false), [sel.id])
  if (q.isLoading) return <div className="flex flex-col gap-3 p-6"><Skeleton className="h-8 w-2/3" /><Skeleton className="h-24" /></div>
  if (q.isError || !q.data) return <p className="p-6 text-sm text-muted-foreground">{q.error?.message ?? "Not found."}</p>
  const d = q.data, doc = d.kind === "doc", lesson = d.kind === "lesson"
  const look = doc ? docOf(d.topic) : topicOf(d.topic)
  const what = doc ? "document" : lesson ? "note" : "fact"
  // versions newest first; keep those whose words differ from the one after them (a bring-back repeats the words)
  const earlier = d.versions.filter((v, i) => i > 0 && v.text && v.text !== d.versions[i - 1].text)
  // D193: Change with Chief and Edit the words are outline (no primary here); Read again too; Forget is the DangerButton
  const actions = editing ? undefined : <>
    {!doc && !d.owner && <Button variant="outline" onClick={() => go(`/chief/new?draft=${encodeURIComponent(`Change what you know: "${d.text}" It should say: `)}`)}><MessageCircle />Change with {CHIEF}</Button>}
    {!doc && !lesson && <Button variant="outline" onClick={() => { setText(d.text); setEditing(true) }}><Pencil />Edit the words</Button>}
    {doc && d.url && <Button variant="outline" onClick={() => call("doc/reread", { id: d.id }, "Reading it again.").catch(() => {})}><RefreshCw />Read again</Button>}
  </>
  return (
    <>
      <DetailHeader
        icon={d.owner ? <Face m={who.face(d.owner)} size={36} /> : <Chip look={look} />}
        title={doc ? d.title : d.owner ? who.name(d.owner) : look.name}
        subtitle={doc ? `${look.name}${d.status && d.status !== "indexed" ? (d.status === "error" ? ", could not be read" : ", being read") : ""}` : d.owner ? (lesson ? "Noticed from your choices" : "Learned while working") : `A fact ${CHIEF} and every agent know`}
        actions={actions} />
      <DetailBody>
        {editing ? (
          <DetailSection title="The words" bare>
            <form className="flex flex-col gap-2" onSubmit={async e => {
              e.preventDefault(); setBusy(true)
              try { await call("correct", { id: d.id, text, owner: d.owner }, "Saved. It is used from now on."); setEditing(false) } catch { /* toast shown */ } finally { setBusy(false) }
            }}>
              <Textarea value={text} onChange={e => setText(e.target.value)} rows={3} maxLength={500} autoFocus aria-label="The fact" />
              <div className="grid grid-cols-2 gap-2"><Button disabled={busy || !text.trim() || text.trim() === d.text}>Save</Button><Button variant="outline" type="button" onClick={() => setEditing(false)}>Cancel</Button></div>
            </form>
          </DetailSection>
        ) : (
          <DetailSection title={doc ? "What it covers" : lesson ? "What it noticed" : "The fact"}>
            <p className={cn("px-4 py-3 leading-relaxed", doc ? "text-sm" : "text-base")}>{doc ? d.summary : d.text}</p>
          </DetailSection>
        )}

        {doc && (
          <DetailSection title="The text" note={d.url ? <>Read again every day from <a className="break-all underline underline-offset-2" href={d.url} target="_blank" rel="noreferrer">{d.url}</a></> : undefined}>
            <pre className="max-h-64 overflow-y-auto px-4 py-3 font-sans text-xs whitespace-pre-wrap">{d.status === "error" ? `Could not be read: ${d.error}` : d.body || "Being read…"}</pre>
          </DetailSection>
        )}

        <DetailSection title="Where it came from">
          <DetailRow label="How">{HOW[d.how]}</DetailRow>
          <DetailRow label="When">{day(d.at)}</DetailRow>
          {d.chat && <DetailRow label="Chat"><button className="text-right underline underline-offset-2" onClick={() => go(`/chief/${d.chat}`)}>{d.chatTitle || "Open the chat"}</button></DetailRow>}
        </DetailSection>

        {doc ? (
          <DetailSection title="Who may use it" note={`${CHIEF} looks it up when a question needs it. Agents use it only once you switch it on.`}>
            {d.usedBy?.length ? d.usedBy.map(u => (
              <label key={u.owner} className="flex items-center gap-3 px-4 py-3 text-sm"><Face m={who.face(u.owner)} size={20} /><span className="min-w-0 flex-1 truncate">{who.name(u.owner)}</span>
                <Switch checked={u.allowed} onCheckedChange={async on => {
                  const o = await api<Owner>(`memory/owners/${u.owner}`)
                  await call(`owners/${u.owner}/docs`, { docs: on ? [...o.docs.filter(x => x.allowed).map(x => x.id), d.id] : o.docs.filter(x => x.allowed && x.id !== d.id).map(x => x.id) }).catch(() => {})
                }} />
              </label>)) : <p className="px-4 py-3 text-sm text-muted-foreground">No agents yet.</p>}
          </DetailSection>
        ) : (
          <DetailSection title="Who uses it"><p className="px-4 py-3 text-sm">{d.owner === "me" ? `Only you: ${CHIEF} uses it in your own chats, and only you see it here.` : d.owner ? `Only ${who.name(d.owner)}.` : `${CHIEF} and every agent. The business's facts are always in mind.`}</p></DetailSection>
        )}

        {earlier.length > 0 && (
          <DetailSection title="Earlier versions">
            {earlier.map(v => <div key={v.version} className="px-4 py-3 text-sm"><p>{v.text}</p><p className="text-xs text-muted-foreground">Until {day(d.versions[d.versions.indexOf(v) - 1].at)}</p></div>)}
          </DetailSection>
        )}

        <DangerButton onClick={() => { forget(d.id, d.owner); onClose() }}><Trash2 />Forget this {what}</DangerButton>
      </DetailBody>
    </>
  )
}

/** The right pane on desktop: the selected item in the shared DetailPanel, else what fills it when nothing is selected. A phone gets the item in the panel's sheet. */
function RightPane({ sel, onClose, idle }: { sel: Sel | null; onClose: () => void; idle: ReactNode }) {
  const wide = useWide()
  if (wide && !sel) return <aside className="sticky top-4 hidden max-h-[calc(100vh-2rem)] self-start overflow-y-auto rounded-xl border bg-background lg:block" aria-label="Recently learned">{idle}</aside>
  return <DetailPanel open={!!sel} onClose={onClose} label="Memory item">{sel && <ItemDetail key={sel.id} sel={sel} onClose={onClose} />}</DetailPanel>
}

/** A count beside a label, as a small muted badge so it never reads as part of the words. */
const Count = ({ n, on, className }: { n: number; on?: boolean; className?: string }) =>
  <span className={cn("inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] font-medium tabular-nums", on ? "bg-primary-foreground/20 text-primary-foreground" : "bg-muted text-muted-foreground", className)}>{n}</span>

/** Sections: a rail in a card on desktop, three tabs on a phone. */
type Section = { key: string; label: string; count?: number; sub?: { key: string; label: string; count: number; look: Look }[]; phone?: string | false }
function Rail({ sections, value, sub, onChange, tabs }: { sections: Section[]; value: string; sub?: string | null; onChange: (key: string, sub?: string | null) => void; tabs?: boolean }) {
  const item = (on: boolean) => cn("flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm transition-colors", on ? "bg-primary font-semibold text-primary-foreground" : "hover:bg-muted")
  // inside a screen that has its own rail (an agent's page), the sections are tabs along the top at every width
  if (tabs) return (
    <Tabs value={value} onValueChange={k => onChange(k, null)} className="mb-4">
      <TabsList className="w-full lg:w-auto">{sections.map(s => (
        <TabsTrigger key={s.key} value={s.key} className={cn(s.phone === false && "hidden lg:inline-flex")}>
          <span className="lg:hidden">{s.phone || s.label}</span><span className="hidden lg:inline">{s.label}</span>{!!s.count && <Count n={s.count} className="hidden lg:inline-flex" />}
        </TabsTrigger>
      ))}</TabsList>
    </Tabs>
  )
  return (
    <>
      <nav className="sticky top-4 hidden self-start rounded-xl border bg-card p-2 xl:block" aria-label="Memory sections">
        {sections.map(s => (
          <div key={s.key}>
            <button className={item(value === s.key && !sub)} onClick={() => onChange(s.key, null)}><span className="flex-1">{s.label}</span>{s.count !== undefined && <Count n={s.count} on={value === s.key && !sub} />}</button>
            {s.sub && value === s.key && <div className="my-1 flex flex-col gap-0.5">{s.sub.map(x => (
              <button key={x.key} className={cn(item(sub === x.key), "py-1.5 text-[13px]")} onClick={() => onChange(s.key, x.key)}><Chip look={x.look} size="sm" /><span className="flex-1 truncate">{x.label}</span><Count n={x.count} on={sub === x.key} /></button>
            ))}</div>}
          </div>
        ))}
      </nav>
      {/* below 1280px there is no room for a rail beside the content and the item: tabs on top (a phone shows fewer) */}
      <Tabs value={value} onValueChange={k => onChange(k, null)} className="mb-4 lg:col-span-2 xl:hidden">
        <TabsList className="w-full">{sections.map(s => (
          <TabsTrigger key={s.key} value={s.key} className={cn(s.phone === false && "hidden lg:inline-flex")}><span className="lg:hidden">{s.phone || s.label}</span><span className="hidden lg:inline">{s.label}</span></TabsTrigger>
        ))}</TabsList>
      </Tabs>
    </>
  )
}

/** Desktop: three panes that never move; only the right pane's content changes when something is selected. */
function Layout({ rail, children, right, embedded }: { rail: ReactNode; children: ReactNode; right: ReactNode; embedded?: boolean }) {
  // embedded: the sections sit above as tabs, so two panes (content | right), still fixed
  if (embedded) return (
    <div>
      {rail}
      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start lg:gap-6">
        <div className="min-w-0">{children}</div>
        {right}
      </div>
    </div>
  )
  return (
    <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start lg:gap-6 xl:grid-cols-[208px_minmax(0,1fr)_360px]">
      {rail}
      <div className="min-w-0">{children}</div>
      {right}
    </div>
  )
}

/** Memory's open questions on Needs you, shown here too. Answered here or there, the same item closes. Hidden until Needs you exists. */
function WaitingOnYou() {
  const q = useApi<Need[]>("needs")
  const items = (q.data ?? []).filter(n => n.feature === "memory" && n.status === "open")
  if (!items.length) return null
  const answer = async (n: Need, choice: string) => {
    try { await api(`needs/${n.id}/answer`, { body: { choice } }); await refresh("needs", "memory"); toast(choice === "save" ? "Saved." : "Done.") }
    catch (err) { toast.error((err as Error).message) }
  }
  return (
    <section className="mb-6 overflow-hidden rounded-xl border border-warning/40 bg-warning/5">
      <h2 className="flex items-center gap-2 px-4 pt-3.5 pb-3 text-sm font-semibold"><span className="size-2 rounded-full bg-warning" />Waiting on you<button className="ml-auto text-xs font-normal underline underline-offset-2" onClick={() => go("/needs")}>Needs you</button></h2>
      <div className="divide-y border-t border-warning/20 bg-background">
        {items.map(n => (
          <div key={n.id} className="flex flex-col gap-3 px-4 py-3 md:flex-row md:items-center">
            <div className="min-w-0 flex-1 text-sm">
              <p>{n.title}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">{n.kind === "conflict" ? "Two facts disagree" : `A ${n.kind} needs your yes`}, {day(n.createdAt)}{n.chat && <>. <button className="underline underline-offset-2" onClick={() => go(`/chief/${n.chat}`)}>Open the chat</button></>}</p>
            </div>
            <div className="flex shrink-0 gap-2">{n.choices.map((c, i) => <Button key={c.id} size="sm" variant={i ? "outline" : "default"} onClick={() => answer(n, c.id)}>{c.label}</Button>)}</div>
          </div>
        ))}
      </div>
    </section>
  )
}

/** Recently learned: the right pane when nothing is selected (desktop), a sideways strip on a phone. */
function Recent({ facts, open, sel }: { facts: Item[]; open: (s: Sel) => void; sel: Sel | null }) {
  const recent = [...facts].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 5)
  if (!recent.length) return <p className="p-5 text-sm text-muted-foreground">What {CHIEF} learns shows here first.</p>
  return (
    <div className="p-2">
      <h2 className="px-3 pt-3 pb-2 text-sm font-semibold">Recently learned</h2>
      {recent.map(f => (
        <button key={f.id} onClick={() => open({ id: f.id })} className={cn("flex w-full gap-3 rounded-lg px-3 py-2.5 text-left hover:bg-muted/60", picked(sel?.id === f.id))}>
          <Chip look={topicOf(f.topic)} size="sm" />
          <span className="min-w-0"><span className="block text-sm">{f.text}</span><span className="block text-xs text-muted-foreground">{source(f)}</span></span>
        </button>
      ))}
    </div>
  )
}
function RecentStrip({ facts, open }: { facts: Item[]; open: (s: Sel) => void }) {
  const recent = [...facts].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 5)
  if (!recent.length) return null
  return (
    <section className="mb-5 lg:hidden">
      <h2 className="mb-2 text-sm font-semibold">Recently learned</h2>
      <div className="-mx-4 flex snap-x scroll-px-4 gap-3 overflow-x-auto px-4 pb-1">
        {recent.map(f => (
          <button key={f.id} onClick={() => open({ id: f.id })} className="flex min-w-[78%] snap-start gap-3 rounded-xl border bg-card p-3 text-left">
            <Chip look={topicOf(f.topic)} size="sm" />
            <span className="min-w-0"><span className="line-clamp-2 block text-sm">{f.text}</span><span className="block text-xs text-muted-foreground">{source(f)}</span></span>
          </button>
        ))}
      </div>
    </section>
  )
}

function Facts({ facts, mine = [], topic, sel, open }: { facts: Item[]; mine?: Item[]; topic: string | null; sel: Sel | null; open: (s: Sel) => void }) {
  if (!facts.length && !mine.length) return <Empty teach>Nothing yet. Tell {CHIEF} your hours, prices or how you talk to customers, and it shows here.</Empty>
  const topics = TOPICS.filter(k => (!topic || k === topic) && facts.some(f => f.topic === k))
  return (
    <>
      {!topic && facts.length > 0 && <RecentStrip facts={facts} open={open} />}
      <div className="grid items-start gap-4 2xl:grid-cols-2">
        {/* D324: what Captain keeps about you, only for you and only in your own chats */}
        {!topic && mine.length > 0 && <TopicCard look={{ name: "Only you", icon: ShieldCheck, colour: "#8A8E96" }} count={mine.length}>{mine.map(it => <Row key={it.id + it.at} it={it} selected={sel?.id === it.id && sel?.owner === "me"} onOpen={() => open({ id: it.id, owner: "me" })} />)}</TopicCard>}
        {topics.map(k => {
          const mine = facts.filter(f => f.topic === k)
          return <TopicCard key={k} look={topicOf(k)} count={mine.length}>{mine.map(it => <Row key={it.id + it.at} it={it} selected={sel?.id === it.id} onOpen={() => open({ id: it.id })} />)}</TopicCard>
        })}
      </div>
    </>
  )
}

function Knowledge({ docs, sel, open, onAdd }: { docs: Item[]; sel: Sel | null; open: (s: Sel) => void; onAdd: () => void }) {
  if (!docs.length) return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed p-4">
      <p className="text-sm text-muted-foreground">Nothing yet. Add a handbook, a price list or a link, or attach a file in a chat and ask {CHIEF} to keep it.</p>
      <Button size="sm" variant="outline" onClick={onAdd}>Add to knowledge</Button>
    </div>
  )
  return (
    <div className="grid gap-3 2xl:grid-cols-2">
      {docs.map(d => {
        const k = docOf(d.topic)
        return (
          <button key={d.id} onClick={() => open({ id: d.id })} aria-pressed={sel?.id === d.id} className={cn("flex gap-4 rounded-xl border bg-card p-4 text-left transition-colors hover:bg-muted/40", picked(sel?.id === d.id))}>
            <Chip look={k} colour />
            <span className="min-w-0 flex-1">
              <span className="flex items-start justify-between gap-2"><span className="font-semibold">{d.title || d.id}</span>{d.status && d.status !== "indexed" && <span className="shrink-0 text-xs text-warning">{d.status === "error" ? "Could not be read" : "Reading…"}</span>}</span>
              <span className="mt-0.5 line-clamp-2 block text-sm text-muted-foreground">{d.text}</span>
              <span className="mt-2 block text-xs text-muted-foreground">{k.name}. {source(d)}</span>
            </span>
          </button>
        )
      })}
    </div>
  )
}

function Owners({ owners }: { owners: OwnerRow[] }) {
  const who = useWho()
  if (!owners.length) return <Empty>Each agent, app and automation keeps its own memory here once {CHIEF} builds one.</Empty>
  return (
    <div className="grid gap-3 2xl:grid-cols-2">
      {owners.map(o => (
        <button key={o.owner} onClick={() => go(`/memory/${o.owner}`)} className="flex gap-4 rounded-xl border bg-card p-4 text-left transition-colors hover:bg-muted/40">
          <Face m={who.face(o.owner)} size={36} />
          <span className="min-w-0 flex-1">
            <span className="block font-semibold">{who.name(o.owner)}</span>
            <span className="block text-xs text-muted-foreground">{who.kind(o.owner)}</span>
            <span className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm"><span><b className="font-semibold">{o.learned + o.lessons}</b> learned</span><span><b className="font-semibold">{o.docs}</b> {o.docs === 1 ? "document" : "documents"}</span></span>
            <span className="mt-1 line-clamp-2 block text-xs text-muted-foreground">{o.lastRun ? `Last run ${day(o.lastRun.at)}: ${o.lastRun.text}` : "No runs yet."}</span>
          </span>
        </button>
      ))}
    </div>
  )
}

function Forgotten({ items, owner }: { items: Gone[]; owner?: string }) {
  if (!items.length) return <Empty>Nothing forgotten in the last 30 days.</Empty>
  return (
    <section className="overflow-hidden rounded-xl border bg-card">
      <h2 className="flex items-center gap-3 px-4 pt-3.5 pb-3 text-sm font-semibold"><span className="flex-1">Forgotten</span><span className="text-xs font-normal text-muted-foreground">Kept 30 days, then deleted for good</span></h2>
      <div className="divide-y border-t">
        {items.map(it => (
          <div key={it.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center">
            <div className="min-w-0 flex-1">
              <p className="text-sm text-muted-foreground line-through decoration-muted-foreground/40">{it.title || it.text}</p>
              <p className="text-xs text-muted-foreground">Forgotten {day(it.at)}, deleted for good in {it.daysLeft} {it.daysLeft === 1 ? "day" : "days"}</p>
            </div>
            <Button size="sm" variant="outline" className="self-start sm:self-center" onClick={() => call("restore", { id: it.id, owner }, "Brought back.").catch(() => {})}>Bring back</Button>
          </div>
        ))}
      </div>
    </section>
  )
}

/** Search by meaning across the workspace and every agent's memory. */
function SearchResults({ q, sel, open }: { q: string; sel: Sel | null; open: (s: Sel) => void }) {
  const who = useWho()
  const [term, setTerm] = useState(q)
  useEffect(() => { const t = setTimeout(() => setTerm(q), 300); return () => clearTimeout(t) }, [q])
  const r = useApi<Found[]>(`memory/search?q=${encodeURIComponent(term)}`, { enabled: !!term })
  if (r.isLoading || term !== q) return <div className="flex flex-col gap-2"><Skeleton className="h-12" /><Skeleton className="h-12" /></div>
  if (!r.data?.length) return <Empty>Nothing in memory about "{q}".</Empty>
  const groups = [...new Set(r.data.map(x => x.owner ?? ""))]
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">{r.data.length} {r.data.length === 1 ? "match" : "matches"} by meaning for "{q}", across the business and every agent.</p>
      {groups.map(g => (
        <section key={g} className="overflow-hidden rounded-xl border bg-card">
          <h2 className="flex items-center gap-3 px-4 pt-3.5 pb-3 text-sm font-semibold">{g ? <Face m={who.face(g)} size={22} /> : <Chip look={TOPIC.business} size="sm" />}{g ? who.name(g) : "The business"}</h2>
          <div className="divide-y border-t">
            {r.data!.filter(x => (x.owner ?? "") === g).map(x => (
              <button key={x.id} onClick={() => open({ id: x.id, owner: x.owner ?? undefined })} className={cn("block w-full px-4 py-3 text-left", sel?.id === x.id ? "bg-muted" : "hover:bg-muted/50")}>
                <p className="text-xs text-muted-foreground">{x.kind === "doc" ? `Document${x.title ? `: ${x.title}` : ""}` : x.kind === "lesson" ? "Noticed from your choices" : x.kind === "fact" ? "Fact" : "Note"}</p>
                <p className="line-clamp-2 text-sm">{plain(x.text)}</p>
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}

/** Add knowledge: paste text, choose a text file, or give a link (read again every day). */
function AddDoc({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const [how, setHow] = useState("text"), [title, setTitle] = useState(""), [content, setContent] = useState(""), [file, setFile] = useState(false), [url, setUrl] = useState(""), [busy, setBusy] = useState(false)
  const ready = title.trim() && (how === "link" ? url.trim() : content.trim())
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader><DialogTitle>Add to knowledge</DialogTitle><DialogDescription>A handbook, a price list, how something is done. {CHIEF} and the agents you give it to look up only the part a task needs.</DialogDescription></DialogHeader>
        <form id="add-doc" className="flex flex-col gap-3" onSubmit={async e => {
          e.preventDefault(); setBusy(true)
          try {
            await call("doc", how === "link" ? { title, url } : { title, content, file }, how === "link" ? "Added. The page is read in a few seconds, and again every day." : "Added.")
            onOpenChange(false); setTitle(""); setContent(""); setUrl(""); setFile(false)
          } catch { /* toast shown */ } finally { setBusy(false) }
        }}>
          <div className="flex flex-col gap-1.5"><Label htmlFor="doc-title">Name</Label><Input id="doc-title" value={title} onChange={e => setTitle(e.target.value)} maxLength={120} placeholder="Operations handbook" /></div>
          <Tabs value={how} onValueChange={setHow}>
            <TabsList><TabsTrigger value="text">Paste or a file</TabsTrigger><TabsTrigger value="link">A link</TabsTrigger></TabsList>
            <TabsContent value="text" className="flex flex-col gap-2">
              <Textarea value={content} onChange={e => { setContent(e.target.value); setFile(false) }} rows={6} placeholder="Paste the text here" aria-label="The text" />
              <Input type="file" accept=".txt,.md,.csv,.tsv,.json,text/*" aria-label="Choose a text file" onChange={async e => {
                const f = e.target.files?.[0]
                if (!f) return
                if (f.size > 2_000_000) return toast.error("That file is over 2 MB.")
                setContent(await f.text()); setFile(true); if (!title.trim()) setTitle(f.name.replace(/\.[^.]+$/, ""))
              }} />
              <p className="text-xs text-muted-foreground">Text, Markdown, CSV or JSON. For a PDF or a Google Doc, give its public link.</p>
            </TabsContent>
            <TabsContent value="link"><Input value={url} onChange={e => setUrl(e.target.value)} placeholder="https://yourshop.com/menu" aria-label="The link" inputMode="url" /></TabsContent>
          </Tabs>
        </form>
        <DialogFooter><Button form="add-doc" disabled={busy || !ready}>{busy ? "Adding…" : "Add"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** A long text the person reads and edits: instructions, working notes. */
function Editable({ title, hint, value, save, empty }: { title: string; hint: string; value: string; save: (t: string) => Promise<void>; empty: string }) {
  const [editing, setEditing] = useState(false), [text, setText] = useState(value), [busy, setBusy] = useState(false)
  return (
    <section className="rounded-xl border">
      <div className="flex items-center justify-between gap-2 border-b bg-muted/40 px-3 py-2">
        <div><h2 className="text-sm font-medium">{title}</h2><p className="text-xs text-muted-foreground">{hint}</p></div>
        {!editing && <Button size="sm" variant="outline" onClick={() => { setText(value); setEditing(true) }}>Edit</Button>}
      </div>
      {editing ? (
        <form className="flex flex-col gap-2 p-3" onSubmit={async e => { e.preventDefault(); setBusy(true); try { await save(text); setEditing(false) } catch { /* toast shown */ } finally { setBusy(false) } }}>
          <Textarea value={text} onChange={e => setText(e.target.value)} rows={8} autoFocus aria-label={title} />
          <div className="flex gap-2"><Button size="sm" disabled={busy}>Save</Button><Button size="sm" variant="ghost" type="button" onClick={() => setEditing(false)}>Cancel</Button></div>
        </form>
      ) : <p className="whitespace-pre-wrap p-3 text-sm">{value || <span className="text-muted-foreground">{empty}</span>}</p>}
    </section>
  )
}

function Memory() {
  const q = useApi<Workspace>("memory"), own = useApi<OwnerRow[]>("memory/owners")
  const [section, setSection] = useState(() => new URLSearchParams(location.search).get("tab") || "facts"), [topic, setTopic] = useState<string | null>(null)
  const [sel, setSel] = useState<Sel | null>(null), [search, setSearch] = useState(""), [adding, setAdding] = useState(false)
  const d = q.data
  const sections: Section[] = [
    { key: "facts", label: "Facts", count: d ? d.facts.length + (d.mine?.length ?? 0) : undefined, sub: TOPICS.map(k => ({ key: k, label: TOPIC[k].name, look: TOPIC[k], count: d?.facts.filter(f => f.topic === k).length ?? 0 })).filter(x => x.count) },
    { key: "knowledge", label: "Knowledge", count: d?.docs.length },
    { key: "agents", label: "Agents", count: own.data?.length },
    { key: "forgotten", label: "Forgotten", count: d ? d.forgotten.length + (d.mineForgotten?.length ?? 0) : undefined, phone: false },
  ]
  const pick = (k: string, s?: string | null) => { setSection(k); setTopic(s ?? null); setSel(null); replace(k === "facts" ? "/memory" : `/memory?tab=${k}`) }
  // a phone has no Forgotten tab: it opens from the foot of Facts and Knowledge
  // the person's own forgotten facts count too: a phone reaches them only through this link
  const goneCount = d ? d.forgotten.length + (d.mineForgotten?.length ?? 0) : 0
  const showForgotten = !!goneCount && <button className="mt-6 text-sm text-muted-foreground underline underline-offset-2 lg:hidden" onClick={() => pick("forgotten")}>Show forgotten ({goneCount})</button>
  return (
    <Page title="Memory" description={`What ${CHIEF} and your agents know about your business. ${CHIEF} keeps it up to date as you talk.`}
      actions={
        // a phone gets the search on its own line, then the two buttons (the header does not set a width for its actions)
        <div className="flex w-[calc(100vw-2rem)] flex-wrap gap-2 sm:w-auto sm:flex-nowrap">
          <div className="relative basis-full sm:w-56 sm:basis-auto"><Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" /><Input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search memory" className="pl-8" aria-label="Search memory" /></div>
          <Button variant="outline" onClick={() => go(TEACH)}>Teach {CHIEF}</Button>
          <Button onClick={() => setAdding(true)}>Add to knowledge</Button>
        </div>
      }>
      <Layout rail={<Rail sections={sections} value={section} sub={topic} onChange={pick} />}
        right={<RightPane sel={sel} onClose={() => setSel(null)} idle={<Recent facts={d?.facts ?? []} open={setSel} sel={sel} />} />}>
        <WaitingOnYou />
        {search.trim() ? <SearchResults q={search.trim()} sel={sel} open={setSel} />
          : q.isLoading ? <div className="flex flex-col gap-3"><Skeleton className="h-24 rounded-xl" /><Skeleton className="h-40 rounded-xl" /></div>
          : q.isError || !d ? <div className="flex items-center gap-3 text-sm"><span className="text-muted-foreground">{q.error?.message}</span><Button size="sm" variant="outline" onClick={() => q.refetch()}>Try again</Button></div>
          : section === "knowledge" ? <><Knowledge docs={d.docs} sel={sel} open={setSel} onAdd={() => setAdding(true)} />{showForgotten}</>
          : section === "agents" ? (own.data ? <Owners owners={own.data} /> : <Skeleton className="h-32 rounded-xl" />)
          : section === "forgotten" ? (!goneCount ? <Forgotten items={[]} /> : <>{!!d.forgotten.length && <Forgotten items={d.forgotten} />}{!!d.mineForgotten?.length && <div className={d.forgotten.length ? "mt-6" : ""}><p className="mb-2 text-sm font-medium">Only you</p><Forgotten items={d.mineForgotten} owner="me" /></div>}</>)
          : <><Facts facts={d.facts} mine={d.mine} topic={topic} sel={sel} open={setSel} />{showForgotten}</>}
      </Layout>
      <AddDoc open={adding} onOpenChange={setAdding} />
    </Page>
  )
}

/**
 * One agent's, app's or automation's memory, without the page frame. Alone (`/memory/:owner`): the same three panes as
 * Memory. `embedded` (inside a screen with its own rail, as an agent's page): its sections as tabs on top, no card about
 * the owner (the screen's header says who it is): `<OwnerMemory owner="agent-<id>" embedded />`.
 */
export function OwnerMemory({ owner, embedded }: { owner: string; embedded?: boolean }) {
  const q = useApi<Owner>(`memory/owners/${owner}`), who = useWho()
  const [section, setSection] = useState("about"), [sel, setSel] = useState<Sel | null>(null)
  if (q.isLoading) return <Skeleton className="h-40 rounded-xl" />
  if (q.isError || !q.data) return <p className="text-sm text-muted-foreground">{q.error?.message ?? "Not found."}</p>
  const o = q.data
  const sections: Section[] = [
    { key: "about", label: "Instructions", phone: "About" },
    // one list: facts from its work and what it noticed from your choices; each item's line says which
    { key: "learned", label: "What it learned", count: o.facts.length + o.lessons.length, phone: "Learned" },
    { key: "docs", label: "Documents", count: o.docs.filter(d => d.allowed).length, phone: "Docs" },
    { key: "runs", label: "Last runs", count: o.runs.length, phone: false },
    { key: "forgotten", label: "Forgotten", count: o.forgotten.length, phone: false },
  ]
  const list = (title: string, items: Item[], empty: string) => items.length
    ? <TopicCard look={{ name: title, icon: Brain, colour: "#8A8E96" }} count={items.length}>{items.map(it => <Row key={it.id + it.at} it={it} selected={sel?.id === it.id} onOpen={() => setSel({ id: it.id, owner })} />)}</TopicCard>
    : <Empty>{empty}</Empty>
  const idle = embedded ? <p className="p-5 text-sm text-muted-foreground">Pick anything to see where it came from, and to change or forget it.</p> : (
    <div className="flex flex-col gap-3 p-5 text-sm">
      <div className="flex items-center gap-3"><Face m={who.face(owner)} size={32} /><span className="font-semibold">{who.name(owner)}</span></div>
      <p className="text-muted-foreground">{o.sharedWith ? "Shares its memory with the rest of its app's crew." : "Its own memory."} It also knows the business's facts, and only the documents you give it.</p>
      <p><b className="font-semibold">{o.facts.length + o.lessons.length}</b> learned, <b className="font-semibold">{o.docs.filter(d => d.allowed).length}</b> documents</p>
      {o.runs[0] && <p className="text-muted-foreground">Last run {day(o.runs[0].at)}: {o.runs[0].text}</p>}
    </div>
  )
  return (
    <Layout embedded={embedded} rail={<Rail tabs={embedded} sections={sections} value={section} onChange={k => { setSection(k); setSel(null) }} />} right={<RightPane sel={sel} onClose={() => setSel(null)} idle={idle} />}>
      {section === "about" ? (
        <div className="grid items-start gap-4 2xl:grid-cols-2">
          <Editable key={`i${o.instructions}`} title="Instructions" hint={`Its job and how to do it. ${CHIEF} writes them from the plan you approve; only you change them.`} value={o.instructions} empty="None yet." save={t => call(`owners/${owner}/instructions`, { text: t }, "Saved. Used from its next run.")} />
          {(o.brief || o.sharedWith) && <Editable key={`b${o.brief}`} title="App brief" hint="What the app is for, who uses it and what a record is. Written when it was built; your edits are kept and never overwritten." value={o.brief ?? ""} empty="None yet." save={t => call(`owners/${owner}/brief`, { text: t }, "Saved.")} />}
          <Editable key={`n${o.notes}`} title="Working notes" hint="Where it left off and what is pending. It rewrites these after each run." value={o.notes} empty="None yet." save={t => call(`owners/${owner}/notes`, { text: t }, "Saved.")} />
        </div>
      ) : section === "learned" ? list("What it learned", [...o.facts, ...o.lessons].sort((a, b) => b.at.localeCompare(a.at)), "Nothing yet. What it learns while working, and what it notices from your choices (your answers in Needs you, the changes you ask for in its chat), shows here.")
        : section === "docs" ? (
          o.docs.length ? <section className="overflow-hidden rounded-xl border bg-card">
            <h2 className="px-4 pt-3.5 pb-3 text-sm font-semibold">Documents it may use</h2>
            <div className="divide-y border-t">{o.docs.map(d => (
              <label key={d.id} className="flex items-center gap-3 px-4 py-3 text-sm">
                <span className="min-w-0 flex-1">{d.title}</span>
                <Switch checked={d.allowed} onCheckedChange={on => call(`owners/${owner}/docs`, { docs: o.docs.filter(x => (x.id === d.id ? on : x.allowed)).map(x => x.id) }).catch(() => {})} />
              </label>
            ))}</div>
          </section> : <Empty>No documents in Knowledge yet.</Empty>
        ) : section === "runs" ? (
          o.runs.length ? <section className="overflow-hidden rounded-xl border bg-card"><h2 className="px-4 pt-3.5 pb-3 text-sm font-semibold">Last runs</h2><div className="divide-y border-t">{o.runs.map(r => <div key={r.id} className="px-4 py-3"><p className="text-sm">{r.text}</p><p className="text-xs text-muted-foreground">{day(r.at)}</p></div>)}</div></section> : <Empty>No runs yet.</Empty>
        ) : <Forgotten items={o.forgotten} owner={owner} />}
      {/* a phone keeps four tabs; these two open from here */}
      <div className="mt-6 flex gap-4 text-sm text-muted-foreground lg:hidden">
        {[["runs", `Last runs (${o.runs.length})`], ["forgotten", `Forgotten (${o.forgotten.length})`]].map(([k, l]) => <button key={k} className="underline underline-offset-2" onClick={() => { setSection(k); setSel(null) }}>{l}</button>)}
      </div>
    </Layout>
  )
}

function OwnerPage({ params }: { params: Record<string, string> }) {
  const who = useWho()
  const kind = who.kind(params.owner)
  return (
    <Page back="/memory?tab=agents" title={<span className="flex items-center gap-3"><Face m={who.face(params.owner)} size={32} />{who.name(params.owner)}</span>}
      description={`${kind}. Its own memory; it also knows the business's facts, and only the documents you give it.`}>
      <OwnerMemory owner={params.owner} />
    </Page>
  )
}

export default {
  screens: [{ path: "/memory", Component: Memory }, { path: "/memory/:owner", Component: OwnerPage }],
  nav: [{ label: "Memory", path: "/memory", icon: <Brain />, group: "main", order: 5.6 }],
} satisfies ClientFeature
