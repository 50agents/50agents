// A group of agents that do one job together (D379, 30 Nov; Automations' systems): one card on the board and one line in the
// sidebar, its parts inside. Only drawn when `GET /api/agents` gives cards a `group` (a kind's `groupOf`); with none, nothing
// here is used and the board and sidebar are as before.
import { cn } from "@/lib/utils"
import { crewColour } from "@/face"
import { go } from "@/lib/router"
import { SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem, SidebarMenuSub, SidebarMenuSubButton, SidebarMenuSubItem } from "@/components/ui/sidebar"
import { AgentFace, moodOf, type AgentCard } from "./parts"
import type { Grp } from "./sidebar"

const tint = (crew: string, a: number) => { const h = crewColour(crew); return "#" + [1, 3, 5].map(i => { const v = parseInt(h.slice(i, i + 2), 16); return Math.round(v + (255 - v) * a).toString(16).padStart(2, "0") }).join("") }
const KIND_PLURAL: Record<string, string> = { automation: "automations", normal: "AI agents", agent: "AI agents", browser: "browser agents", app: "apps" }
type Tone = "success" | "warning" | "info" | "muted"

/** "2 automations working together" (mixed kinds: "agents"). */
export function togetherWords(parts: AgentCard[], size: number) {
  const kinds = new Set(parts.map(p => p.kind))
  const word = kinds.size === 1 ? KIND_PLURAL[parts[0]?.kind] ?? "agents" : "agents"
  return `${size} ${word} working together`
}
/** One part's state in a word or two, for its line in the card. */
export function partWord(p: AgentCard): { text: string; tone: Tone } {
  if (p.status === "building") return { text: "Being built", tone: "info" }
  if (p.draft) return { text: "Draft", tone: "muted" }
  if (p.held) return { text: p.held.startsWith("Held") ? "Held" : "Paused", tone: "muted" }
  if (p.status === "paused") return { text: "Paused", tone: "muted" }
  if (p.status === "broken" || p.last?.status === "failed") return { text: "Did not work", tone: "warning" }
  if (p.last?.waits) return { text: `${p.last.waits} waits on you`, tone: "warning" }
  if (p.last?.status === "running") return { text: "Working now", tone: "info" }
  return { text: "Live", tone: "success" }
}
/** The whole group's state, one line: a part still to be set up first, then drafts, holds, a pause, what failed, what
 *  waits, and Live only when every part is live. A part's trouble names the part. */
export function groupLine(g: Grp, parts: AgentCard[]): { text: string; tone: Tone; flag: string } {
  if (parts.length < g.size) return { text: `Setting up part ${parts.length + 1}`, tone: "info", flag: "Being built" }
  if (parts.some(p => p.status === "building")) return { text: "Being built", tone: "info", flag: "Being built" }
  if (parts.some(p => p.draft)) return { text: "Draft: tested together, not live yet", tone: "muted", flag: "Draft" }
  const held = parts.find(p => p.held)?.held
  if (held) return { text: held, tone: "warning", flag: held.startsWith("Held") ? "Held" : "Paused" }
  if (parts.every(p => p.status === "paused")) return { text: "Paused by you, every part", tone: "muted", flag: "Paused" }
  if (parts.some(p => p.status === "paused")) return { text: `Paused: ${parts.find(p => p.status === "paused")!.name}`, tone: "warning", flag: "Paused" }
  const bad = parts.find(p => p.status === "broken" || p.last?.status === "failed")
  if (bad) return { text: `${bad.name}: its last run did not work`, tone: "warning", flag: "Needs a look" }
  const waits = parts.reduce((t, p) => t + (p.last?.waits ?? 0), 0)
  if (waits) return { text: `Live. ${waits} ${waits === 1 ? "thing waits" : "things wait"} for your OK`, tone: "warning", flag: "Waits on you" }
  if (parts.some(p => p.last?.status === "running")) return { text: "Live. Working now", tone: "success", flag: "Working now" }
  return { text: "Live", tone: "success", flag: "" }
}
const toneText = (t: Tone) => t === "warning" ? "text-warning" : t === "success" ? "text-success" : t === "info" ? "text-info" : "text-muted-foreground"

/** Its parts' faces, overlapped. */
function Faces({ parts, size }: { parts: AgentCard[]; size: number }) {
  return (
    <span className="relative flex" style={{ width: size + (Math.min(parts.length, 3) - 1) * Math.round(size * 0.55), height: size }}>
      {parts.slice(0, 3).map((p, i) => (
        <span key={p.id} className="absolute top-0 rounded-[18px] bg-background p-0.5" style={{ left: i * Math.round(size * 0.55) }}><AgentFace a={p} size={size} mood={moodOf(p)} /></span>
      ))}
    </span>
  )
}

/** The board's card for a group: its parts' faces, its name, how many work together, one state, then each part as a line
 *  (its own state; a tap opens that part). The rest of the card opens the group's page. */
export function GroupCard({ g, parts }: { g: Grp; parts: AgentCard[] }) {
  const s = groupLine(g, parts), missing = Array.from({ length: Math.max(0, g.size - parts.length) }, (_, i) => parts.length + i + 1)
  const bands = parts.map(p => tint(p.crew, 0.82))
  const band = bands.length > 1 ? `linear-gradient(90deg, ${bands.map((b, i) => `${b} ${(i * 100) / bands.length}% ${((i + 1) * 100) / bands.length}%`).join(", ")})` : bands[0]
  const paused = parts.length > 0 && parts.every(p => p.status === "paused") && !parts.some(p => p.draft)
  return (
    <div className={cn("flex flex-col overflow-hidden rounded-2xl border text-left transition-colors hover:border-foreground/30", s.tone === "warning" && "border-warning/40", paused && "opacity-70")}>
      <button onClick={() => go(g.path)} className="flex flex-col text-left" aria-label={`Open ${g.name}`}>
        <span className="relative flex h-20 items-start justify-end px-4 pt-3" style={{ background: band }}>
          {s.flag && <span className="rounded-full bg-background/80 px-2 py-0.5 text-xs font-medium text-muted-foreground">{s.flag}</span>}
          <span className="absolute -bottom-7 left-4"><Faces parts={parts} size={52} /></span>
        </span>
        <span className="flex flex-col gap-1.5 px-4 pt-9 pb-2">
          <b className="text-base font-semibold">{g.name}</b>
          <span className="text-xs text-muted-foreground">{togetherWords(parts, g.size)}</span>
          <span className={cn("line-clamp-2 text-sm", toneText(s.tone))}>{s.text}</span>
        </span>
      </button>
      <span className="mt-auto flex flex-col border-t px-4 py-1.5">
        {parts.map((p, i) => { const w = partWord(p); return (
          <button key={p.id} onClick={() => go(`/agents/${p.id}`)} className="flex min-h-11 items-center gap-2 py-1 text-left text-[13px] hover:underline">
            <span className="flex size-[18px] shrink-0 items-center justify-center rounded-full bg-muted text-[11px] font-semibold">{i + 1}</span>
            <span className="min-w-0 flex-1 truncate">{p.name}</span>
            <span className={cn("shrink-0 text-xs", toneText(w.tone))}>{w.text}</span>
          </button>
        ) })}
        {missing.map(n => (
          <span key={n} className="flex min-h-11 items-center gap-2 py-1 text-[13px] text-muted-foreground">
            <span className="flex size-[18px] shrink-0 items-center justify-center rounded-full bg-muted text-[11px] font-semibold">{n}</span>
            <span className="flex-1">Part {n}</span><span className="text-xs text-info">Being set up</span>
          </span>
        ))}
      </span>
    </div>
  )
}

/** The sidebar's line for a group: its faces and name, what waits across its parts; its parts under it only while its page
 *  or one of its parts is open. Folded to the rail, its first part's face alone. */
export function GroupSide({ g, parts, path, folded }: { g: Grp; parts: AgentCard[]; path: string; folded: boolean }) {
  const s = groupLine(g, parts), waits = parts.reduce((t, p) => t + (p.last?.waits ?? 0), 0)
  const here = path === g.path || path.startsWith(g.path + "/"), inPart = parts.some(p => path.startsWith(`/agents/${p.id}`))
  const quiet = s.flag === "Paused" || s.flag === "Held" || s.flag === "Draft"
  return (
    <SidebarMenuItem>
      <SidebarMenuButton isActive={here} onClick={() => go(g.path)} tooltip={quiet ? `${g.name} (${s.flag.toLowerCase()})` : g.name} className={cn(quiet && "text-muted-foreground")}>
        {folded ? (parts[0] ? <AgentFace a={parts[0]} size={22} mood={moodOf(parts[0])} /> : null) : <Faces parts={parts} size={20} />}
        <span className="truncate">{g.name}</span>
        {quiet && <span className="ml-auto shrink-0 text-xs">{s.flag}</span>}
      </SidebarMenuButton>
      {!!waits && <SidebarMenuBadge className="text-warning">{waits}</SidebarMenuBadge>}
      {(here || inPart) && !folded && (
        <SidebarMenuSub>
          {parts.map(p => (
            <SidebarMenuSubItem key={p.id}>
              <SidebarMenuSubButton isActive={path.startsWith(`/agents/${p.id}`)} onClick={() => go(`/agents/${p.id}`)} className="cursor-pointer"><span className="truncate">{p.name}</span></SidebarMenuSubButton>
            </SidebarMenuSubItem>
          ))}
        </SidebarMenuSub>
      )}
    </SidebarMenuItem>
  )
}
