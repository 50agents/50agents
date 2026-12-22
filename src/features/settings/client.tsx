// Settings: Usage shows the credits left, the plan, the last six months, and who spent what this month;
// Autonomy lists Chief and every agent with what each may change in the person's apps without asking. A row opens
// its detail in the shared panel. The other sections join the rail as they are built.
import { Component, useEffect, useState, type ComponentType, type ReactNode } from "react"
import { ChevronRight, Lock, Settings as SettingsIcon } from "lucide-react"
import { toast } from "sonner"
import { DetailBody, DetailHeader, DetailPanel, DetailRow, DetailSection } from "@/components/detail"
import { Page } from "@/components/page"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Skeleton } from "@/components/ui/skeleton"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Face, Group, type MKind, type Member } from "@/face"
import { api, refresh, useApi, useSend } from "@/lib/api"
import { CHIEF } from "@/lib/product"
import { go, replace } from "@/lib/router"
import { cn } from "@/lib/utils"
import type { ClientFeature } from "@/features/types"
import { ByFace, byWord, type By } from "@/features/tasks/parts"
import { creditWords, usdOf } from "./pricing"
import { TeamSection } from "./team"
import { CreditsMeter } from "./meter"
import { AgentLimits, BuildCaps, ChargeLog, LimitsCard } from "./usage-parts"
import { AccountZone } from "./account-zone"
import { AdminSources } from "./sources"
import { FIXED_RULE, aloneWords, type ActKind } from "./rules"

type Owner = { owner: string; name: string; kind: By["kind"]; ai: number; actions: number; answers: number; credits: number }
/** What GET /settings/usage answers. A billing feature (not in this repo) adds its own fields, read only by its slots. */
export type Usage = { month: string; current: string; spent: number; out: boolean; admin: boolean; months: { month: string; credits: number }[]; owners: Owner[] } & Record<string, unknown>
type OwnerMonth = { month: string; days: { day: string; credits: number }[]; whats: { what: string; credits: number; count: number }[]; models: string[] }

const SECTIONS = [{ key: "usage", label: "Usage" }, { key: "team", label: "Team" }, { key: "autonomy", label: "Autonomy" }, { key: "care", label: "Care's rules" }, { key: "workspace", label: "Workspace" }] as const

// Care's three faces, from Care's own crew.ts, found by path: Settings works with or without Care.
const careMod = Object.values(import.meta.glob<{ CREW_IDS: string[] }>("../care/crew.ts", { eager: true }))[0]
/** A billing feature's parts on Usage, found by path: this repo has none, and Usage then shows only what was spent. */
type BillingSlots = { UsageTop?: ComponentType<{ usage: Usage; monthName: string }>; PlanCard?: ComponentType<{ usage: Usage }>; Operator?: ComponentType; costLine?: string }
const billingMod = Object.values(import.meta.glob<BillingSlots>("../billing/slots.tsx", { eager: true }))[0]

/** Who spent it, as a face: Chief, Care's three, or the agent's own crew member (from the agents list). */
function Who({ o, crew, size = 26 }: { o: Owner; crew?: string; size?: number }) {
  if (o.kind === "care" && careMod) return <Group crew={careMod.CREW_IDS.map(id => ({ id, name: id }) as Member)} size={size} />
  return <ByFace by={{ name: o.name, kind: o.kind, id: o.owner, crew: crew ? [crew] : undefined }} size={size} />
}
const monthName = (m: string, long = false) => new Date(`${m}-15T00:00:00Z`).toLocaleString("en-GB", { month: long ? "long" : "short", ...(long ? { year: "numeric" } : {}), timeZone: "UTC" })
const dayName = (d?: string) => (d ? new Date(`${d}T12:00:00Z`).toLocaleString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }) : "")
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`
const kindWord = (o: Owner) => byWord({ name: o.name, kind: o.kind })

// One broken section shows a short line instead of blanking the whole page (P41).
class SectionBoundary extends Component<{ children: ReactNode }, { bad: boolean }> {
  state = { bad: false }
  static getDerivedStateFromError() { return { bad: true } }
  render() {
    return this.state.bad
      ? <p className="rounded-xl border p-4 text-sm text-muted-foreground">This part didn't load. Refresh the page to try again.</p>
      : this.props.children
  }
}

function SettingsScreen({ params }: { params: Record<string, string> }) {
  const section = SECTIONS.find(s => s.key === params.section)?.key ?? SECTIONS[0].key
  return (
    <Page title="Settings" description="What the work costs, and what your agents may do without asking.">
      <div className={cn("flex flex-col gap-6", SECTIONS.length > 1 && "lg:flex-row lg:items-start lg:gap-8")}>
        {SECTIONS.length > 1 && <nav className="flex gap-1.5 overflow-x-auto lg:w-44 lg:flex-none lg:flex-col" aria-label="Settings sections">
          {SECTIONS.map(s => <button key={s.key} onClick={() => replace(`/settings/${s.key}`)} className={cn("rounded-lg px-3 py-1.5 text-left text-sm whitespace-nowrap", s.key === section ? "bg-primary font-semibold text-primary-foreground" : "hover:bg-muted")}>{s.label}</button>)}
        </nav>}
        <div className="min-w-0 flex-1"><SectionBoundary key={section}>{section === "usage" ? <UsageSection /> : section === "team" ? <TeamSection /> : section === "autonomy" ? <AutonomySection /> : section === "care" ? <CareSection /> : <WorkspaceSection />}</SectionBoundary></div>
      </div>
    </Page>
  )
}

function UsageSection() {
  const [month, setMonth] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const u = useApi<Usage>(`settings/usage${month ? `?month=${month}` : ""}`, { every: 30_000 }).data
  const crews = useApi<{ agents: { id: string; crew: string }[] }>("agents").data?.agents
  const crewOf = (id: string) => crews?.find(a => a.id === id)?.crew
  const sel = u?.owners.find(o => o.owner === open) ?? null
  if (!u) return <div className="flex flex-col gap-4"><Skeleton className="h-40 rounded-xl" /><Skeleton className="h-56 rounded-xl" /></div>
  const top = Math.max(1, ...u.months.map(m => m.credits))
  const now = u.month === u.current

  return (
    <div className={cn("grid gap-6", sel && "lg:grid-cols-[minmax(0,1fr)_380px]")}>
      <div className="flex min-w-0 flex-col gap-6">
        <section className="rounded-xl border p-5">
          {billingMod?.UsageTop
            ? <billingMod.UsageTop usage={u} monthName={monthName(u.month, true)} />
            : <div>
              <p className="text-sm text-muted-foreground">Spent in {monthName(u.month, true)}</p>
              <p className="text-3xl font-semibold tracking-tight">{creditWords(u.spent)} credits</p>
              <p className="mt-1 text-sm text-muted-foreground">About {usdOf(u.spent)} of AI and app work, at the AI provider's list price.</p>
            </div>}
          <div className="mt-5 flex h-24 items-end gap-2" role="list" aria-label="Credits spent by month">
            {u.months.map(m => (
              <button key={m.month} role="listitem" onClick={() => { setMonth(m.month === u.current ? null : m.month); setOpen(null) }}
                className="flex flex-1 flex-col items-center gap-1 text-xs text-muted-foreground" aria-label={`${monthName(m.month, true)}: ${creditWords(m.credits)} credits`}>
                <span className="w-full rounded-sm text-[11px] text-foreground">{m.credits ? creditWords(m.credits) : ""}</span>
                <span className={cn("w-full rounded-sm", m.month === u.month ? "bg-primary" : "bg-border")} style={{ height: m.credits ? Math.max(4, (m.credits / top) * 56) : 2 }} />
                <span className={cn(m.month === u.month && "font-semibold text-foreground")}>{monthName(m.month)}</span>
              </button>
            ))}
          </div>
        </section>

        {now && billingMod?.PlanCard && <billingMod.PlanCard usage={u} />}
        {now && <LimitsCard canChange={u.admin} />}
        {billingMod?.Operator ? <billingMod.Operator /> : <BuildCaps />}
        <AdminSources />

        <section className="flex flex-col gap-2.5">
          <h2 className="text-sm font-medium">Who spent it{now ? "" : ` in ${monthName(u.month, true)}`}</h2>
          {u.owners.length === 0
            ? <p className="rounded-xl border p-4 text-sm text-muted-foreground">Nothing spent {now ? "yet this month" : "that month"}. Every answer and app action shows here as it happens.</p>
            : <div className="divide-y rounded-xl border">
              <div className="hidden grid-cols-[minmax(0,1fr)_7rem_7rem_7rem] gap-3 px-4 py-2 text-xs text-muted-foreground md:grid">
                <span>Who</span><span className="text-right">AI</span><span className="text-right">App actions</span><span className="text-right">Credits</span>
              </div>
              {u.owners.map(o => (
                <button key={o.owner} onClick={() => setOpen(o.owner === open ? null : o.owner)}
                  className={cn("grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-3 text-left text-sm hover:bg-muted/50 md:grid-cols-[minmax(0,1fr)_7rem_7rem_7rem]", o.owner === open && "bg-muted")}>
                  <span className="flex min-w-0 items-center gap-3">
                    <Who o={o} crew={crewOf(o.owner)} />
                    <span className="min-w-0"><span className="font-medium">{o.name}</span> {kindWord(o) && <span className="text-muted-foreground">· {kindWord(o)}</span>}
                      <span className="block text-xs text-muted-foreground md:hidden">{plural(o.answers, "answer")} · {plural(o.actions, "app action")}</span></span>
                  </span>
                  <span className="hidden text-right md:block">{creditWords(o.ai)}</span>
                  <span className="hidden text-right md:block">{o.actions}</span>
                  <span className="text-right font-medium">{creditWords(o.credits)}</span>
                </button>
              ))}
            </div>}
          <p className="text-xs text-muted-foreground">{billingMod?.costLine ?? "An AI answer costs what it took to run"}; an app action costs {creditWords(1)} to read and {creditWords(2)} to change something. {creditWords(1000)} credits are {usdOf(1000)}.</p>
        </section>
        <ChargeLog owners={u.owners} />
      </div>
      <DetailPanel open={!!sel} onClose={() => setOpen(null)} label={sel ? `${sel.name}'s credits` : "Credits"}>
        {sel && <OwnerDetail o={sel} month={u.month} crew={crewOf(sel.owner)} />}
      </DetailPanel>
    </div>
  )
}

function OwnerDetail({ o, month, crew }: { o: Owner; month: string; crew?: string }) {
  const d = useApi<OwnerMonth>(`settings/usage/${encodeURIComponent(o.owner)}?month=${month}`).data
  const top = Math.max(1, ...(d?.days.map(x => x.credits) ?? []))
  const isAgent = o.kind !== "chief" && o.kind !== "care"
  return <>
    <DetailHeader icon={<Who o={o} crew={crew} size={40} />} title={o.name} subtitle={`${monthName(month, true)} · ${creditWords(o.credits)} credits`} />
    <DetailBody>
      {!d ? <Skeleton className="h-40 rounded-xl" /> : <>
        <DetailSection title="By day" bare>
          <div className="flex h-20 items-end gap-1" aria-label="Credits by day">
            {d.days.map(x => <span key={x.day} title={`${x.day}: ${creditWords(x.credits)}`} className="flex-1 rounded-sm bg-primary" style={{ height: Math.max(3, (x.credits / top) * 72) }} />)}
          </div>
          <p className="text-xs text-muted-foreground">{d.days.length === 1 ? "1 day" : `${d.days.length} days`} with work, {dayName(d.days[0]?.day)} to {dayName(d.days.at(-1)?.day)}</p>
        </DetailSection>
        <DetailSection title="What it spent on">
          {d.whats.map(w => <DetailRow key={w.what} label={`${w.what} (${w.count})`}>{creditWords(w.credits)}</DetailRow>)}
        </DetailSection>
        <DetailSection title="Details">
          <DetailRow label="AI answers">{o.answers}</DetailRow>
          <DetailRow label="App actions">{o.actions}</DetailRow>
          {d.models.length > 0 && <DetailRow label="Model">{d.models.join(", ")}</DetailRow>}
        </DetailSection>
        {isAgent && <button className="self-start text-sm underline" onClick={() => go(`/agents/${o.owner}`)}>Open {o.name}</button>}
      </>}
    </DetailBody>
  </>
}

// ---------- Autonomy ----------
type Kind = { kind: ActKind; label: string; detail: string; guarded: boolean }
type Autonomy = { kinds: Kind[]; alone: Record<string, ActKind[]> }
type AgentRow = { id: string; kind: string; face: MKind; crew: string; name: string }
type Holder = { id: string; name: string; word: string; face: React.ReactNode; bigFace: React.ReactNode; fixed?: string; kind?: string }
const WORD: Record<string, string> = { agent: "AI agent", browser: "browser agent", automation: "automation", app: "app" }

function AutonomySection() {
  const a = useApi<Autonomy>("settings/autonomy").data
  const agents = useApi<{ agents: AgentRow[] }>("agents").data?.agents
  const [open, setOpen] = useState<string | null>(null)
  if (!a || !agents) return <Skeleton className="h-64 rounded-xl" />
  const chiefFace = (size: number) => <ByFace by={{ name: CHIEF, kind: "chief" }} size={size} />
  const agentFace = (g: AgentRow, size: number) => <Face m={{ id: g.crew, name: g.name, kind: g.face }} size={size} />
  const who: Holder[] = [
    { id: "chief", name: CHIEF, word: "main AI", face: chiefFace(26), bigFace: chiefFace(40) },
    ...agents.map(g => ({ id: g.id, name: g.name, word: WORD[g.kind] ?? "agent", face: agentFace(g, 26), bigFace: agentFace(g, 40), fixed: FIXED_RULE[g.kind], kind: g.kind })),
  ]
  const sel = who.find(w => w.id === open) ?? null
  return (
    <div className={cn("grid gap-6", sel && "lg:grid-cols-[minmax(0,1fr)_380px]")}>
      <section className="flex min-w-0 flex-col gap-2.5">
        <p className="text-sm text-muted-foreground">Reading always runs alone. Anything that changes something in your apps asks you first, unless you let that agent do it alone here. An action it can't place always asks.</p>
        <div className="divide-y rounded-xl border">
          {who.map(w => (
            <button key={w.id} onClick={() => setOpen(w.id === open ? null : w.id)} className={cn("flex w-full items-center gap-3 px-4 py-3 text-left text-sm hover:bg-muted/50", w.id === open && "bg-muted")}>
              {w.face}
              <span className="min-w-0 flex-1 basis-full sm:basis-0"><span className="font-medium">{w.name}</span> <span className="text-muted-foreground">· {w.word}</span>
                <span className="block text-xs text-muted-foreground">{w.fixed ?? aloneWords(a.alone[w.id] ?? [])}</span></span>
              <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
            </button>
          ))}
        </div>
        {agents.length === 0 && <p className="text-xs text-muted-foreground">Agents you make with {CHIEF} show here, each asking first until you change it.</p>}
      </section>
      <DetailPanel open={!!sel} onClose={() => setOpen(null)} label={sel ? `What ${sel.name} may do alone` : "Autonomy"}>
        {sel && <AutonomyDetail who={sel} kinds={a.kinds} alone={a.alone[sel.id] ?? []} />}
      </DetailPanel>
    </div>
  )
}

function AutonomyDetail({ who, kinds, alone }: { who: Holder; kinds: Kind[]; alone: ActKind[] }) {
  const send = useSend<unknown, { kind: ActKind; alone: boolean }>(`settings/autonomy/${who.id}`, ["settings/autonomy"])
  const [confirm, setConfirm] = useState<Kind | null>(null)
  const flip = (k: Kind, on: boolean) => {
    if (on && k.guarded) return setConfirm(k)
    send.mutate({ kind: k.kind, alone: on }, { onError: e => toast.error(e.message) })
  }
  const row = (k: Kind) => (
    <label key={k.kind} className="flex items-center gap-3 px-4 py-3 text-sm">
      <span className="min-w-0 flex-1">{k.label}<span className="block text-xs text-muted-foreground">{k.detail}</span></span>
      <Switch checked={alone.includes(k.kind)} disabled={send.isPending} onCheckedChange={on => flip(k, on)} aria-label={`${who.name}: ${k.label} without asking`} />
    </label>
  )
  // kinds that do not read the switches (P18): say what they do, offer nothing to flip
  if (who.fixed) return <>
    <DetailHeader icon={who.bigFace} title={who.name} subtitle="What it may do in your apps without asking you" />
    <DetailBody><p className="px-1 text-sm">{who.fixed}</p>
      {who.kind === "browser" && <DetailSection title="Spending limits"><AgentLimits owner={who.id} canChange /></DetailSection>}</DetailBody>
  </>
  return <>
    <DetailHeader icon={who.bigFace} title={who.name} subtitle="What it may do in your apps without asking you" />
    <DetailBody>
      <DetailSection title="In your apps" note="Everything it does alone is in Activity.">
        <div className="flex items-center gap-3 px-4 py-3 text-sm">
          <span className="min-w-0 flex-1">Read<span className="block text-xs text-muted-foreground">Search mail, list rows</span></span>
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><Lock className="size-3" />Always alone</span>
        </div>
        {kinds.filter(k => !k.guarded).map(row)}
      </DetailSection>
      <DetailSection title="Ask first by default" note="Turning one of these on asks you once more.">
        {kinds.filter(k => k.guarded).map(row)}
      </DetailSection>
      {who.id !== "chief" && <DetailSection title="Spending limits" note="It stops with the reason in its run when it reaches one."><AgentLimits owner={who.id} canChange /></DetailSection>}
    </DetailBody>
    <Dialog open={!!confirm} onOpenChange={o => !o && setConfirm(null)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Let {who.name} {confirm?.label.toLowerCase()} without asking?</DialogTitle>
          <DialogDescription>{confirm?.detail}. Nothing done in an outside app can be undone. You can turn this off any time.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => setConfirm(null)}>Keep asking</Button>
          <Button onClick={() => { if (confirm) send.mutate({ kind: confirm.kind, alone: true }, { onError: e => toast.error(e.message) }); setConfirm(null) }}>Let it</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>
}

// ---------- Care's rules ----------
type CareRules = { rerun: boolean; fix: boolean; pause: "ask" | "alone"; grow: boolean }

function CareSection() {
  const r = useApi<CareRules>("settings/care").data
  const send = useSend<CareRules, Partial<CareRules>>("settings/care", ["settings/care"])
  const set = (p: Partial<CareRules>) => send.mutate(p, { onError: e => toast.error(e.message) })
  if (!r) return <Skeleton className="h-56 rounded-xl" />
  return (
    <section className="flex max-w-2xl flex-col gap-2.5">
      <p className="text-sm text-muted-foreground">What Care fixes on its own, and what it asks you first. Everything it does is in Activity.</p>
      <div className="divide-y rounded-xl border">
        <label className="flex items-center gap-3 px-4 py-3 text-sm">
          <span className="min-w-0 flex-1">Try a failed run again once<span className="block text-xs text-muted-foreground">When the cause was passing, like a timeout or a restart</span></span>
          <Switch checked={r.rerun} disabled={send.isPending} onCheckedChange={v => set({ rerun: v })} aria-label="Try a failed run again once" />
        </label>
        <label className="flex items-center gap-3 px-4 py-3 text-sm">
          <span className="min-w-0 flex-1">Fix an agent's instructions<span className="block text-xs text-muted-foreground">Tested with one run, kept only if it works, with Undo. At most once a day.</span></span>
          <Switch checked={r.fix} disabled={send.isPending} onCheckedChange={v => set({ fix: v })} aria-label="Fix an agent's instructions" />
        </label>
        <div className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
          <span className="min-w-0 flex-1">Pause an agent that keeps failing</span>
          <div className="inline-flex overflow-hidden rounded-lg border" role="radiogroup" aria-label="Pause an agent that keeps failing">
            {(["ask", "alone"] as const).map(v => (
              <button key={v} role="radio" aria-checked={r.pause === v} disabled={send.isPending} onClick={() => set({ pause: v })}
                className={cn("px-3 py-1 text-sm", r.pause === v ? "bg-primary font-medium text-primary-foreground" : "hover:bg-muted")}>{v === "ask" ? "Ask me" : "Alone"}</button>
            ))}
          </div>
        </div>
        <label className="flex items-center gap-3 px-4 py-3 text-sm">
          <span className="min-w-0 flex-1">Suggest one change at a time to my agents<span className="block text-xs text-muted-foreground">Each one waits in Needs you for your yes</span></span>
          <Switch checked={r.grow} disabled={send.isPending} onCheckedChange={v => set({ grow: v })} aria-label="Suggest one change at a time to my agents" />
        </label>
        <div className="flex items-center gap-3 px-4 py-3 text-sm">
          <span className="min-w-0 flex-1">Sign-ins and access<span className="block text-xs text-muted-foreground">Care never signs in for you or gives an agent a new app</span></span>
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><Lock className="size-3" />Always asks</span>
        </div>
      </div>
    </section>
  )
}

// ---------- Workspace ----------
type Workspace = { name: string; tz: string }
const ZONES = (() => { try { return (Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf("timeZone") } catch { return [] } })()

function WorkspaceSection() {
  const w = useApi<Workspace>("settings/workspace").data
  const send = useSend<Workspace, Workspace>("settings/workspace", ["settings/workspace", "settings/usage"])
  const [draft, setDraft] = useState<Workspace | null>(null)
  useEffect(() => { if (w) setDraft(w) }, [w])
  if (!w || !draft) return <Skeleton className="h-40 rounded-xl" />
  const changed = draft.name !== w.name || draft.tz !== w.tz
  return (
    <section className="flex max-w-2xl flex-col gap-4">
      <p className="text-sm text-muted-foreground">Your business, and the clock every schedule runs on.</p>
      <div className="flex flex-col gap-4 rounded-xl border p-4">
        <div className="grid gap-1.5"><Label htmlFor="ws-name">Name</Label>
          <Input id="ws-name" value={draft.name} maxLength={80} placeholder="Your business" onChange={e => setDraft({ ...draft, name: e.target.value })} /></div>
        <div className="grid gap-1.5"><Label htmlFor="ws-tz">Time zone</Label>
          <Input id="ws-tz" list="ws-zones" value={draft.tz} onChange={e => setDraft({ ...draft, tz: e.target.value })} />
          <datalist id="ws-zones">{ZONES.map(z => <option key={z} value={z} />)}</datalist>
          <p className="text-xs text-muted-foreground">Every schedule, "at 9:00" and month on Usage uses it. Now there: {(() => { try { return new Date().toLocaleTimeString("en-GB", { timeZone: draft.tz, hour: "2-digit", minute: "2-digit" }) } catch { return "not a time zone" } })()}</p></div>
        <div><Button disabled={!changed || send.isPending} onClick={() => send.mutate(draft, { onSuccess: () => { toast.success("Saved"); void refresh("me") }, onError: e => toast.error(e.message) })}>Save</Button></div>
      </div>
      <AccountZone />
    </section>
  )
}

export default {
  screens: [{ path: "/settings", Component: SettingsScreen }, { path: "/settings/:section", Component: SettingsScreen }],
  nav: [{ label: "Settings", path: "/settings", icon: <SettingsIcon />, group: "more", order: 20 }],
  SidebarFooter: CreditsMeter,
} satisfies ClientFeature
