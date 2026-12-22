// An app's real logo wherever a widget or chat names an app ("App logos where?"). Given `src` (a known
// icon URL) it shows that; otherwise it looks the app up by name in viaSocket's catalog through Connections' search
// (read only, cached per name); the plug only when the catalog has no logo or Connections is not in this copy.
import { Plug } from "lucide-react"
import { useApi } from "@/lib/api"
import { cn } from "@/lib/utils"

type Found = { name: string; iconUrl?: string }

export function useAppIcon(name: string, enabled = true): string | undefined {
  const q = useApi<Found[]>(`connections/search?q=${encodeURIComponent(name.trim())}`, { enabled: enabled && !!name.trim() })
  const k = name.trim().toLowerCase()
  return (q.data?.find(a => a.name.toLowerCase() === k) ?? q.data?.[0])?.iconUrl || undefined
}

export function AppLogo({ name, src, size = 20, className }: { name: string; src?: string | null; size?: number; className?: string }) {
  const found = useAppIcon(name, !src)
  const url = src || found
  return url
    ? <img src={url} alt="" width={size} height={size} className={cn("shrink-0 rounded-sm object-contain", className)} style={{ width: size, height: size }} />
    : <Plug className={cn("shrink-0 text-muted-foreground", className)} style={{ width: size * 0.8, height: size * 0.8 }} aria-hidden />
}
