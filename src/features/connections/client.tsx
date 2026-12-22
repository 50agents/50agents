// Connections: every connection of the workspace in a grid, searchable; a side panel per connection (name, details, who uses it, what agents can do, update, add another, remove); Connect an app in a dialog.
import { useEffect, useRef, useState } from "react"
import { Check, Loader2, Plug, Plus, RefreshCw, Search, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DangerButton, DetailBody, DetailHeader, DetailPanel, DetailRow, DetailSection } from "@/components/detail"
import { useWide } from "@/hooks/use-wide"
import { Page } from "@/components/page"
import { Face, LEAD } from "@/face"
import { useApi, useSend } from "@/lib/api"
import { go } from "@/lib/router"
import { CHIEF } from "@/lib/product"
import type { ClientFeature } from "@/features/types"
import { AgentFace, type AgentCard } from "@/features/agents/parts"
import { connectApp, prepareConnect, type AppRef } from "./connect"
import { whoNote } from "./who"

type Conn = { id: number; slug: string; serviceId: string; app: string; name: string; label: string | null; account: string; iconUrl: string; status: "ok" | "expired"; authType: string; updatedAt: string; connectedAt: string; access: string[] | null; connectedBy: { name: string } | null; usedBy: { id: string; name: string; kind: string; path: string }[] }
type Detail = Conn & { can: { name: string; description: string; kind: "action" | "event" }[] }
type Found = { serviceId: string; name: string; iconUrl: string }

/** An app's icon; a grey plug when it has none or its picture does not load (some catalog links are dead). */
const Icon = ({ src, size = 8 }: { src: string; size?: 8 | 10 }) => {
  const box = size === 10 ? "size-10" : "size-8"
  const [broken, setBroken] = useState(false)
  useEffect(() => setBroken(false), [src])
  return src && !broken ? <img src={src} alt="" onError={() => setBroken(true)} className={`${box} shrink-0 rounded-md object-contain`} /> : <div className={`${box} grid shrink-0 place-items-center rounded-md bg-muted`}><Plug className="size-4" /></div>
}
const STATUS = { ok: "Working", expired: "Sign-in expired" }
/** Green: working. Red: the sign-in expired and needs a reconnect (a dot, not a tag). */
const Dot = ({ s }: { s: Conn["status"] }) => <span title={STATUS[s]} className={`inline-block size-2.5 shrink-0 rounded-full ${s === "ok" ? "bg-success" : "bg-destructive"}`}><span className="sr-only">{STATUS[s]}</span></span>
const day = (iso: string) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "Not known")
const signIn = (t: string) => ({ "Auth2.0": "Signed in with the app", apikey: "API key", NoAuth: "No sign-in needed" })[t] || t || "Not known"

/** The workspace's agents, for who may use each connection. */
const useAgents = () => useApi<{ agents: AgentCard[] }>("agents").data?.agents ?? []

/** What uses a connection: the first two names, then "and N more". */
const usedNames = (u: Conn["usedBy"]) => u.length ? u.slice(0, 2).map(x => x.name).join(", ") + (u.length > 2 ? ` and ${u.length - 2} more` : "") : "Nothing uses it yet"

/** Choose who uses a connection: the whole workspace, or only the agents ticked. Saves on each change. */
function WhoUses({ c, agents }: { c: Detail; agents: AgentCard[] }) {
  const [some, setSome] = useState(c.access !== null)
  useEffect(() => setSome(c.access !== null), [c.id, c.access])
  const save = useSend<unknown, { agents: string[] | null }>(`connections/${c.id}/access`, ["connections"])
  const set = (agents: string[] | null) => save.mutate({ agents }, { onError: e => toast.error(e.message) })
  const picked = c.access ?? []
  const Option = ({ on, title, sub, icon, onClick, disabled }: { on: boolean; title: string; sub: string; icon: React.ReactNode; onClick: () => void; disabled?: boolean }) => (
    <button type="button" role="radio" aria-checked={on} disabled={disabled} onClick={onClick} className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm disabled:opacity-50">
      {icon}
      <span className="min-w-0 flex-1"><span className="block font-medium">{title}</span><span className="block text-xs text-muted-foreground">{sub}</span></span>
      <span className={`grid size-5 shrink-0 place-items-center rounded-full border ${on ? "border-primary bg-primary text-primary-foreground" : ""}`}>{on && <Check className="size-3" />}</span>
    </button>
  )
  return (
    <div className="divide-y rounded-xl border" role="radiogroup" aria-label="Who may use it">
      <Option on={!some} title="Whole workspace" sub={`${CHIEF} and every agent`} icon={<Face m={LEAD} size={24} />} onClick={() => { setSome(false); if (c.access) set(null) }} />
      <Option on={some} title="Only some agents" sub={agents.length ? "Only the agents you tick below" : `No agents yet. Make one with ${CHIEF}.`} disabled={!agents.length}
        icon={<span className="grid size-6 place-items-center rounded-full bg-muted text-xs">{agents.length}</span>} onClick={() => setSome(true)} />
      {some && agents.map(a => {
        const on = picked.includes(a.id)
        return (
          <label key={a.id} className="flex cursor-pointer items-center gap-3 py-2.5 pr-4 pl-8 text-sm">
            <AgentFace a={a} size={22} />
            <span className="min-w-0 flex-1 truncate">{a.name}</span>
            <input type="checkbox" className="size-4 accent-primary" checked={on} disabled={save.isPending || (on && picked.length === 1)}
              title={on && picked.length === 1 ? "At least one agent, or choose Whole workspace" : undefined}
              onChange={() => set(on ? picked.filter(x => x !== a.id) : [...picked, a.id])} />
          </label>
        )
      })}
    </div>
  )
}

/** A button that opens viaSocket's sign-in popup. What the popup needs is fetched when the button shows, so the click opens it straight away. */
function ConnectButton({ app, label, ariaLabel, variant, size = "sm", className, icon, onDone }: { app: AppRef; label: string; ariaLabel?: string; variant?: "outline" | "default"; size?: "sm" | "default"; className?: string; icon?: React.ReactNode; onDone?: () => void }) {
  const [busy, setBusy] = useState(false)
  const stop = useRef<AbortController | null>(null)
  useEffect(() => { prepareConnect(app).catch(() => {}) }, [JSON.stringify(app)])
  useEffect(() => () => stop.current?.abort(), [])
  // While the sign-in window is open: a spinner, and the same button stops waiting (the loader kept getting stuck)
  if (busy) return (
    <Button size={size} variant="outline" className={className} onClick={() => stop.current?.abort()} aria-label="Stop waiting for the sign-in">
      <Loader2 className="animate-spin" />Waiting for sign-in<span className="text-muted-foreground">· Stop</span>
    </Button>
  )
  return (
    <Button size={size} variant={variant} className={className} aria-label={ariaLabel} onClick={async () => {
      stop.current = new AbortController()
      setBusy(true)
      const r = await connectApp(app, { signal: stop.current.signal })
      setBusy(false)
      if (r.connected) { toast.success(`${r.name} is connected.${r.closeWindow ? " You can close the sign-in window." : ""}`); onDone?.() }
      else if (r.error) toast.error(r.error)
    }}>{icon}{label}</Button>
  )
}

function useDebounced(v: string, ms = 250) {
  const [d, setD] = useState(v)
  useEffect(() => { const t = setTimeout(() => setD(v), ms); return () => clearTimeout(t) }, [v, ms])
  return d
}

/** Connect an app: search 2,700+ apps, connect one, or add another connection to an app you have. */
function ConnectDialog({ open, onOpenChange, have }: { open: boolean; onOpenChange: (o: boolean) => void; have: Set<string> }) {
  const [q, setQ] = useState("")
  const dq = useDebounced(q.trim())
  const found = useApi<Found[]>(`connections/search?q=${encodeURIComponent(dq)}`, { enabled: !!dq })
  return (
    <Dialog open={open} onOpenChange={o => { onOpenChange(o); if (!o) setQ("") }}>
      <DialogContent className="top-[10%] translate-y-0 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Connect an app</DialogTitle>
          <DialogDescription>Search 2,700+ apps. You sign in once; your agents use it from then on.</DialogDescription>
        </DialogHeader>
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Gmail, Slack, Google Sheets..." className="pl-9" aria-label="Search apps" />
        </div>
        <div className="max-h-[50vh] divide-y overflow-y-auto rounded-xl border empty:hidden">
          {!dq ? null
            : found.isLoading ? <div className="p-3"><Skeleton className="h-8 w-full" /></div>
            : found.error ? <p className="p-3 text-sm text-destructive">{found.error.message}</p>
            : !found.data?.length ? <p className="p-3 text-sm text-muted-foreground">No app matches "{dq}".</p>
            : found.data.slice(0, 10).map(a => (
              <div key={a.serviceId} className="flex items-center gap-3 p-3">
                <Icon src={a.iconUrl} />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{a.name}</div>
                  {have.has(a.serviceId) && <div className="text-sm text-muted-foreground">Already connected</div>}
                </div>
                <ConnectButton app={{ serviceId: a.serviceId }} label={have.has(a.serviceId) ? "Add another" : "Connect"} variant="outline" onDone={() => onOpenChange(false)} />
              </div>
            ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** What agents can do with the app: one readable row each, name and what it does. */
function Can({ items }: { items: Detail["can"] }) {
  return (
    <div className="divide-y rounded-xl border">
      {items.map(a => (
        <div key={a.name} className="px-4 py-3">
          <div className="text-sm font-medium">{a.name}</div>
          <div className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{a.description}</div>
        </div>
      ))}
    </div>
  )
}

/** Everything about one connection, served in calm blocks (room to breathe). Shown in the desktop panel or the phone sheet. */
function ConnectionDetail({ id, onClose, agents }: { id: number; onClose: () => void; agents: AgentCard[] }) {
  const d = useApi<Detail>(`connections/${id}`)
  const [label, setLabel] = useState("")
  const [removing, setRemoving] = useState(false)
  const rename = useSend<unknown, { label: string }>(`connections/${id}/name`, ["connections"])
  const remove = useSend(`connections/${id}/remove`, ["connections"])
  const c = d.data
  useEffect(() => { setLabel(c?.label ?? "") }, [c?.id, c?.label])
  const actions = c?.can.filter(x => x.kind === "action") ?? []
  const events = c?.can.filter(x => x.kind === "event") ?? []

  return (
    !c ? <div className="p-6"><Skeleton className="h-24 w-full" /></div> : (
          <>
            <DetailHeader
              icon={<Icon src={c.iconUrl} size={10} />}
              title={c.label || c.account || c.app}
              subtitle={c.label && c.account ? `${c.app} · ${c.account}` : c.app}
              state={<><Dot s={c.status} />{STATUS[c.status]}</>}
              actions={<>
                <ConnectButton app={{ conn: c.id }} label={c.status === "ok" ? "Update access" : "Reconnect"} size="default" icon={<RefreshCw />} />
                <ConnectButton app={{ serviceId: c.serviceId }} label={`Add another ${c.app}`} variant="outline" size="default" icon={<Plus />} />
              </>}
            />

            <DetailBody>
              <DetailSection title="About">
                <form className="flex flex-col gap-2 px-4 py-3" onSubmit={e => { e.preventDefault(); rename.mutate({ label }, { onSuccess: () => toast.success("Name saved."), onError: e => toast.error(e.message) }) }}>
                  <Label htmlFor="conn-name" className="font-normal text-muted-foreground">Name</Label>
                  <div className="flex gap-2">
                    <Input id="conn-name" value={label} onChange={e => setLabel(e.target.value)} placeholder={'Give it a name, like "Sales inbox"'} maxLength={80} className="placeholder:text-xs" />
                    <Button type="submit" variant="outline" disabled={rename.isPending || label === (c.label ?? "")}>Save</Button>
                  </div>
                </form>
                <DetailRow label="Account">{c.account || "Not shown by the app"}</DetailRow>
                <DetailRow label="Sign-in">{signIn(c.authType)}</DetailRow>
                <DetailRow label="Connected by">{c.connectedBy?.name ?? "Not known"}</DetailRow>
                <DetailRow label="Connected">{day(c.connectedAt)}</DetailRow>
                <DetailRow label="Last signed in">{day(c.updatedAt)}</DetailRow>
              </DetailSection>

              <DetailSection title="Used by" bare note="What uses this connection now.">
                {!c.usedBy.length ? <p className="text-sm text-muted-foreground">Nothing uses it yet.</p> : (
                  <div className="divide-y rounded-xl border">
                    {c.usedBy.map(u => (
                      <button key={u.id} type="button" onClick={() => go(u.path)} title={`Open ${u.name}`} className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm hover:bg-muted/50">
                        <span className="min-w-0 flex-1 truncate" title={u.name}>{u.name}</span>
                        <span className="shrink-0 text-xs text-muted-foreground">{u.kind}</span>
                      </button>
                    ))}
                  </div>
                )}
              </DetailSection>

              <DetailSection title="Who may use it" bare note={whoNote(c.access)}>
                <WhoUses c={c} agents={agents} />
              </DetailSection>

              <DetailSection title="What agents can do with it" bare note={`To change what it may do, use Update access and pick in the ${c.app} window.`}>
                {!c.can.length ? <p className="text-sm text-muted-foreground">Not listed for this app.</p> : (
                  <Tabs defaultValue={actions.length ? "do" : "notice"}>
                    <TabsList>
                      {actions.length > 0 && <TabsTrigger value="do">Do ({actions.length})</TabsTrigger>}
                      {events.length > 0 && <TabsTrigger value="notice">Notice ({events.length})</TabsTrigger>}
                    </TabsList>
                    <TabsContent value="do" className="mt-2"><Can items={actions} /></TabsContent>
                    <TabsContent value="notice" className="mt-2"><Can items={events} /></TabsContent>
                  </Tabs>
                )}
              </DetailSection>

              <DangerButton onClick={() => setRemoving(true)}><Trash2 />Remove this connection</DangerButton>
            </DetailBody>

            <Dialog open={removing} onOpenChange={setRemoving}>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Remove {c.name}?</DialogTitle>
                  <DialogDescription>This signs out of {c.app}. Agents stop working with it until you connect it again.</DialogDescription>
                </DialogHeader>
                <DialogFooter>
                  <DialogClose asChild><Button variant="outline">Keep it</Button></DialogClose>
                  <Button variant="destructive" disabled={remove.isPending} onClick={() => remove.mutate(undefined, {
                    onSuccess: () => { toast.success(`${c.name} is removed.`); setRemoving(false); onClose() },
                    onError: e => toast.error(e.message),
                  })}>Remove</Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </>
        )
  )
}

/** The apps the first-run screen offers (the server's POPULAR, same order) and what the crew can do in each. */
const POPULAR: { name: string; does: string }[] = [
  { name: "Gmail", does: "Draft replies, sort and find mail" },
  { name: "Google Sheets", does: "Keep lists and reports up to date" },
  { name: "Slack", does: "Post updates, answer in channels" },
  { name: "Google Calendar", does: "Find times and book meetings" },
  { name: "HubSpot", does: "Track leads, follow up deals" },
  { name: "Notion", does: "Write notes, update pages" },
  { name: "Google Drive", does: "Find, file and share documents" },
  { name: "Stripe", does: "Watch payments, chase invoices" },
  { name: "Shopify", does: "New orders, stock and customers" },
  { name: "Airtable", does: "Keep records your agents use" },
  { name: "Mailchimp", does: "Grow lists, send campaigns" },
  { name: "Microsoft Outlook", does: "Mail and calendar, drafted for you" },
]
type Popular = { name: string; serviceId: string; iconUrl: string }

/** One app to connect, as a bordered card: icon, name, a line under it, Connect. */
function AppTile({ name, line, iconUrl, serviceId, loading, onPick }: { name: string; line?: string; iconUrl?: string; serviceId?: string; loading?: boolean; onPick?: () => void }) {
  return (
    <div className="flex min-w-0 items-center gap-3 rounded-xl border p-4">
      {loading ? <Skeleton className="size-10 rounded-md" />
        : iconUrl ? <Icon src={iconUrl} size={10} />
        : <div className="grid size-10 shrink-0 place-items-center rounded-md bg-muted text-sm font-medium" aria-hidden>{name[0]}</div>}
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium">{name}</div>
        {line && <div className="line-clamp-2 text-xs text-muted-foreground">{line}</div>}
      </div>
      {serviceId ? <ConnectButton app={{ serviceId }} label="Connect" ariaLabel={`Connect ${name}`} variant="outline" />
        : <Button size="sm" variant="outline" disabled={loading} aria-label={`Connect ${name}`} onClick={onPick}>Connect</Button>}
    </div>
  )
}

/** First run, nothing connected yet. Search is the one main action ("search is the first thing any user can do"): results show
 *  right here, each with Connect, no dialog. Before anything is typed, the apps most businesses use. */
function FirstConnect() {
  const wide = useWide()
  const [q, setQ] = useState("")
  const dq = useDebounced(q.trim())
  const popular = useApi<Popular[]>("connections/popular")
  const found = useApi<Found[]>(`connections/search?q=${encodeURIComponent(dq)}`, { enabled: !!dq })
  const byName = new Map((popular.data ?? []).map(a => [a.name, a]))
  const grid = "grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
  return (
    <div className="flex flex-col gap-6">
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input autoFocus={wide} value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === "Escape") setQ("") }}
          placeholder="Search 2,700+ apps to connect" className="h-11 pl-10 text-base md:text-base" aria-label="Search 2,700+ apps to connect" />
      </div>

      {dq ? (
        <section className="flex flex-col gap-3" aria-live="polite">
          {found.isLoading ? <div className={grid}><Skeleton className="h-[74px] rounded-xl" /><Skeleton className="h-[74px] rounded-xl" /><Skeleton className="h-[74px] rounded-xl" /></div>
            : found.error ? <p className="text-sm text-destructive">{found.error.message}</p>
            : !found.data?.length ? <p className="text-sm text-muted-foreground">No app matches "{dq}". Try another name, or <button type="button" onClick={() => go("/chief/new")} className="text-foreground underline underline-offset-4">ask {CHIEF}</button>.</p>
            : <div className={grid}>{found.data.slice(0, 12).map(a => <AppTile key={a.serviceId} name={a.name} iconUrl={a.iconUrl} serviceId={a.serviceId} />)}</div>}
        </section>
      ) : (
        <section className="flex flex-col gap-3">
          <div>
            <h2 className="text-sm font-medium">Popular apps</h2>
            <p className="text-sm text-muted-foreground">Connect once. Reading runs on its own; sending, spending and access ask you first.</p>
          </div>
          <div className={grid}>
            {POPULAR.map(p => {
              const a = byName.get(p.name)
              return <AppTile key={p.name} name={p.name} line={p.does} iconUrl={a?.iconUrl} serviceId={a?.serviceId} loading={popular.isLoading} onPick={() => setQ(p.name)} />
            })}
          </div>
          <p className="text-sm text-muted-foreground">
            Not sure which apps you need? <button type="button" onClick={() => go("/chief/new")} className="text-foreground underline underline-offset-4">Ask {CHIEF}</button>
          </p>
        </section>
      )}
    </div>
  )
}

function Connections() {
  const list = useApi<Conn[]>("connections")
  const agents = useAgents()
  const wide = useWide()
  const [q, setQ] = useState("")
  const [adding, setAdding] = useState(false)
  const [open, setOpen] = useState<number | null>(null)
  const all = list.data ?? []
  const t = q.trim().toLowerCase()
  const shown = t ? all.filter(c => `${c.name} ${c.app} ${c.account}`.toLowerCase().includes(t)) : all
  const showing = open !== null && all.some(c => c.id === open)
  const panel = wide && showing
  const search = all.length > 0 && (
    <div className="relative w-full lg:w-72">
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input value={q} onChange={e => setQ(e.target.value)} placeholder="Search your connections" className="pl-9" aria-label="Search your connections" />
    </div>
  )
  // nothing connected yet: the page's own search is the one main action, so the header has no button
  const empty = !list.isLoading && !list.error && !all.length
  const cols = panel ? "sm:grid-cols-2" : "sm:grid-cols-2 lg:grid-cols-3"

  return (
    <Page title="Connections" description="Your workspace's apps. Each agent uses only what its job needs."
      actions={empty ? undefined : <>{wide && search}<Button onClick={() => setAdding(true)}><Plus />Connect an app</Button></>}>
      {!wide && search && <div className="mb-6">{search}</div>}

      <div className={panel ? "grid grid-cols-[minmax(0,1fr)_400px] items-start gap-6" : ""}>
        {list.isLoading ? <div className={`grid gap-3 ${cols}`}><Skeleton className="h-32 rounded-xl" /><Skeleton className="h-32 rounded-xl" /></div>
          : list.error ? <p className="text-sm text-destructive">{list.error.message}</p>
          : !all.length ? <FirstConnect />
          : !shown.length ? <p className="text-sm text-muted-foreground">No connection matches "{q.trim()}".</p>
          : (
            <div className={`grid gap-3 ${cols}`}>
              {shown.map(c => (
                <div key={c.id} className={`relative flex min-w-0 flex-col gap-3 rounded-xl border p-4 transition-colors hover:bg-muted/50 has-[>button:focus-visible]:ring-2 has-[>button:focus-visible]:ring-ring ${panel && open === c.id ? "border-foreground bg-muted/50" : ""}`}>
                  {/* the whole card opens the detail; the Reconnect button sits above it */}
                  <button onClick={() => setOpen(c.id)} className="absolute inset-0 rounded-xl focus:outline-none" aria-label={`Open ${c.name}`} aria-pressed={panel && open === c.id} />
                  <div className="flex items-start gap-3">
                    <Icon src={c.iconUrl} size={10} />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium break-words">{c.label || c.account || c.app}</div>
                      <div className="text-xs text-muted-foreground break-words">{c.label && c.account ? `${c.app} · ${c.account}` : c.app}</div>
                    </div>
                    <span className="pt-1.5"><Dot s={c.status} /></span>
                  </div>
                  <div className="flex min-w-0 flex-col gap-0.5 text-xs text-muted-foreground">
                    <span className="truncate" title={c.connectedBy ? `Connected by ${c.connectedBy.name}, ${day(c.connectedAt)}` : `Connected ${day(c.connectedAt)}`}>
                      {c.connectedBy ? `Connected by ${c.connectedBy.name}, ${day(c.connectedAt)}` : `Connected ${day(c.connectedAt)}`}
                    </span>
                    <span className="truncate" title={c.usedBy.map(x => x.name).join(", ")}>{c.usedBy.length ? `Used by ${usedNames(c.usedBy)}` : usedNames(c.usedBy)}</span>
                  </div>
                  {c.status !== "ok" && <ConnectButton app={{ conn: c.id }} label="Reconnect" size="default" className="relative w-full" icon={<RefreshCw />} />}
                </div>
              ))}
            </div>
          )}

        <DetailPanel open={showing} onClose={() => setOpen(null)} label="Connection details">
          {open !== null && <ConnectionDetail key={open} id={open} onClose={() => setOpen(null)} agents={agents} />}
        </DetailPanel>
      </div>

      <ConnectDialog open={adding} onOpenChange={setAdding} have={new Set(all.map(c => c.serviceId))} />
    </Page>
  )
}

export default {
  screens: [{ path: "/connections", Component: Connections }],
  nav: [{ label: "Connections", path: "/connections", icon: <Plug />, group: "main", order: 5 }],
} satisfies ClientFeature
