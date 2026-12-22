// The crew on the screens ("the crew can be in one card but that is one row, so they are spread apart and
// have the visual space"): one card, members side by side, each lightly in its own colour with its duties as short
// lines. The same card in the plan (before anyone exists) and in the app (each member a real agent: its duties' state,
// what it would work on next, and Open). What waits on the person shows as the Needs you card itself.
import { ChevronRight } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DetailSection } from "@/components/detail"
import { CREW, Face, Group, crewColour, type MKind, type Mood } from "@/face"
import { useApi } from "@/lib/api"
import { go } from "@/lib/router"
import { cn } from "@/lib/utils"
import { Widget } from "@/widgets/Widget"
import { AgentFace, when, type AgentCard, type AgentFull } from "@/features/agents/parts"
import { appsOf, beforeWords, sendsOut, startWords, type AppSpec, type Duty, type Member } from "./spec"
import { appWord } from "./email-apps"

type DutyRow = Duty & { startsWords: string; state: { last: string | null; status: string | null; at: string | null } | null; next: number | null }
export type CrewRow = Omit<Member, "duties"> & { agent: string | null; agentFace?: string | null; /** built paused because its trial before Build it did not work (apps-1e) */ pausedBecause?: string | null; /** apps Build it gave it access to (apps-1j), by name */ granted?: string[]; duties: DutyRow[] }
const kindOf = (m: { kind: string }): MKind => (m.kind === "browser" ? "browser" : "ai")
/** A planned member's face: a crew member picked from its key, in its kind's shape. */
export const planFace = (m: { key: string; name: string; kind: string }) => ({ id: CREW[[...m.key].reduce((t, c) => t + c.charCodeAt(0), 0) % CREW.length], name: m.name, kind: kindOf(m) })
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1)
const tint = (id: string) => ({ background: `color-mix(in oklab, ${crewColour(id)} 9%, white)`, borderColor: `color-mix(in oklab, ${crewColour(id)} 22%, white)` })
const useMember = (id: string | null) => useApi<AgentFull>(`agents/${id}`, { enabled: !!id, every: 8000 })

/** One member's tile: face, name, kind, its duties. */
function Tile({ face, name, kind, uses, duties, foot, mood, dormant }: { face: { id: string; name: string; kind: MKind }; name: string; kind: string; /** apps-1j: "Uses Gmail" */ uses?: string | null; duties: { title: string; line: string; dot?: "ok" | "bad" | "busy" | null }[]; foot?: React.ReactNode; mood?: "busy" | ""; dormant?: boolean }) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-4 rounded-2xl border p-5", dormant && "border-dashed bg-muted/20 opacity-60 grayscale")} style={dormant ? undefined : tint(face.id)}>
      <div className="flex items-center gap-3">
        <Face m={face} size={36} mood={dormant ? "sleep" : mood} />
        <div className="min-w-0"><p className="font-medium">{name}</p><p className="text-xs text-muted-foreground">{kind === "browser" ? "browser agent" : "AI agent"}{uses ? ` · ${uses}` : ""}</p></div>
      </div>
      <ul className="flex flex-col gap-2 text-sm">
        {duties.map(d => (
          <li key={d.title} className="flex gap-2">
            <span className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", d.dot === "ok" ? "bg-success" : d.dot === "bad" ? "bg-destructive" : d.dot === "busy" ? "bg-info" : "bg-foreground/30")} />
            <span className="min-w-0"><span>{d.title}</span><span className="block text-xs text-muted-foreground">{d.line}</span></span>
          </li>
        ))}
      </ul>
      {foot}
    </div>
  )
}
/** Item 4 (apps-1j): which apps a member uses, in words. */
const usesWords = (m: Pick<Member, "duties">) => { const apps = appsOf(m as Member); return apps.length ? `uses ${apps.map(appWord).join(", ")}` : null }
// by the room the box has, not the window (P163: a Captain panel is narrow in a wide window): tiles at least 12rem wide
const grid = (n: number) => cn("grid gap-4", n >= 2 && "grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))]")

/** In the plan: the crew to be, one row. */
/** `dormant`: the blueprint's crew, not made yet (D212: "just show dormant stuff"): faded, asleep. */
export function CrewPlan({ spec, dormant }: { spec: AppSpec; dormant?: boolean }) {
  const crew = spec.crew ?? []
  if (!crew.length) return null
  return (
    <div className={grid(crew.length)}>
      {crew.map(m => <Tile key={m.key} dormant={dormant} face={planFace(m)} name={m.name} kind={m.kind} uses={usesWords(m)}
        duties={m.duties.map(d => ({ title: d.title, line: [startWords(spec, d.starts), beforeWords(d)].filter(Boolean).join(" · ") }))} />)}
    </div>
  )
}

/** What Settings lets each agent do alone: a member allowed to reach people outside sends without asking. */
const useAlone = () => useApi<{ alone: Record<string, string[]> }>("settings/autonomy").data?.alone ?? {}

function MemberTile({ m }: { m: CrewRow }) {
  const a = useMember(m.agent).data
  const alone = useAlone(), free = !!m.agent && (alone[m.agent] ?? []).includes("outside")
  const running = a?.runs[0]?.status === "running"
  return (
    <Tile face={a ? { id: a.face, name: a.name, kind: kindOf(m) } : planFace(m)} name={m.name} kind={m.kind} uses={usesWords(m)} mood={running ? "busy" : ""}
      duties={m.duties.map(d => ({
        title: d.title,
        line: [d.startsWords, sendsOut(d) && free ? "sends without asking (your Settings)" : beforeWords(d), d.next ? `${d.next} waiting for it` : null, d.state?.at ? `last ${d.state.status === "failed" ? "did not work" : "ran"} ${when(d.state.at).toLowerCase()}` : null].filter(Boolean).join(" · "),
        dot: d.state?.status === "failed" ? "bad" : d.state?.status ? "ok" : null,
      }))}
      foot={m.agent ? <>
        {!!m.granted?.length && <p className="text-xs text-muted-foreground">Given access to {m.granted.join(" and ")} at Build it.</p>}
        {m.pausedBecause && <p className="rounded-lg bg-warning/10 px-3 py-2 text-xs">Paused. {m.pausedBecause}</p>}
        <Button variant="outline" size="sm" className="self-start bg-background" onClick={() => go(`/agents/${m.agent}`)}>Open {m.name}<ChevronRight /></Button>
      </> : <p className="text-xs text-muted-foreground">Being made…</p>} />
  )
}

/** The app's Crew section: one card, members in one row. */
export function CrewSection({ crew }: { crew: CrewRow[] }) {
  if (!crew.length) return <p className="text-sm text-muted-foreground">No crew yet.</p>
  return (
    <DetailSection title="Who works it" bare >
      <div className={grid(crew.length)}>{crew.map(m => <MemberTile key={m.key} m={m} />)}</div>
    </DetailSection>
  )
}

function MemberLast({ id }: { id: string }) {
  const a = useMember(id).data, r = a?.runs[0]
  if (!a || !r) return null
  return (
    <button onClick={() => go(`/agents/${a.id}/work`)} className="flex w-full items-start gap-3 px-4 py-3 text-left text-sm hover:bg-muted/40">
      <AgentFace a={a} size={22} mood={r.status === "running" ? "busy" : ""} />
      <span className="min-w-0 flex-1"><span className="font-medium">{a.name}</span> {r.status === "running" ? "is working now" : lower(r.item?.title ?? r.recap ?? "worked")}</span>
      <span className="shrink-0 text-xs text-muted-foreground">{when(r.startedAt)}</span>
    </button>
  )
}

/** What the crew asks of you (answered in place), as cards: the "needs" block. `max` caps the cards. Nothing when no member is built or none asks. */
export function CrewNeeds({ crew, max }: { crew: CrewRow[]; max?: number }) {
  const built = crew.filter(m => m.agent)
  // a crew is at most CREW_LIMITS.members, so a fixed number of reads (hooks cannot be looped)
  const q = [useMember(built[0]?.agent ?? null), useMember(built[1]?.agent ?? null), useMember(built[2]?.agent ?? null)]
  const ids = q.flatMap(x => x.data?.needs ?? []).slice(0, max ?? Infinity)
  return <section className="flex flex-col gap-2.5 empty:hidden">{ids.map(n => <Widget key={n} spec={{ type: "needs", props: { id: n } }} act={() => {}} />)}</section>
}

/** One line per member: what it did last: the "crew" block. Nothing until a member has something to show (a new app's crew has not run
 *  yet, and a heading over an empty box says nothing: P162). */
export function CrewLast({ crew }: { crew: CrewRow[] }) {
  const built = crew.filter(m => m.agent)
  // a crew is at most CREW_LIMITS.members, so a fixed number of reads (hooks cannot be looped); the same reads MemberLast makes
  const q = [useMember(built[0]?.agent ?? null), useMember(built[1]?.agent ?? null), useMember(built[2]?.agent ?? null)]
  if (!built.length || !q.some(x => x.data?.runs?.[0])) return null
  return <DetailSection title="The crew">{built.map(m => <MemberLast key={m.key} id={m.agent!} />)}</DetailSection>
}

/** Overview's two blocks together (as before blocks): what the crew asks of you, then one line per member. */
export function CrewToday({ crew }: { crew: CrewRow[] }) {
  return <><CrewNeeds crew={crew} /><CrewLast crew={crew} /></>
}

/** An app's logo is its crew ("apps always have app crews as their logo"): the members' faces together. */
export function AppLogo({ crew, size = 32, fallback, mood }: { crew: { key: string; name: string; kind: string; agentFace?: string | null }[]; size?: number; fallback?: React.ReactNode; mood?: Mood }) {
  if (!crew.length) return <>{fallback}</>
  // small (the sidebar, a chat line): two faces at most, so it stays legible and close to its box
  return <Group crew={crew.slice(0, size < 28 ? 2 : 3).map(m => (m.agentFace ? { id: m.agentFace, name: m.name, kind: kindOf(m) } : planFace(m)))} size={size} mood={() => mood ?? ""} />
}

/** The app kind's face wherever Agents draws an app (KindScreens.Face: sidebar, Home, its page, chat, plan cards): its
 *  crew, read live, so a new member shows at once. Before it loads, or with no crew, the app's own face. */
export function AppFace({ a, size, mood }: { a: AgentFull | AgentCard; size: number; mood?: Mood }) {
  const id = "id" in a && a.id?.startsWith("agent-") ? a.id : null
  const crew = useApi<{ crew: CrewRow[] }>(`apps/${id}`, { enabled: !!id }).data?.crew ?? []
  return <AppLogo crew={crew} size={size} mood={mood} fallback={<Group crew={[{ id: a.crew, name: a.name, kind: a.face }]} size={size} mood={() => mood ?? ""} />} />
}
