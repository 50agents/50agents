// App plan (owned by Apps): the blueprint ("It's the blueprint, after all"). In the chat, a short card:
// "Blueprint", what the app is and how it works in 2 or 3 lines, then Captain's line and Build it right under it. On
// desktop the Canvas right of the chat is the blueprint, sketched and scanning, light on detail; Build it shows its
// progress (the app, then each crew member), and only a live app is drawn as the app. Build is the person's tap to our
// server, never Captain's.
import { useState } from "react"
import { Check, Plus, Square } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Face } from "@/face"
import { api, refresh, useApi } from "@/lib/api"
import { go } from "@/lib/router"
import { cn } from "@/lib/utils"
import { useIsMobile } from "@/hooks/use-mobile"
import { stagesOf, viewWords, type AppSpec } from "@/features/apps/spec"
import { BlockSafe, NumberValue, PartView } from "@/features/apps/parts"
import { AppLogo, CrewPlan, planFace } from "@/features/apps/crew-view"
import { BlueprintTag, Bars, Progress, Sketch } from "@/features/apps/blueprint"
import { BuilderFace } from "@/features/apps/hat"
import { announceBuilt, markBuilding } from "@/features/chief/start"
import { useShownBeside } from "../../beside"
import { goesShort } from "../../short"
import type { WidgetCanvas, WidgetView } from "../../types"

export type Draft = { id: string; name: string; /** the build's one line: what was read, checks fixed, credits (open plans only) */ line?: string | null; nameProblem?: string | null; job: string; ask: string; spec: AppSpec; status: "open" | "built" | "dropped"; /** Try it first on the crew (apps-1e): one line per member, counted from records, and at most one plain question */ trial?: AppTrial | null; /** its crew is still being made: Stop is possible */ building?: boolean; /** apps-1j: per member, the apps it will use and their state (open plans only) */ crewApps?: CrewApps | null; app: { id: string; name: string; face: string; counts: Record<string, number> } | null
  file: { name: string; rows: number } | null; import: { id: string; status: string; ready: number } | null }
export type CrewApps = { key: string; name: string; apps: { slug: string; name: string; access: "works" | "limited" | "missing"; link?: number; account?: string; owner?: string | null; you?: boolean; may?: boolean }[] }[]
/** What Build it gives (apps-1j): exactly the connections this card shows as connected for other agents only and that this person
 *  may give (its own person, an Owner or Admin), as "member:slug:link". */
const grantOf = (d: Draft) => (d.crewApps ?? []).flatMap(m => m.apps.filter(x => x.access === "limited" && x.may && x.link != null).map(x => `${m.key}:${x.slug}:${x.link}`))
/** Whose it is, in words: "your Gmail" only when the person looking connected it, else "Asha's Gmail", else the account. */
const whose = (x: CrewApps[number]["apps"][number]) => x.you ? `your ${x.name}` : x.owner ? `${x.owner}'s ${x.name}` : `the ${x.name}${x.account ? ` ${x.account}` : ""}`
/** One plain line per app a member will use: works, connected for other agents only (Build it gives access), or not connected. */
function AppLines({ crew }: { crew: CrewApps }) {
  const lines = crew.flatMap(m => m.apps.map(x => ({ key: `${m.key}:${x.slug}`, warn: x.access !== "works", text: x.access === "works" ? `${m.name} will use ${x.name}.`
    : x.access === "limited" ? (x.may ? `${m.name} will use ${whose(x)} (connected for other agents only: Build it gives ${m.name} access).`
      : `${m.name} will use ${whose(x)}, which is connected for other agents only: ${x.owner ?? "the person who connected it"} or an Owner or Admin can give ${m.name} access.`)
    : `${m.name} will use ${x.name}, which is not connected yet: you connect it when ${m.name} is made.` })))
  if (!lines.length) return null
  return <div className="flex flex-col gap-0.5">{lines.map(l => <p key={l.key} className={l.warn ? "text-foreground" : "text-muted-foreground"}>{l.text}</p>)}</div>
}
export type AppTrial = { state: "running" | "done"; members: { key: string; name: string; state: "tried" | "failed" | "shown" | "not tried"; line: string; why?: string }[]; ask?: string }
type Built = { crew: { key: string; agent: string | null }[] }
/** Where the first step after Build goes: the file to check, or a first item to add. */
const next = (d: Draft) => d.import?.status === "open" ? { to: `/agents/${d.app!.id}/data?import=${d.import.id}`, label: `Check your file: ${d.import.ready.toLocaleString()} ${d.import.ready === 1 ? d.spec.lists[0].one.toLowerCase() : d.spec.lists[0].name.toLowerCase()}` }
  : { to: `/agents/${d.app!.id}?add=1`, label: Object.values(d.app?.counts ?? {}).some(n => n > 0) ? `Add ${d.spec.lists[0].one.toLowerCase()}` : `Add your first ${d.spec.lists[0].one.toLowerCase()}` }
export const useDraft = (id: string) => useApi<Draft>(`apps/drafts/${id}`, { every: 3000 })
const useBuilt = (d: Draft | undefined) => useApi<Built>(`apps/${d?.app?.id}`, { enabled: !!d?.app, every: 2000 })

function useBuild(d: Draft | undefined) {
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null)
  return { busy, problem, build: async (name?: string) => {
    if (!d) return
    setBusy(true); setProblem(null)
    // the chat says it is built and, in a whole solution, goes on to the next piece (Captain step 5)
    markBuilding(d.id)
    try { const r = await api<{ app: string }>(`apps/drafts/${d.id}/build`, { body: { name: name ?? d.name, grant: grantOf(d) } }); await refresh(`apps/drafts/${d.id}`, "agents"); announceBuilt(d.id, { name: name ?? d.name, path: `/agents/${r.app}` }) }
    catch (err) { const m = (err as Error).message; if (/name/i.test(m)) setProblem(m); else toast.error(m) }
    setBusy(false)
  }, stop: async () => { // Stop during Build it: the app and its crew go, the plan is open again
    if (!d) return
    setBusy(true)
    try { await api(`apps/drafts/${d.id}/stop`, { body: {} }); await refresh(`apps/drafts/${d.id}`, "agents") } catch (err) { toast.error((err as Error).message) }
    setBusy(false)
  } }
}

/** Try it first (apps-1e): each AI agent does its first duty once on sample records with every change held. The person's tap only. */
async function tryIt(id: string) {
  try { await api(`apps/drafts/${id}/trial`, { body: {} }); await refresh(`apps/drafts/${id}`) } catch (err) { toast.error((err as Error).message) }
}
/** What the trial found, member by member (their words, from records only), and the one question when one did not pass. */
function TrialLines({ t }: { t: AppTrial }) {
  return (
    <div className="flex flex-col gap-1.5 rounded-lg bg-muted/50 px-3 py-2.5 text-sm" aria-live="polite">
      <p className="text-xs font-medium text-muted-foreground">{t.state === "running" ? "Trying it first: nothing is added, changed or sent" : "Tried it first: nothing was added, changed or sent"}</p>
      {t.members.map(m => <p key={m.key} className={m.state === "failed" ? "text-warning" : m.state === "tried" ? "" : "text-muted-foreground"}>{m.line}{m.state === "failed" && m.why ? ` Did not work: ${m.why}.` : ""}</p>)}
      {t.state === "done" && t.ask && <p className="font-medium">{t.ask}</p>}
    </div>
  )
}

/** Its name, the person's to give or keep: never "New app", never another app's. */
function NameBox({ d, value, onChange, problem }: { d: Draft; value: string; onChange: (v: string) => void; problem: string | null }) {
  const shown = problem ?? (value.trim() === d.name ? d.nameProblem : null) ?? null
  return (
    <div className="flex flex-col gap-1">
      <Input value={value} onChange={e => onChange(e.target.value)} placeholder="Name it" aria-label="The app's name" maxLength={40} aria-invalid={!!shown} />
      {shown && <p className="text-xs text-destructive">{shown}</p>}
    </div>
  )
}


/** What the app is and how it works, in 2 or 3 short lines ("a concise summary in the card of what the
 *  application is and how it's going to work"): its job, how its items move, who works it and how. */
function summary(d: Draft): string[] {
  const l = d.spec.lists[0], st = stagesOf(d.spec, l)?.options
  const lower = (x: string) => x.charAt(0).toLowerCase() + x.slice(1)
  const how = st?.length ? `Each ${l.one.toLowerCase()} moves from ${st[0]} to ${st.at(-1)}${d.file ? `, starting with the ${d.file.rows.toLocaleString()} in ${d.file.name}` : ""}.` : d.file ? `It starts with the ${d.file.rows.toLocaleString()} rows in ${d.file.name}.` : ""
  const crew = (d.spec.crew ?? []).map(m => `${m.name} ${m.duties.slice(0, 2).map(x => lower(x.title)).join(" and ")}`)
  return [d.job, [how, crew.length ? `${crew.join("; ")}.` : ""].filter(Boolean).join(" ")].filter(Boolean)
}

/** The live card's line when no crew is on it: what the records are now (P178a), "Empty for now." only while there are none. */
const kept_ = (d: Draft) => {
  const n = Object.values(d.app?.counts ?? {}).reduce((t, x) => t + x, 0), l = d.spec.lists[0]
  if (!n) return "Empty for now."
  return `${n.toLocaleString()} ${(n === 1 ? l?.one : l?.name)?.toLowerCase() ?? (n === 1 ? "record" : "records")} so far.`
}

const View: WidgetView<{ id: string }> = ({ props, act }) => {
  const q = useDraft(props.id), d = q.data, phone = useIsMobile()
  // X2b: while this blueprint is open in the panel beside Captain's chat, the card says it in a line (Captain's chat sets it)
  const short = useShownBeside("app_plan", props.id)
  const { busy, build, stop, problem } = useBuild(d)
  const [name, setName] = useState<string | null>(null)
  const [changing, setChanging] = useState(false), [words, setWords] = useState(""), [working, setWorking] = useState(false), [kept, setKept] = useState<string | null>(null)
  // "Change something" before Build it (1d-2 item 5): their words change the plan as a new version; if the change does not fit, it says so and the plan stays
  const change = async () => {
    if (!d || !words.trim()) return
    setWorking(true); setKept(null)
    try {
      const r = await api<{ ok: boolean; said?: string }>(`apps/drafts/${d.id}/change`, { body: { words } })
      if (r.ok) { setWords(""); setChanging(false); await refresh("apps/builds", "apps/drafts") } else setKept(r.said ?? "That did not work. The plan is as it was.")
    } catch (err) { setKept((err as Error).message) }
    setWorking(false)
  }
  if (!d) return <Card size="sm"><CardContent className="text-sm text-muted-foreground">{q.isError ? "This plan could not be loaded." : "Loading the plan…"}</CardContent></Card>
  const l = d.spec.lists[0], crew = d.spec.crew ?? []
  // short hides only the second summary line and the build's line (words, nothing to answer): the name box, Try it first's
  // question, Build it and Change something always stay (P144's rule, `goesShort`)
  const brief = goesShort({ beside: short, open: d.status === "open", building: !!d.building, holdsAsk: false })
  if (d.app) return (
    <Card size="sm">
      <CardHeader><div className="flex items-center gap-3"><AppLogo crew={d.spec.crew ?? []} size={26} fallback={<Face m={{ id: d.app.face, name: d.name, kind: "ai" }} size={32} mood={d.building ? "busy" : "happy"} />} /><div className="min-w-0"><CardTitle>{d.building ? `Building ${d.name}` : `${d.name} is live`}</CardTitle><CardDescription>{d.import?.status === "open" ? `${d.file?.name} waits for you to check.` : crew.length ? `${crew.map(m => m.name).join(", ")} are on it.` : kept_(d)}</CardDescription></div></div></CardHeader>
      {d.building ? <CardFooter className="flex-wrap items-center gap-2">
        <Button variant="outline" disabled={busy} onClick={stop}><Square className="fill-current" />Stop</Button>
        <span className="text-xs text-muted-foreground">Nothing stays half-built: the plan comes back to change and build again.</span>
      </CardFooter> : <CardFooter className="flex-wrap gap-2">
        <Button onClick={() => go(next(d).to)}><Plus />{next(d).label}</Button>
        <Button variant="outline" onClick={() => go(`/agents/${d.app!.id}`)}>Open {d.name}</Button>
      </CardFooter>}
    </Card>
  )
  return (
    <Card size="sm">
      <CardHeader>
        <div className="flex items-center gap-3">
          <AppLogo crew={d.spec.crew ?? []} size={26} fallback={<Face m={{ id: "sorter", name: d.name, kind: "ai" }} size={32} />} />
          <div className="min-w-0 flex-1"><CardTitle className="flex flex-wrap items-center gap-2">{d.name}{d.status === "open" && <BlueprintTag />}</CardTitle></div>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-1.5 text-sm">
        {(brief ? summary(d).slice(0, 1) : summary(d)).map((line, i) => <p key={i} className={i ? "text-muted-foreground" : ""}>{line}</p>)}
        {brief && <p className="text-muted-foreground">The full plan is open on the right.</p>}
        {!brief && d.status === "open" && d.line && <p className="text-muted-foreground">{d.line}</p>}
        {d.status === "open" && d.crewApps && <AppLines crew={d.crewApps} />}
        {phone && !!crew.length && d.status === "open" && <p className="text-muted-foreground">{crew.map(m => m.name).join(" and ")} {crew.length > 1 ? "are" : "is"} made when you build it.</p>}
      </CardContent>
      {d.status === "open" ? <CardFooter className="flex flex-col items-stretch gap-3">
        <NameBox d={d} value={name ?? (/^new app$/i.test(d.name) ? "" : d.name)} onChange={setName} problem={problem} />
        <p className="flex items-center gap-2 text-sm"><BuilderFace size={22} />Tap Build it to make it real.</p>
        {d.trial && <TrialLines t={d.trial} />}
        {changing && (
          <div className="flex flex-col gap-2">
            <Textarea value={words} onChange={e => setWords(e.target.value)} rows={2} maxLength={1000} placeholder="Say what to change, in your own words" aria-label="What to change" disabled={working} />
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" disabled={working || !words.trim()} onClick={change}>{working ? "Changing…" : "Change it"}</Button>
              <Button size="sm" variant="ghost" disabled={working} onClick={() => { setChanging(false); setKept(null) }}>Not now</Button>
            </div>
            {kept && <p className="text-xs text-warning">{kept}</p>}
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <Button disabled={busy || !(name ?? d.name).trim()} onClick={() => build(name ?? undefined)}>{busy ? "Building…" : "Build it"}</Button>
          {crew.some(m => m.kind === "agent") && <Button variant="outline" disabled={busy || d.trial?.state === "running"} onClick={() => tryIt(d.id)}>{d.trial?.state === "running" ? "Trying it…" : d.trial ? "Try it again" : "Try it first"}</Button>}
          <Button variant="ghost" aria-expanded={changing} onClick={() => setChanging(c => !c)}>Change something</Button>
          {phone && location.pathname !== `/apps/plans/${d.id}` && <Button variant="ghost" onClick={() => go(`/apps/plans/${d.id}`)}>See it</Button>}
        </div>
      </CardFooter> : d.status === "dropped" && <CardFooter className="text-muted-foreground">Replaced by a newer plan.</CardFooter>}
    </Card>
  )
}
export default View

/** The blueprint, before Build it: sketched and scanning, light on detail (the views by name, who works it, what each
 *  item holds), so it never looks finished. */
function Blueprint({ d }: { d: Draft }) {
  const spec = d.spec, l = spec.lists[0], st = stagesOf(spec, l)?.options ?? [], crew = spec.crew ?? []
  return (
    <div className="flex flex-col gap-4">
      <Sketch>
        <h3 className="mb-3 text-xs font-medium tracking-wide text-muted-foreground uppercase">{d.name} itself</h3>
        <div className="mb-3 flex flex-wrap gap-1.5">{spec.screens.map(s => <span key={s.key} className="rounded-full border border-dashed px-3 py-1 text-sm text-muted-foreground">{s.name}</span>)}</div>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(7rem,1fr))] gap-2">{(st.length ? st : ["", "", ""]).slice(0, 5).map((o, i) => (
          <div key={i} className="flex flex-col gap-2 rounded-lg border border-dashed p-2.5">{o && <p className="truncate text-xs text-muted-foreground">{o}</p>}<div className="h-8 rounded-md bg-muted-foreground/10" /><div className="h-8 rounded-md bg-muted-foreground/10" /></div>
        ))}</div>
      </Sketch>
      {!!crew.length && <Sketch delay={300}>
        <h3 className="mb-3 text-xs font-medium tracking-wide text-muted-foreground uppercase">Who works it</h3>
        <div className="grid gap-3 md:grid-cols-2">{crew.map(m => (
          <div key={m.key} className="flex items-center gap-3 opacity-60 grayscale"><Face m={planFace(m)} size={30} mood="sleep" /><div className="min-w-0 flex-1"><p className="text-sm font-medium">{m.name}</p><p className="truncate text-xs text-muted-foreground">{m.duties.map(x => x.title.charAt(0).toLowerCase() + x.title.slice(1)).join(", ")}</p></div></div>
        ))}</div>
      </Sketch>}
      <Sketch delay={600}>
        <h3 className="mb-3 text-xs font-medium tracking-wide text-muted-foreground uppercase">Each {l.one.toLowerCase()}</h3>
        <div className="flex flex-wrap gap-1.5">{l.fields.slice(0, 8).map(f => <span key={f.key} className="rounded-md border border-dashed px-2 py-0.5 text-xs text-muted-foreground">{f.label}</span>)}</div>
        <div className="mt-3"><Bars widths={[55, 35]} /></div>
      </Sketch>
    </div>
  )
}

/** Desktop, right of the chat: the blueprint, then the build's progress, then the app itself once it's live. */
export const Canvas: WidgetCanvas<{ id: string }> = ({ props }) => {
  const d = useDraft(props.id).data
  const built = useBuilt(d).data
  const { busy, build } = useBuild(d)
  const [view, setView] = useState(0)
  if (!d) return null
  const spec = d.spec, l = spec.lists[0], sc = spec.screens[Math.min(view, spec.screens.length - 1)], crew = spec.crew ?? []
  const made = (key: string) => !!built?.crew.find(c => c.key === key)?.agent
  const doneSteps = (d.app ? 1 : 0) + crew.filter(m => made(m.key)).length, steps = 1 + crew.length
  const live = !!d.app && doneSteps >= steps, building = !live && (!!d.app || busy)
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 py-2">
      <div className="flex flex-wrap items-center gap-3">
        <AppLogo crew={d.spec.crew ?? []} size={36} fallback={<Face m={{ id: d.app?.face ?? "sorter", name: d.name, kind: "ai" }} size={44} mood={live ? "happy" : building ? "busy" : ""} />} />
        <div className="min-w-[9rem] flex-1">
          <h2 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight">{d.name}{!live && !building && d.status === "open" && <BlueprintTag />}</h2>
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground"><span className={cn("size-2 rounded-full", live ? "bg-success" : building ? "bg-info" : "bg-muted-foreground/40")} />
            {d.status === "dropped" ? "Replaced" : live ? "Live" : building ? "Building" : "Not built yet"}</p>
        </div>
        {live && <Button onClick={() => go(next(d).to)}><Plus />{next(d).label}</Button>}
      </div>

      {building && <div className="rounded-2xl border border-info/40 bg-info/10 p-4"><Progress done={doneSteps} total={steps} label={!d.app ? `Making ${d.name}` : `Waking the crew: ${crew.filter(m => !made(m.key)).map(m => m.name).join(", ")}`} /></div>}

      {!live ? <Blueprint d={d} /> : <>
        <section className="flex flex-col gap-3 rounded-2xl border bg-background p-4 animate-in fade-in">
          <h3 className="flex items-center gap-2 text-xs font-medium tracking-wide text-muted-foreground uppercase"><Check className="size-3.5 text-success" />{d.name} itself</h3>
          {!!spec.overview.length && <div className="grid grid-cols-[repeat(auto-fit,minmax(6rem,1fr))] gap-2">
            {spec.overview.map(n => <div key={n.label} className="min-w-0 rounded-lg border bg-background px-3 py-2"><p className="text-xs text-muted-foreground">{n.label}</p><p className="text-lg font-semibold tabular-nums"><NumberValue spec={spec} n={n} recs={[]} /></p></div>)}
          </div>}
          <nav className="flex flex-wrap gap-1.5" aria-label="Where you work it">
            {spec.screens.map((s, i) => <button key={s.key} onClick={() => setView(i)} title={viewWords(spec, s)} className={cn("rounded-full border px-3 py-1 text-sm", s === sc ? "border-foreground bg-foreground text-background" : "bg-background text-muted-foreground hover:text-foreground")}>{s.name}</button>)}
          </nav>
          <div className="pointer-events-none">{sc.parts.filter(p => p.type !== "numbers").map((p, i) => <BlockSafe key={i}><PartView app="" spec={spec} part={p} recs={[]} onOpen={() => {}} preview /></BlockSafe>)}</div>
        </section>
        {!!crew.length && <section className="flex flex-col gap-3 rounded-2xl border bg-background p-4 animate-in fade-in">
          <h3 className="flex items-center gap-2 text-xs font-medium tracking-wide text-muted-foreground uppercase"><Check className="size-3.5 text-success" />Crew</h3>
          <CrewPlan spec={spec} />
        </section>}
        <p className="text-sm text-muted-foreground">Each {l.one.toLowerCase()} keeps {l.fields.slice(0, 5).map(f => f.label.toLowerCase()).join(", ")}.</p>
      </>}
    </div>
  )
}
