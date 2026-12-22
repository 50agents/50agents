// Paths, not hashes: /chief, /agents/abc. The server sends index.html for any screen path.
import { useSyncExternalStore } from "react"

const listeners = new Set<() => void>()
addEventListener("popstate", () => listeners.forEach(f => f()))
// How many in-app screens are behind this one, so Back knows whether a previous screen exists.
const depth = () => (history.state as { d?: number } | null)?.d ?? 0
const changed = () => listeners.forEach(f => f())

export function go(path: string) {
  if (path !== location.pathname + location.search) history.pushState({ d: depth() + 1 }, "", path)
  changed()
}
/** Changes the address without adding a screen to go back to (a fresh chat getting its id, a tab in ?tab=). */
export function replace(path: string) {
  history.replaceState(history.state, "", path)
  changed()
}
/** The one Back: the previous screen in this app, or `fallback` when the person came straight here. */
export function back(fallback = "/") {
  if (depth() > 0) history.back()
  else { history.replaceState({ d: 0 }, "", fallback); changed() }
}
export const usePath = () => useSyncExternalStore(f => (listeners.add(f), () => listeners.delete(f)), () => location.pathname)

/** "/agents/:id" against "/agents/42" gives { id: "42" }; no match gives null. */
export function match(pattern: string, path: string): Record<string, string> | null {
  const a = pattern.split("/").filter(Boolean), b = path.split("/").filter(Boolean)
  if (a.length !== b.length) return null
  const out: Record<string, string> = {}
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith(":")) out[a[i].slice(1)] = decodeURIComponent(b[i])
    else if (a[i] !== b[i]) return null
  }
  return out
}
