// An automation's Setup (canvas frame 12, settled 24 Nov, D319), in place of Agents' generic one: How it works in four rows
// (starts, does, its apps, unsure cases) with Change, What asks you first as a switch per step that adds, changes or
// sends, versions with Undo, its full instructions folded, Pause and Delete at the bottom. Its steps are not listed again
// (Overview has them). Every change goes through its chat, so a switch sends the change there; it is tested and lands as
// a version with Undo, like any other.
import { useEffect, useState } from "react"
import { toast } from "sonner"
import { ChevronDown, Pause, Play, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DangerButton } from "@/components/detail"
import { api, refresh, useApi } from "@/lib/api"
import { go, replace } from "@/lib/router"
import { cn } from "@/lib/utils"
import { VersionLine, type AgentFull } from "@/features/agents/parts"
import { StationIcon, SHINE, ShineStyle, type Track } from "./track"
import { VersionChanges } from "./changes"
import { CopyBox, ago } from "./form"

type Acct = { name: string; used?: boolean }

function Row({ label, children, action }: { label: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1 border-b py-3 sm:flex-row sm:items-start sm:gap-4">
      <span className="w-28 shrink-0 text-sm text-muted-foreground">{label}</span>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5 text-sm">{children}</div>
      {action && <div className="shrink-0 max-sm:self-start">{action}</div>}
    </div>
  )
}

export function ItsSetup({ a }: { a: AgentFull }) {
  const [asked, setAsked] = useState<Record<string, boolean>>({}), [since, setSince] = useState(0)
  const waiting = Object.keys(asked).length > 0
  const tq = useApi<{ track: Track }>(`automations/${a.id}/track`, { every: waiting ? 5000 : undefined }), t = tq.data?.track
  const form = useApi<{ form: { address: string; last: string | null } | null }>(`automations/${a.id}/form`, { every: 30_000 }).data?.form
  const accts = useApi<{ apps: { slug: string; accounts: Acct[] }[] }>(`automations/${a.id}/accounts`).data
  // part of a system (D359 step 6): Pause and Delete act on every part, said before the tap
  const together = useApi<{ with: string[]; words: string | null }>(`automations/${a.id}/system`).data?.words ?? null
  // a switch waits for its change in its chat: once that change is no longer being worked out (landed, asked a question
  // or failed, which its chat says), the switches show the steps as they are again
  const cq = useApi<{ state: string | null }>(`automations/${a.id}/change`, { every: waiting ? 4000 : undefined, enabled: waiting }), change = cq.data
  useEffect(() => {
    if (!waiting || Date.now() - since < 8000) return
    if (!change?.state || !["working", "asking"].includes(change.state)) { void tq.refetch(); setAsked({}) }
  }, [change?.state, cq.dataUpdatedAt, waiting, since])
  const [del, setDel] = useState(false)
  // a tool step that writes: one switch per tool, "my own service". It is the tool's, so it changes every automation using it
  const [ownAsked, setOwnAsked] = useState<Record<string, boolean>>({})
  const setOwn = async (tool: string, own: boolean) => {
    setOwnAsked(x => ({ ...x, [tool]: own }))
    try { await api(`automations/tools/${tool}/own`, { body: { own } }); toast.success(own ? "It calls this service on its own now." : "It asks you first before calling this service.") }
    catch (err) { toast.error((err as Error).message) }
    await tq.refetch(); refresh("agents")
    setOwnAsked(x => { const y = { ...x }; delete y[tool]; return y })
  }
  const chat = () => replace(`/agents/${a.id}/chat`)
  const start = t?.stations.find(s => s.key.startsWith("start")), writes = t?.stations.filter(s => s.writes) ?? []
  const steps = t ? t.stations.filter(s => !s.key.startsWith("start")).length : 0
  const handed = a.runs.filter(r => r.why === "handoff" && Date.now() - Date.parse(r.startedAt) < 7 * 86_400_000).length
  const live = a.status === "live", paused = a.status === "paused"
  // a switch is a change in its chat (tested, a version with Undo); it shows the asked-for state until the change lands
  const flip = async (key: string, say: string, on: boolean) => {
    setAsked(x => ({ ...x, [key]: on })); setSince(Date.now())
    const message = on ? `Ask me first, each time, before this step: "${say}". Change nothing else.` : `Do this step on its own, without asking me first: "${say}". Change nothing else.`
    try { await api(`agents/${a.id}/chat`, { body: { message } }); toast.success("Changing it in its chat. It tests the change and keeps it as a version you can undo.") }
    catch (err) { setAsked(x => { const y = { ...x }; delete y[key]; return y }); toast.error((err as Error).message) }
  }
  const act = async (path: string, body: unknown, ok: string) => { try { await api(`agents/${a.id}/${path}`, { body }); refresh("agents"); toast.success(ok); return true } catch (err) { toast.error((err as Error).message); return false } }
  const changeBtn = <Button variant="link" size="sm" className="h-auto p-0" onClick={chat}>Change</Button>
  return (
    <div className="grid gap-8 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col gap-6">
        <section>
          <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2"><h3 className="text-sm font-medium">How it works</h3><span className="text-xs text-muted-foreground">Change opens its chat</span></div>
          {!t ? <><ShineStyle /><div className={cn("h-48 rounded-xl", SHINE)} aria-busy="true" /></> : <div className="border-t">
            <Row label="Starts" action={changeBtn}>
              <span className="flex items-center gap-2">{start && <StationIcon s={start} size={22} />}{form ? "Starts when your form sends an entry" : start?.say ?? a.when}</span>
              {start && a.when && a.when !== start.say && <span className="text-xs text-muted-foreground">{a.when}</span>}
            </Row>
            {form && <Row label="Address">
              <span className="text-sm">Send your form's entries here. This address does not change. Anyone with this link can send entries.</span>
              <CopyBox value={form.address} />
              <span className="text-xs text-muted-foreground">{form.last ? `Last entry: ${ago(form.last)}` : "No entry yet"}</span>
            </Row>}
            <Row label="Does" action={changeBtn}>
              <span>{a.job}</span>
              <span className="text-xs text-muted-foreground">{steps} {steps === 1 ? "step" : "steps"} · <button className="underline" onClick={() => replace(`/agents/${a.id}`)}>see them on Overview</button></span>
            </Row>
            <Row label="Its apps" action={<Button variant="link" size="sm" className="h-auto p-0" onClick={() => replace(`/agents/${a.id}/connections`)}>Connections</Button>}>
              {a.apps.length ? a.apps.map(x => {
                const icon = t.stations.find(s => s.app?.slug === x.slug)?.app, used = accts?.apps.find(y => y.slug === x.slug)?.accounts.find(y => y.used)
                return <span key={x.slug} className="flex items-center gap-2"><StationIcon s={{ mark: "app", app: icon ?? { slug: x.slug, name: x.name } }} size={22} /><span className="min-w-0 break-words">{x.name}{used ? <span className="text-muted-foreground"> · {used.name}</span> : null}{x.status !== "works" && <span className="text-xs text-warning"> · {x.status === "limited" ? "needs access" : "needs reconnecting"}</span>}</span></span>
              }) : <span className="text-muted-foreground">None</span>}
            </Row>
            <Row label="Unsure cases">
              <span>When a step cannot handle a case, it looks at that one as an AI agent</span>
              <span className="text-xs text-muted-foreground">{handed ? `${handed} this week` : "None this week"}</span>
            </Row>
          </div>}
        </section>
        {!!writes.length && <section>
          <h3 className="mb-1 text-sm font-medium">What asks you first</h3>
          <div className="border-t">
            {writes.map(s => {
              if (s.tool) {
                const own = ownAsked[s.tool] ?? !!s.own, id = `own-${s.key}`
                return (
                  <div key={s.key} className="flex items-center gap-3 border-b py-2.5">
                    <StationIcon s={s} size={22} />
                    <label htmlFor={id} className="min-w-0 flex-1 text-sm">{s.say}<span className="block text-xs text-muted-foreground">This is my own service: call it without asking each time</span>{s.tool in ownAsked && <span className="block text-xs text-muted-foreground">Saving…</span>}</label>
                    <Switch id={id} checked={own} disabled={s.tool in ownAsked} onCheckedChange={v => setOwn(s.tool!, v)} aria-label={`My own service, call without asking: ${s.say}`} />
                  </div>
                )
              }
              const on = asked[s.key] ?? !!s.asks, id = `asks-${s.key}`
              return (
                <div key={s.key} className="flex items-center gap-3 border-b py-2.5">
                  <StationIcon s={s} size={22} />
                  <label htmlFor={id} className="min-w-0 flex-1 text-sm">{s.say}{s.key in asked && <span className="block text-xs text-muted-foreground">Changing in its chat…</span>}</label>
                  <Switch id={id} checked={on} disabled={s.key in asked} onCheckedChange={v => flip(s.key, s.say, v)} aria-label={`Ask you first: ${s.say}`} />
                </div>
              )
            })}
          </div>
          <p className="pt-2 text-xs text-muted-foreground">On: it asks you in Needs you each time. Off: it does it on its own. A call to your own API asks first unless you mark it your own service.</p>
        </section>}
      </div>
      <div className="flex min-w-0 flex-col gap-6">
        {!!a.versions.length && <section>
          <div className="mb-1 flex items-baseline justify-between gap-2"><h3 className="text-sm font-medium">Versions</h3><span className="text-xs text-muted-foreground">Undo works on the latest</span></div>
          <div className="divide-y border-y">{a.versions.map(v => <div key={v.n} className="py-2.5"><VersionLine agent={a} v={v} plain /><VersionChanges a={a} v={v} compact /></div>)}</div>
        </section>}
        <details className="group rounded-xl border px-4 py-3">
          <summary className="flex cursor-pointer list-none items-center justify-between text-sm">Its full instructions<ChevronDown className="size-4 text-muted-foreground transition-transform group-open:rotate-180" /></summary>
          <p className="mt-3 text-sm leading-relaxed whitespace-pre-wrap">{a.instructions || a.job}</p>
        </details>
        {together && <p className="text-sm text-muted-foreground">{together}</p>}
        <div className="flex flex-wrap gap-2">
          {live && <Button variant="outline" onClick={() => act("pause", { paused: true }, "Paused")}><Pause />Pause</Button>}
          {paused && !a.draft && <Button variant="outline" onClick={() => act("pause", { paused: false }, "Running again.")}><Play />Resume</Button>}
          <DangerButton onClick={() => setDel(true)}><Trash2 />Delete {a.name}</DangerButton>
        </div>
        <Dialog open={del} onOpenChange={setDel}>
          <DialogContent>
            <DialogHeader><DialogTitle>Delete {a.name}?</DialogTitle><DialogDescription>It stops for good. Activity keeps what it did.{together && <span className="mt-2 block">{together}</span>}</DialogDescription></DialogHeader>
            <DialogFooter><DialogClose asChild><Button variant="outline">Keep it</Button></DialogClose><Button variant="destructive" onClick={async () => { if (await act("delete", {}, `${a.name} is deleted.`)) go("/agents") }}>Delete</Button></DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </div>
  )
}
