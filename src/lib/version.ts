// A new version of the screens (the team's live retry, 22 Nov: a Chrome tab opened before a deploy kept the old screens and
// offered a choice the fix had removed). The tab knows the hashed main script it loaded; /api/health names the one the
// server serves now. When they differ the person is told, with Reload, and nothing reloads on its own: they may be typing.
import { useEffect } from "react"
import { toast } from "sonner"

/** The main script's hashed name in a page or in index.html ("index-DckUns_W.js"); null in development. */
export const buildIn = (src: string | null | undefined) => /\/assets\/(index-[\w-]+\.js)/.exec(src ?? "")?.[1] ?? null
/** Whether the server serves another build than this tab loaded. Unknown on either side is never "new". */
export const isNewBuild = (mine: string | null, live: unknown) => !!mine && typeof live === "string" && !!live && live !== mine

/** Looks when the tab comes back into view and every few minutes, and says so once. */
export function useNewVersion(every = 5 * 60_000) {
  useEffect(() => {
    const mine = buildIn(document.querySelector<HTMLScriptElement>('script[type="module"][src*="/assets/index-"]')?.src)
    if (!mine) return // development: vite serves no hashed script
    let told = false
    const look = async () => {
      if (told || document.hidden) return
      const live = await fetch("/api/health", { cache: "no-store" }).then(r => (r.ok ? r.json() : null)).then(h => h?.build).catch(() => null)
      if (!isNewBuild(mine, live)) return
      told = true
      toast("A new version is ready", { id: "new-version", duration: Infinity, description: "Reload when you're ready.", action: { label: "Reload", onClick: () => location.reload() } })
    }
    const t = setInterval(look, every), onLook = () => void look()
    window.addEventListener("focus", onLook)
    document.addEventListener("visibilitychange", onLook)
    return () => { clearInterval(t); window.removeEventListener("focus", onLook); document.removeEventListener("visibilitychange", onLook) }
  }, [every])
}
