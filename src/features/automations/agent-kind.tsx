// An automation's own parts on its agent page (Agents v3 frame, KindScreens; spec automations-ui; the team's walkthrough
// round, 23 Nov): Overview is its dashboard (a failed step, today in four cards, how it works beside its latest runs);
// Edit in the header opens its chat; "Runs" for Agents' Work with two more filters, each run step by step (RunSteps);
// Usage; the plan card and side panel show the track while it is built (PlanView). No Memory (it learns nothing per run).
import { useState } from "react"
import { toast } from "sonner"
import { api, useApi } from "@/lib/api"
import { cn } from "@/lib/utils"
import { GrantButton, type AgentFull, type KindScreens } from "@/features/agents/parts"
import { Check, Loader2, MessageSquare, Pencil } from "lucide-react"
import { Button } from "@/components/ui/button"
import { go, replace } from "@/lib/router"
import { AppLogo } from "@/widgets/app-logo"
import { CHIEF } from "@/lib/product"
import { HomeTrack, PlanView, RunSteps, Usage } from "./track"
import { SetupCards, type Setup } from "./setup"
import { ItsSetup } from "./its-setup"
import { VersionChanges } from "./changes"
import { ChatRun, nothing, phoneStatus } from "./chat-run"
import { TakeAsk } from "./hand-over"

/** A change being worked out, under its chat (cards for changes, 20 Nov): what it is doing, and when the change needs a
 *  new pick (another sheet, a different channel), the same set-up card a new automation gets, answered right here. */
function ChatLive({ a }: { a: AgentFull }) {
  const q = useApi<{ state: string | null; progress?: string[]; setup?: Setup | null }>(`automations/${a.id}/change`, { every: 4000 })
  const c = q.data
  if (!c?.state || c.state === "ready" || c.state === "failed") return null
  if (c.state === "asking" && c.setup && !c.setup.answers)
    return <SetupCards draft={a.id} setup={c.setup} to={`automations/${a.id}/change/setup`} after={[`automations/${a.id}/change`, `agents/${a.id}/chat`]} />
  return <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />{c.progress?.at(-1) ?? "Working out the change"}</p>
}

/** Edit, in the header: changes go through its chat, each tested and kept as a version with Undo (spec automations-ui). */
function Edit({ a }: { a: AgentFull }) {
  // a Captain hand-over is taken whatever the page shows (a building one has a chat too)
  if (a.status === "building") return <TakeAsk id={a.id} />
  return <>
    <TakeAsk id={a.id} />
    {/* back to the Captain chat it was made in */}
    {a.madeIn && <Button variant="outline" size="sm" className="md:h-9 md:px-3" onClick={() => go(`/chief/${a.madeIn}`)} aria-label={`Open the ${CHIEF} chat it was made in`}><MessageSquare /><span className="hidden xl:inline">{CHIEF}</span></Button>}
    {/* labels from wide screens up, so the name keeps its room on a tablet (QA at 768 px, 23 Nov) */}
    <Button variant="outline" size="sm" className="md:h-9 md:px-3" onClick={() => replace(`/agents/${a.id}/chat`)} aria-label="Edit in its chat"><Pencil /><span className="max-md:inline md:hidden xl:inline">Edit</span></Button>
  </>
}

/** The apps it works in, and whether each works for it: Give access when it is connected for other agents only, else to
 *  Connections ("we need a connections panel in the automation as well"). */
function Connections({ a }: { a: AgentFull }) {
  // which account of each app it runs on, and switching (connections test, 23 Nov: two Gmail accounts, and nothing said which)
  const q = useApi<{ apps: { slug: string; accounts: Acct[] }[] }>(`automations/${a.id}/accounts`)
  const [busy, setBusy] = useState<string | null>(null)
  if (!a.apps.length) return <p className="text-sm text-muted-foreground">It uses no apps.</p>
  const switchTo = async (slug: string, link: number) => {
    setBusy(slug)
    try { await api(`automations/${a.id}/account`, { body: { app: slug, link } }); toast.success("Switched. It runs on that account from now on."); void q.refetch() }
    catch (err) { toast.error((err as Error).message) } finally { setBusy(null) }
  }
  return (
    <ul className="flex flex-col gap-3">
      {a.apps.map(x => {
        const accounts = q.data?.apps.find(y => y.slug === x.slug)?.accounts ?? [], used = accounts.find(y => y.used)
        // its own account is gone or not allowed while another works: never "works" (audit, 23 Nov)
        const lost = !!q.data && x.status === "works" && accounts.length > 0 && !used
        return (
          <li key={x.slug} className="flex flex-col gap-3 rounded-2xl border px-5 py-4">
            <div className="flex flex-wrap items-center gap-4">
              <AppLogo name={x.name} size={28} />
              <div className="flex min-w-0 flex-1 flex-col"><span className="font-medium">{x.name}</span>
                <span className={x.status === "works" && !lost ? "text-xs text-success" : "text-xs text-warning"}>{lost ? "Its account is not available: reconnect it, or switch account" : x.status === "works" ? (used ? `Runs on ${used.name}` : "Connected, works for it") : x.status === "limited" ? "Connected for other agents only" : x.status === "not connected" ? "Not connected" : "Needs reconnecting"}</span></div>
              {x.status === "limited" ? <GrantButton slug={x.slug} label={x.name} agent={{ agent: a.id, name: a.name }} />
                : <Button size="sm" variant="outline" onClick={() => go("/connections")}>{x.status === "works" ? "Manage" : x.status === "not connected" ? "Connect" : "Reconnect"}</Button>}
            </div>
            {x.status === "works" && (accounts.length > 1 || (lost && accounts.length > 0)) && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm text-muted-foreground">Switch account</span>
                {accounts.map(y => (
                  <Button key={y.id} size="sm" variant="outline" aria-pressed={y.used} disabled={!!busy} onClick={() => !y.used && switchTo(x.slug, y.id)}
                    className={cn("max-w-full", y.used && "border-primary bg-primary/5")}>{busy === x.slug && !y.used ? null : y.used && <Check />}<span className="truncate">{y.name}</span></Button>
                ))}
                {busy === x.slug && <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label="Switching" />}
              </div>
            )}
          </li>
        )
      })}
    </ul>
  )
}
type Acct = { id: number; name: string; used: boolean }


export default {
  kind: "automation",
  // its own Setup (canvas frame 12, D319) in place of Agents' generic one, at the same place on the rail
  hide: ["memory", "setup"],
  rename: { work: "Runs" },
  // no Steps section: its home already shows every step; tap a step there for its settings
  sections: [
    { key: "usage", label: "Usage", after: "work", Component: Usage },
    { key: "connections", label: "Connections", after: "usage", count: a => a.apps.filter(x => x.status !== "works").length || undefined, Component: Connections },
    { key: "setup", label: "Setup", after: "connections", Component: ItsSetup },
  ],
  Overview: HomeTrack,
  overviewOnly: true,
  HeaderAction: Edit,
  runFilters: [
    { key: "handed", label: "Handed to the AI agent", match: r => r.why === "handoff" },
    { key: "nothing", label: "Nothing to do", match: nothing },
  ],
  ChatLive,
  PlanView,
  RunSteps,
  // which steps a version changed, under it in its chat (canvas frame 11, D319)
  VersionView: VersionChanges,
  // on a phone it is its chat (canvas frames D to F, D319, D321): opens there, four tabs, today in the line under its name,
  // and its runs land in the chat as cards
  phone: { home: "chat", tabs: ["chat", "", "work", "setup"], status: phoneStatus },
  ChatRun,
} satisfies KindScreens
