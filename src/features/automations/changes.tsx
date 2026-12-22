// Which steps a change made (canvas frame 11, settled 24 Nov, D319): under a version, one line per step it touched, with
// the step's icon, the old value struck through beside the new one, and what the change's test would have sent there.
// Shown in its Setup's versions and, through Agents' VersionView, under the version in its chat.
import { useApi } from "@/lib/api"
import { cn } from "@/lib/utils"
import { StationIcon, type AppRef, type Mark } from "./track"

type Change = { key: string; say: string; kind: "added" | "removed" | "changed"; was?: string; details: { label: string; was?: string; now: string }[]; held?: { label: string; value: string }[] }
type Changes = { versions: Record<string, Change[]>; marks: Record<string, { mark: Mark; app: AppRef | null }> }

const TAG = { added: "Added", removed: "Taken out", changed: "Changed" } as const

export function VersionChanges({ a, v, compact }: { a: { id: string }; v: { n: number; undone?: boolean }; compact?: boolean }) {
  const q = useApi<Changes>(`automations/${a.id}/changes`).data
  const list = q?.versions[String(v.n)]
  if (!list?.length) return null
  return (
    <ul className={cn("flex flex-col gap-1.5", v.undone && "opacity-60", compact ? "mt-1.5" : "mt-2")} aria-label={`What version ${v.n} changed`}>
      {list.map(c => {
        const m = q!.marks[c.key]
        return (
          <li key={c.key} className={cn("flex items-start gap-2.5 rounded-lg border px-2.5 py-2 text-sm", c.kind === "removed" && "opacity-70")}>
            {m ? <StationIcon s={{ mark: m.mark, app: m.app ?? undefined }} size={22} dim={c.kind === "removed"} /> : <span className="size-[22px] shrink-0 rounded-md border bg-muted" aria-hidden="true" />}
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-xs font-medium text-muted-foreground">{TAG[c.kind]}</span>
              <span className={cn("break-words", c.kind === "removed" && "line-through")}>{c.was && <><s className="text-muted-foreground">{c.was}</s>{" "}</>}{c.say}</span>
              {c.details.map((d, i) => <span key={i} className="break-words text-xs">{d.label && <span className="text-muted-foreground">{d.label}: </span>}{d.was && <><s className="text-muted-foreground">{d.was}</s>{" "}</>}{d.now}</span>)}
              {!compact && !!c.held?.length && <div className="mt-1 rounded-md border bg-muted/40 px-2 py-1.5 text-xs"><span className="text-muted-foreground">Tested, not sent: </span>{c.held.map(h => `${h.label}: ${h.value}`).join(" · ")}</div>}
            </div>
          </li>
        )
      })}
    </ul>
  )
}
