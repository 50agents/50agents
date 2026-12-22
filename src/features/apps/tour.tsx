// The walkthrough (/apps/tour: "show me how it is going to happen ... with a next button"): the whole way from
// asking Chief to a working app, step by step, on the real parts. Chief's lines are scripted here (a local run can't
// reach Chief's tools); everything else is the real thing: the plan (draft by the small model), Build, the app page,
// bringing a file in, the crew's tools (called the way viaSocket calls them), the review, and a change by chat.
import { useEffect, useRef, useState, type ReactNode } from "react"
import { ArrowLeft, ArrowRight, FileSpreadsheet, RotateCcw } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Face, LEAD } from "@/face"
import { api, refresh, useApi } from "@/lib/api"
import { go } from "@/lib/router"
import { cn } from "@/lib/utils"
import { useIsMobile } from "@/hooks/use-mobile"
import { CHIEF } from "@/lib/product"
import { Rich } from "@/widgets/Rich"
import { Canvas as BuildCanvas } from "@/widgets/kit/app_build/view"
import { BuilderFace } from "./hat"
import type { AgentFull } from "@/features/agents/parts"
import { AppPage } from "./page"
import { ImportReview, type ImportView } from "./imports"

const ASK = "Track my leads and follow up until they reply"
const SAMPLE = `Full name,E-mail,Phone,Company,Status,Budget (INR),Last touch,Owner
Asha Rao,asha@raointeriors.in,98450 11111,Rao Interiors,Hot,"2,40,000",03/11/2026,me
Vikram Shah,vikram@shahlogistics.in,98450 22222,Shah Logistics,Warm,150000,28/10/2026,me
Meera Iyer,meera@iyerclinics.in,,Iyer Clinics,Cold,,15/10/2026,me
Arjun Mehta,arjun@mehtafoods.in,98450 44444,Mehta Foods,Hot,500000,06/11/2026,me
Neha Kapoor,neha@kapoorlaw.in,98450 55555,Kapoor & Co,New,90000,,me
Asha Rao,asha@raointeriors.in,98450 11111,Rao Interiors,Hot,"2,40,000",03/11/2026,me
Rohan Das,,98450 77777,Das Builders,Warm,300000,01/11/2026,me`

type Msg = { who: "you" | "chief"; text: string; builder?: boolean }
type Ids = { build?: string; draft?: string; app?: string; imp?: ImportView; record?: number }
type Step = { title: string; what: string; chat: Msg[]; panel: "none" | "build" | "app" | "import"; section?: string; building?: boolean }

/** The steps: what you see in the chat, what is on the right, and one line on what is happening. */
function steps(ids: Ids): Step[] {
  const card = ids.build ? `\n\n\`\`\`widget\n{"type": "app_build", "props": {"id": "${ids.build}"}}\n\`\`\`` : ""
  const asked: Msg[] = [{ who: "you", text: ASK }, { who: "chief", builder: true, text: `I'll build that with you. A few quick questions; tap, or say it your way.${card}` }]
  const a1: Msg[] = [...asked, { who: "you", text: "Gmail" }]
  const a3: Msg[] = [...a1, { who: "you", text: "Use the first of each" }]
  const live: Msg[] = [...a3, { who: "chief", text: "Leads is live, with its crew. Got leads already? Drop the file here or in the app." }, { who: "you", text: "📎 leads-export.csv" }]
  return [
    { title: "Start", what: `An empty workspace. You tell ${CHIEF} what you want, in your own words.`, chat: [], panel: "none" },
    { title: "Build mode", what: `${CHIEF} puts on his hard hat. Every question it needs, each with a default to tap; nothing guessed. The right side is only the app taking shape.`, chat: asked, panel: "build" },
    { title: "Your apps first", what: `${CHIEF} asks where your items come from, so the app is built on top of your apps: Gmail. An app you name that isn't connected gets Connect right on the card.`, chat: a1, panel: "build" },
    { title: "The rest, in one tap", what: "Leads from your email, follow-ups after you approve: the defaults, tapped. Nothing is left open, so the blueprint is drawn: sketched, the crew asleep, not the app yet.", chat: a3, panel: "build" },
    { title: "Build it", what: `${CHIEF} asks you to tap Build it, right under the blueprint. It shows how far along it is: the app, then Closer and Scout, made as AI agents. Only then does it look like the app.`, chat: a3, panel: "build" },
    { title: "It's live", what: "The app, empty, with its crew as its logo. Every view is built from our parts; nothing is code written for you.", chat: live, panel: "app", section: "" },
    { title: "Your data in", what: "Your file, checked before anything comes in: columns matched, a repeated row caught, one question about stages.", chat: live, panel: "import" },
    { title: "Brought in", what: "6 leads in, stages answered. Numbers open their leads; the board shows deals by stage, in quiet colours, with totals.", chat: live, panel: "app", section: "" },
    { title: "The crew at work", what: "Scout read two companies' sites; Closer wrote a follow-up for a quiet lead, which waits for your yes. A lead opens on its story.", chat: live, panel: "app", section: "pipeline" },
    { title: "Review", what: "Care looks at the app: checks from your data, suggestions you add in one tap, ready add-ons that give a duty to someone already on the crew.", chat: live, panel: "app", section: "review" },
    { title: "Change it by asking", what: "Build mode again: the chat opens on the left, the app stays on the right and changes as you watch. Every change can be undone.", chat: live, panel: "app", section: "pipeline", building: true },
    { title: "That's the app", what: "Built from your words, filled with your data, worked by its crew, and yours to change.", chat: live, panel: "app", section: "" },
  ]
}

function Bubble({ m, act }: { m: Msg; act: () => void }) {
  if (m.who === "you") return <p className="ml-auto max-w-[85%] rounded-2xl bg-muted px-3.5 py-2 text-sm whitespace-pre-wrap animate-in fade-in slide-in-from-bottom-1">{m.text}</p>
  return <div className="flex items-start gap-2.5 animate-in fade-in slide-in-from-bottom-1">{m.builder ? <BuilderFace size={24} /> : <Face m={LEAD} size={24} />}<div className="min-w-0 flex-1 text-sm"><Rich content={m.text} act={act} quiet /></div></div>
}

function EmbeddedApp({ id, section, record, building }: { id: string; section: string; record?: number; building?: boolean }) {
  const a = useApi<AgentFull>(`agents/${id}`, { every: 4000 }).data
  const [sec, setSec] = useState(section)
  useEffect(() => setSec(section), [section])
  if (!a) return <Skeleton className="h-64 rounded-xl" />
  return <div className="h-full overflow-hidden rounded-2xl border bg-background"><AppPage a={a} section={sec} embedded onSection={setSec} initialOpen={record ? { id: record } : null} initialBuilding={building} /></div>
}

function ImportPanel({ app, v, onChange }: { app: string; v: ImportView; onChange: (v: ImportView) => void }) {
  const q = useApi<{ spec: Parameters<typeof ImportReview>[0]["spec"] }>(`apps/${app}`)
  if (!q.data) return <Skeleton className="h-64 rounded-xl" />
  return <div className="h-full overflow-y-auto rounded-2xl border bg-background p-6"><ImportReview app={app} spec={q.data.spec} v={v} onChange={onChange} onClose={() => {}} /></div>
}

function Tour() {
  const phone = useIsMobile()
  // where you are survives a reload (this browser tab only), so the walkthrough's app is never left behind
  const saved = (() => { try { return JSON.parse(sessionStorage.getItem("apps-tour") ?? "null") as { i: number; ids: Ids } | null } catch { return null } })()
  const [i, setI] = useState(saved?.i ?? 0), [ids, setIds] = useState<Ids>(saved?.ids ?? {}), [busy, setBusy] = useState(false)
  useEffect(() => { try { sessionStorage.setItem("apps-tour", JSON.stringify({ i, ids })) } catch { /* private mode: no resume */ } }, [i, ids])
  const all = steps(ids), s = all[i]
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => { end.current?.scrollIntoView({ block: "end", behavior: "smooth" }) }, [i])

  /** What moving to step `n` does, for real. */
  /** Waits for the build's plan (made in the background once nothing is open). */
  async function planned(build: string) {
    for (let k = 0; k < 60; k++) { const b = await api<{ draft: string | null; planning: boolean }>(`apps/builds/${build}`); if (b.draft && !b.planning) return b.draft; await new Promise(r => setTimeout(r, 1500)) }
    throw new Error("The plan is taking long. Try Next again.")
  }
  /** What moving to step `n` does, for real. */
  async function enter(n: number) {
    if (n === 1 && !ids.build) { const r = await api<{ id: string }>("apps/tour/build", { body: { ask: ASK, recipe: "leads", facts: ["Sells in INR"] } }); setIds(x => ({ ...x, build: r.id })) }
    if (n === 2 && ids.build) await api(`apps/builds/${ids.build}`, { body: { answers: { source: "Gmail" } } })
    if (n === 3 && ids.build) { await api(`apps/builds/${ids.build}`, { body: { usual: true } }); const d = await planned(ids.build); setIds(x => ({ ...x, draft: d })) }
    if (n === 4 && ids.draft && !ids.app) { const r = await api<{ app: string }>(`apps/drafts/${ids.draft}/build`, { body: {} }); setIds(x => ({ ...x, app: r.app })); await refresh(`apps/drafts/${ids.draft}`, `apps/builds/${ids.build}`, "agents") }
    if (n === 6 && ids.app && !ids.imp) { const v = await api<ImportView>(`apps/${ids.app}/imports`, { body: { name: "leads-export.csv", text: SAMPLE } }); setIds(x => ({ ...x, imp: v })) }
    if (n === 7 && ids.app && ids.imp?.status === "open") {
      let v = ids.imp
      for (const u of v.review.unmatched) for (const val of u.values) {
        const to = /hot|warm/i.test(val) ? u.options.find(o => /contact/i.test(o)) : u.options.find(o => /new/i.test(o))
        v = await api<ImportView>(`apps/${ids.app}/imports/${v.id}`, { body: { value: { field: u.field, from: val, to: to ?? u.options[0] } } })
      }
      await api(`apps/${ids.app}/imports/${v.id}/run`, { body: { existing: "skip" } })
      setIds(x => ({ ...x, imp: { ...v, status: "done" } })); await refresh(`apps/${ids.app}`)
    }
    if (n === 8 && ids.app && !ids.record) { const r = await api<{ did: { member: string; record: number }[] }>("apps/tour/crew", { body: { app: ids.app } }); setIds(x => ({ ...x, record: r.did.find(d => d.member === "closer")?.record ?? r.did[0]?.record })); await refresh(`apps/${ids.app}`) }
    if (n === 9 && ids.app) await api(`apps/${ids.app}/review`, { body: {} }).catch(() => {})
    if (n === 10 && ids.app) await api(`apps/${ids.app}/chat`, { body: { message: "Add a budget field and show it on the pipeline cards" } })
  }
  async function next() {
    if (busy || i >= all.length - 1) return
    setBusy(true)
    try { await enter(i + 1); setI(i + 1) } catch (err) { toast.error((err as Error).message) }
    setBusy(false)
  }
  async function restart() {
    if (ids.app) await api(`agents/${ids.app}/delete`, { body: {} }).catch(() => {})
    await refresh("agents"); setIds({}); setI(0)
  }

  const chat = (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
      {!s.chat.length && <div className="m-auto flex flex-col items-center gap-3 text-center"><Face m={LEAD} size={44} /><h1 className="text-xl font-semibold">What do you want to run?</h1><p className="text-sm text-muted-foreground">A task once, something that keeps working, or a whole app with its own crew.</p></div>}
      {s.chat.map((m, k) => <Bubble key={k} m={m} act={() => {}} />)}
      <div ref={end} />
    </div>
  )
  const panel: ReactNode = s.panel === "none" ? null
    : s.panel === "build" ? (ids.build ? <BuildCanvas props={{ id: ids.build }} /> : null)
    : s.panel === "import" ? (ids.app && ids.imp ? <ImportPanel app={ids.app} v={ids.imp} onChange={v => setIds(x => ({ ...x, imp: v }))} /> : null)
    : ids.app ? <EmbeddedApp key={i} id={ids.app} section={s.section ?? ""} record={i === 8 ? ids.record : undefined} building={s.building} /> : null

  const bar = (
    <div className="flex flex-col gap-3 border-t bg-background px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:flex-row md:items-center">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <span className="mt-0.5 shrink-0 rounded-full bg-muted px-2.5 py-0.5 text-xs tabular-nums">{i + 1} of {all.length}</span>
        <div className="min-w-0 flex-1"><p className="text-sm font-medium">{s.title}</p><p className="text-sm text-muted-foreground">{s.what}</p></div>
      </div>
      <div className="flex items-center gap-2 md:shrink-0">
      <Button variant="ghost" size="sm" onClick={restart} disabled={busy} className="mr-auto md:mr-0"><RotateCcw />Start again</Button>
      <Button variant="outline" size="sm" onClick={() => setI(Math.max(0, i - 1))} disabled={busy || i === 0}><ArrowLeft />Back</Button>
      {i < all.length - 1 ? <Button onClick={next} disabled={busy}>{busy ? "Working…" : "Next"}<ArrowRight /></Button>
        : ids.app && <Button onClick={() => go(`/agents/${ids.app}`)}>Open Leads</Button>}
      </div>
    </div>
  )
  const note = <p className="flex items-center gap-2 border-b bg-muted/40 px-4 py-2 text-xs text-muted-foreground"><FileSpreadsheet className="size-3.5" />Walkthrough. {CHIEF}'s lines and your taps are played for you; build mode, the plan, the app, the file, the crew's tools, the review and the change are the real thing.</p>

  if (phone) return (
    <div className="flex h-dvh flex-col">
      {note}
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="flex flex-col">{chat}</div>
        {panel && s.panel !== "build" && <div className={cn("p-3", s.panel === "app" && "h-[80dvh]")}>{panel}</div>}
      </div>
      {bar}
    </div>
  )
  return (
    <div className="flex h-dvh flex-col">
      {note}
      <div className="flex min-h-0 flex-1">
        {!s.building && <div className={cn("flex min-h-0 flex-col border-r", !panel ? "mx-auto w-full max-w-2xl border-r-0" : s.panel === "app" || s.panel === "import" ? "w-[340px] shrink-0" : "w-[420px] shrink-0")}>{chat}</div>}
        {panel && <div className="min-h-0 min-w-0 flex-1 overflow-y-auto p-6">{panel}</div>}
      </div>
      {bar}
    </div>
  )
}

export { Tour }
