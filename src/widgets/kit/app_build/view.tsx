// App build (owned by Apps): build mode for an app (product/07). In the chat, the build card: Chief in his hard hat, what
// is known (and from where), the open questions as taps with "use the usual", then the plan with Build it. On desktop
// its Canvas, beside the chat, grows as facts are confirmed: a part shows only once the fact behind it is (code maps
// each answer to its parts: instant, no guessing); once planned it is the app itself, then it goes live in place.
import { useEffect, useState } from "react"
import { Check, Loader2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader } from "@/components/ui/card"
import { api, refresh, useApi } from "@/lib/api"
import { cn } from "@/lib/utils"
import { BuilderFace } from "@/features/apps/hat"
import { CrewPlan } from "@/features/apps/crew-view"
import { tintOf } from "@/features/apps/tints"
import { BlueprintTag, Sketch } from "@/features/apps/blueprint"
import { Widget } from "@/widgets/Widget"
import { normCrew, stagesOf, viewWords, type AppSpec } from "@/features/apps/spec"
import { lines, stepsOf, type Fact, type Need, type PickAsk, type Picks } from "@/features/apps/build"
import { OptionPick } from "@/features/automations/setup"
import type { Slot } from "@/features/apps/recipes"
import PlanView, { Canvas as PlanCanvas } from "../app_plan/view"
import { openState, OPEN_WORDS } from "./open-state"
import type { WidgetBuild, WidgetCanvas, WidgetView } from "../../types"

type Build = { id: string; name: string; ask: string; facts: Fact[]; draft: string | null; status: "understanding" | "planned" | "built" | "left"; note: string | null
  planning: boolean; failed?: boolean; making: boolean; open: Slot[]; connect: string[]; existing?: { id: string; name: string; kind: "app" | "agent" }[]; sources?: Need[]; skipped?: string[]; shown: string[]; recipe: { key: string; name: string; hint: string; spec: AppSpec; slots: Slot[] } | null; changes: { what: string; because: string }[]; line?: string | null; asks?: PickAsk[]; picks?: Record<string, Picks> }
const useBuild_ = (id: string) => useApi<Build>(`apps/builds/${id}`, { every: 2500 })
const where = (f: Fact) => (f.from === "you" ? "you said" : f.from === "evidence" ? `from ${f.source ?? "your apps"}` : "the usual")

function Facts({ b, small }: { b: Build; small?: boolean }) {
  const ls = lines({ ask: b.ask, facts: b.facts, recipe: b.recipe?.key ?? null }) // the ask once, then one line per answered field; a fact with no field is not listed
  if (!ls.length) return null
  return (
    <ul className={cn("flex flex-col gap-1.5", small ? "text-sm" : "text-sm")}>
      {ls.map(x => <li key={x.key} className="flex gap-2 animate-in fade-in"><Check className="mt-0.5 size-4 shrink-0 text-success" /><span>{x.key === "for" ? x.value : <><span className="font-medium">{x.label}</span>: {x.value}</>} <span className="text-muted-foreground">· {x.from === "you" ? "you said" : x.from === "evidence" ? "from your apps" : "the usual"}</span></span></li>)}
    </ul>
  )
}

/** The open questions as taps. A tap answers the build at once; its words go in the chat's ledger for Captain's next turn,
 *  never a Captain turn of their own (ticket a, 27 Nov: each was about 18.5 credits, and the card polls its own next step). */
function Questions({ b, act }: { b: Build; act: (a: string, p?: unknown) => void }) {
  const [busy, setBusy] = useState(false)
  const answer = async (body: unknown, said: string) => {
    setBusy(true)
    try { await api(`apps/builds/${b.id}`, { body }); await refresh(`apps/builds/${b.id}`); act("note", said) } catch (err) { toast.error((err as Error).message) }
    setBusy(false)
  }
  // Something else is said in words: nothing is filled, Captain is told and takes their words as the answer
  const inWords = (q: Slot) => act("choose", `${q.q.replace(/\?$/, "")}: something else, let me say it in words`)
  return (
    <div className="flex flex-col gap-3">
      {b.open.map(q => (
        <div key={q.key} className="flex flex-col gap-1.5">
          <p className="text-sm font-medium">{q.q}</p>
          <div className="flex flex-wrap gap-1.5">{[q.usual, ...q.choices.filter(c => c !== q.usual)].map(c => <Button key={c} size="sm" variant={c === q.usual ? "default" : "outline"} disabled={busy} onClick={() => (c === "Something else" && q.key !== "what" ? inWords(q) : answer({ answers: { [q.key]: c } }, `${q.q.replace(/\?$/, "")}: ${c}`))}>{c}</Button>)}
            <Button size="sm" variant="ghost" className="text-muted-foreground" disabled={busy} onClick={() => answer({ pass: [q.key] }, `${q.q.replace(/\?$/, "")}: skipped, use ${q.usual}`)}>Skip</Button></div>
        </div>
      ))}
      {b.open.length > 1 && <Button size="sm" variant="ghost" className="self-start" disabled={busy} onClick={() => answer({ usual: true }, `Use these: ${b.open.map(q => q.usual).join(", ")}`)}>Use the first of each</Button>}
    </div>
  )
}

/** Before the blueprint ("complete the requirements of the application first"): every place its items come
 *  from, and how each comes in; an app not connected is connected here first, or skipped for now. */
function Needs({ b, act }: { b: Build; act: (a: string, p?: unknown) => void }) {
  const [busy, setBusy] = useState(false)
  if (!b.sources) return <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />Checking what {b.name} needs…</p>
  if (!b.sources.length) return null
  const skip = async () => { setBusy(true); try { await api(`apps/builds/${b.id}`, { body: { skip: b.sources!.filter(x => x.app && b.connect.includes(x.app.name)).map(x => x.name) } }); await refresh(`apps/builds/${b.id}`) } catch (err) { toast.error((err as Error).message) } setBusy(false) }
  return (
    <div className="flex flex-col gap-2.5">
      <p className="text-sm font-medium">{b.connect.length ? "Connect first" : "Where they come from"}</p>
      <ul className="flex flex-col gap-1.5 text-sm">{b.sources.map(x => {
        const waiting = !!x.app && b.connect.includes(x.app.name), skipped = (b.skipped ?? []).includes(x.name)
        return <li key={x.name} className="flex gap-2">{waiting ? <span className="mt-1.5 size-2 shrink-0 rounded-full bg-warning" /> : <Check className="mt-0.5 size-4 shrink-0 text-success" />}
          <span><span className="font-medium">{x.name}</span><span className="text-muted-foreground"> · {skipped ? "skipped for now: add these by hand" : waiting ? "connect it first" : x.how}</span></span></li>
      })}</ul>
      {b.connect.map(app => <Widget key={app} spec={{ type: "connect", props: { app, why: `so ${b.name} takes in what comes from it` } }} act={act} />)}
      {b.connect.length > 0 && <Button size="sm" variant="ghost" className="self-start" disabled={busy} onClick={skip}>Skip for now</Button>}
    </div>
  )
}

/** Build on what exists first: an app or agent they already have, before a new one. */
function Existing({ b, act }: { b: Build; act: (a: string, p?: unknown) => void }) {
  const [busy, setBusy] = useState(false)
  const go = async (body: unknown, said?: string) => { setBusy(true); try { await api(`apps/builds/${b.id}${said ? "/leave" : ""}`, { body }); await refresh(`apps/builds/${b.id}`); if (said) act("choose", said) } catch (err) { toast.error((err as Error).message) } setBusy(false) }
  const x = b.existing![0]
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm font-medium">You already have {x.name}</p>
      <div className="flex flex-wrap gap-1.5">
        <Button size="sm" disabled={busy} onClick={() => go({}, `Add this to my ${x.name} ${x.kind} instead: ${b.ask}`)}>Add to {x.name}</Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => go({ fresh: true })}>Make a new one</Button>
      </div>
    </div>
  )
}

/** A connected source whose read needs a sheet, tab or channel picked first (1d-2 item 6): one more question on the card, asked with the set-up
 *  picker automations uses, from their own account. The plan waits for it, so it sees their real columns. Each pick is kept; the last one
 *  starts the plan, which reads 5 rows with it. "Skip for now" lets the plan go ahead without reading it. */
function PickReads({ b }: { b: Build }) {
  const [busy, setBusy] = useState<string | null>(null)
  if (!b.asks?.length) return null
  const send = async (body: unknown, who: string) => {
    setBusy(who)
    try { await api(`apps/builds/${b.id}${"skipPick" in (body as object) ? "" : "/pick"}`, { body }); await refresh("apps/builds", "apps/drafts") } catch (err) { toast.error((err as Error).message) }
    setBusy(null)
  }
  return (
    <div className="flex flex-col gap-3">
      {b.asks.map(ask => {
        const values = b.picks?.[ask.app]?.action === ask.action ? b.picks[ask.app].values : {}, chosen = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v.value]))
        return (
          <div key={ask.source} className="flex flex-col gap-2">
            <p className="text-sm font-medium">Which {ask.fields.map(f => f.label.toLowerCase()).join(" and ")} should I read for {ask.source}?</p>
            {ask.fields.map(f => (
              <div key={f.key} className="flex flex-col gap-1">
                <span className="text-xs text-muted-foreground">{f.label}</span>
                {f.needs.every(k => !ask.fields.some(x => x.key === k) || values[k]) ? <OptionPick key={`${f.key}-${JSON.stringify(f.needs.map(k => chosen[k]))}`} app={ask.app} action={ask.action} field={f} chosen={chosen} now={values[f.key]} onPick={a => send({ source: ask.source, field: f.key, value: a ? a.value : null, label: a?.label }, ask.source)} />
                  : <p className="text-xs text-muted-foreground">Pick {f.needs.filter(k => !values[k]).map(k => ask.fields.find(x => x.key === k)?.label.toLowerCase() ?? k).join(" and ")} first.</p>}
              </div>
            ))}
            {busy === ask.source && <p className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="size-3.5 animate-spin" />Saving your pick</p>}
            <Button size="sm" variant="ghost" className="self-start text-muted-foreground" disabled={!!busy} onClick={() => send({ skipPick: [ask.source] }, ask.source)}>Skip for now</Button>
          </div>
        )
      })}
    </div>
  )
}

/** Before the build loads: never "Opening build mode…" for good. A deleted or rebuilt build says so; a fetch that does not answer
 *  (offline, asleep, slow) says it is taking a while, with Try again. */
function Opening({ q }: { q: { isError: boolean; error: unknown; isPaused: boolean; refetch: () => unknown } }) {
  const [waited, setWaited] = useState(0)
  useEffect(() => { const t = setInterval(() => setWaited(w => w + 1000), 1000); return () => clearInterval(t) }, [])
  const st = openState(q, waited)
  return (
    <Card size="sm"><CardContent className="flex flex-col items-start gap-2 text-sm text-muted-foreground">
      <p>{OPEN_WORDS[st]}</p>
      {(st === "slow" || st === "failed") && <Button variant="outline" size="sm" onClick={() => void q.refetch()}>Try again</Button>}
    </CardContent></Card>
  )
}

const View: WidgetView<{ id: string }> = ({ props, act }) => {
  const q = useBuild_(props.id), b = q.data
  const [retrying, setRetrying] = useState(false)
  const tryAgain = async () => { setRetrying(true); try { await api(`apps/builds/${props.id}`, { body: { retry: true } }); await refresh(`apps/builds/${props.id}`) } catch (err) { toast.error((err as Error).message) } setRetrying(false) }
  if (!b) return <Opening q={q} />
  if (b.draft && !b.planning) return <div className="flex flex-col gap-2">{b.note && <p className="text-sm text-warning">{b.note}</p>}<PlanView props={{ id: b.draft }} act={act} /></div>
  return (
    <Card size="sm">
      <CardHeader>
        <div className="flex items-center gap-3">
          <BuilderFace size={28} mood={b.planning ? "busy" : ""} />
          <div className="min-w-0 flex-1"><p className="flex flex-wrap items-center gap-2 font-medium">Building {b.name}<BlueprintTag /></p><p className="text-sm text-muted-foreground">{b.status === "left" ? "Paused" : b.planning ? "Putting it together…" : b.open.length ? `${b.open.length} thing${b.open.length > 1 ? "s" : ""} to settle` : b.connect.length ? "Connect first, then the blueprint" : b.asks?.length ? "One pick, then the blueprint" : "Drawing up the blueprint"}</p></div>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Facts b={b} />
        {!b.open.length && b.status === "understanding" && <Needs b={b} act={act} />}
        {!b.open.length && !b.planning && b.status === "understanding" && <PickReads b={b} />}
        {b.recipe && b.status === "understanding" && !b.planning && <p className="text-sm text-muted-foreground">Coming: {b.recipe.hint.charAt(0).toLowerCase() + b.recipe.hint.slice(1)}</p>}
        {b.status === "left" ? <Button variant="outline" className="self-start" onClick={async () => { await api(`apps/builds/${b.id}`, { body: {} }); await refresh(`apps/builds/${b.id}`) }}>Pick it up again</Button>
          : b.planning ? <p className="flex items-center gap-2 font-medium text-info"><Loader2 className="size-5 animate-spin" />Drawing up the blueprint</p>
          : b.existing?.length ? <Existing b={b} act={act} /> : <Questions b={b} act={act} />}
        {b.note && <p className="text-sm text-warning">{b.note}</p>}
        {b.failed && <Button variant="outline" size="sm" className="self-start" disabled={retrying} onClick={tryAgain}>Try again</Button>}
        {b.status === "understanding" && <Button variant="ghost" size="sm" className="self-start text-muted-foreground" onClick={async () => { await api(`apps/builds/${b.id}/leave`, { body: {} }); await refresh(`apps/builds/${b.id}`) }}>Leave build mode</Button>}
      </CardContent>
    </Card>
  )
}
export default View

/** A part arriving in the blueprint: sketched, with the scan sweeping across, never looking finished. */
const Part = ({ title, children, delay = 0 }: { title: string; children: React.ReactNode; delay?: number }) => (
  <Sketch delay={delay} className="animate-in fade-in slide-in-from-bottom-2 fill-mode-backwards">
    <h3 className="mb-3 text-xs font-medium tracking-wide text-muted-foreground uppercase">{title}</h3>
    <div className="flex flex-col gap-3">{children}</div>
  </Sketch>
)

/** Before the plan: only what is decided, growing with each answer. */
function Told({ b }: { b: Build }) {
  const ls = lines({ ask: b.ask, facts: b.facts, recipe: b.recipe?.key ?? null }).filter(x => !(b.recipe && x.from !== "you" && (x.key === "record" || x.key === "stages"))) // a recipe draws its own, unless they named theirs
  const steps = stepsOf(ls.find(x => x.key === "stages")?.value ?? "")
  if (!ls.some(x => x.key !== "for")) return null
  return (
    <Part title="What you told me">
      <ul className="flex flex-col gap-1.5 text-sm">{ls.map(x => <li key={x.key} className="animate-in fade-in"><span className="font-medium">{x.label}</span><span className="text-muted-foreground">: {x.value}{x.from === "usual" ? " (the usual)" : ""}</span></li>)}</ul>
      {steps.length > 1 && <div className="flex flex-wrap gap-1.5">{steps.map(o => { const t = tintOf(o, steps); return <span key={o} className="rounded-full border px-2.5 py-0.5 text-xs" style={t ? { background: t.bg, borderColor: t.border } : undefined}>{o}</span> })}</div>}
    </Part>
  )
}

function Growing({ b }: { b: Build }) {
  const r = b.recipe, shown = new Set(b.shown)
  if (!r) return <div className="flex flex-col gap-4"><Told b={b} />{!b.facts.some(f => f.slot) && <Part title="Your app"><p className="text-sm text-muted-foreground">Answer the questions on the left and it takes shape here.</p></Part>}</div>
  const spec = r.spec, l = spec.lists[0], st = stagesOf(spec, l)
  const views = spec.screens.filter(s => shown.has(`view:${s.key}`))
  const crew = normCrew(spec.crew).map(m => ({ ...m, duties: m.duties.filter(d => shown.has(`duty:${d.key}`)) })).filter(m => m.duties.length)
  return (
    <div className="flex flex-col gap-4">
      <Told b={b} />
      <Part title={l.name}>
        {st?.options && <div className="flex flex-wrap gap-1.5">{st.options.map(o => { const t = tintOf(o, st.options!); return <span key={o} className="rounded-full border px-2.5 py-0.5 text-xs" style={t ? { background: t.bg, borderColor: t.border } : undefined}>{o}</span> })}</div>}
        <p className="text-sm text-muted-foreground">Each {l.one.toLowerCase()} keeps {l.fields.slice(0, 5).map(f => f.label.toLowerCase()).join(", ")} and more. The usual stages; change any of it later.</p>
      </Part>
      {(shown.has("numbers") || views.length > 0) && <Part title="Where you work it">
        {shown.has("numbers") && <div className="grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-2">{spec.overview.map(n => <div key={n.label} className="rounded-lg border bg-background px-3 py-2 animate-in fade-in"><p className="truncate text-xs text-muted-foreground">{n.label}</p><p className="text-lg font-semibold">0</p></div>)}</div>}
        {views.length > 0 && <ul className="flex flex-col gap-1 text-sm">{views.map(v => <li key={v.key} className="animate-in fade-in"><span className="font-medium">{v.name}</span><span className="text-muted-foreground">: {viewWords(spec, v).charAt(0).toLowerCase() + viewWords(spec, v).slice(1)}</span></li>)}</ul>}
      </Part>}
      {crew.length > 0 && <Part title="Who works it"><CrewPlan spec={{ ...spec, crew }} dormant /></Part>}
    </div>
  )
}

/** Beside the chat: build mode. Growing from facts, then the plan (the app itself), then live in place. */
export const Canvas: WidgetCanvas<{ id: string }> = ({ props }) => {
  const b = useBuild_(props.id).data
  if (!b) return null
  // the right side is only the building: the name, then what is taking shape
  const header = <h2 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight">{b.name}<BlueprintTag /></h2>
  if (b.draft && !b.planning) return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-4">
      <PlanCanvas props={{ id: b.draft }} />
    </div>
  )
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 py-2">
      {header}
      {b.planning && <Drawing />}
      {b.connect?.length ? <Part title="First, connect"><p className="text-sm">{b.connect.join(" and ")}</p></Part> : <Growing b={b} />}
    </div>
  )
}

/** The blueprint being drawn: prominent, so it never looks stalled (the loading "a little bit more prominent"). */
const Drawing = () => (
  <div className="flex items-center gap-3 rounded-2xl border border-info/40 bg-info/10 px-4 py-3 text-info">
    <Loader2 className="size-5 animate-spin" /><span className="font-medium">Drawing up the blueprint</span>
  </div>
)

/** Chief's build mode (D201; `WidgetBuild`): on while the app is being understood, planned, or its crew made; off once it
 *  is live, when the person left build mode, and until the session has loaded (an old chat never flashes). */
export const useBuild: WidgetBuild<{ id: string }> = ({ id }) => {
  const b = useBuild_(id).data
  return !!b && (b.status === "understanding" || b.status === "planned" || (b.status === "built" && b.making))
}
