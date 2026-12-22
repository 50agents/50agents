// Every feature's client module, found by the build, and the navigation built from them. The shell, Home and Page read
// it (read it at render, not at import: feature modules import this file too).
import type { ClientFeature, NavItem } from "./types"

export const features = Object.values(import.meta.glob<{ default: ClientFeature }>("./*/client.tsx", { eager: true })).map(m => m.default)

export const nav = (): NavItem[] => features.flatMap(f => f.nav ?? []).sort((a, b) => a.order - b.order)
export const mainNav = () => nav().filter(n => n.group === "main")
export const moreNav = () => nav().filter(n => n.group === "more")
/** Phone: up to three main items as tabs, plus More when anything is left over. */
export function phoneNav() {
  const main = mainNav().filter(n => n.phone !== false), more = moreNav()
  const tabs = main.length + more.length > 4 ? main.slice(0, 3) : main
  return { tabs, more: [...main.slice(tabs.length), ...more] }
}
/** The screens you reach from the navigation itself; every other screen gets a Back button. */
export function isRoot(path: string, phone: boolean) {
  if (path === "/more") return phone
  if (!phone) return nav().some(n => n.path === path)
  return phoneNav().tabs.some(n => n.path === path)
}
/** Where Back goes when there is no previous screen: the parent path, More for a phone's More items, or Home. */
export function parentOf(path: string, phone: boolean) {
  if (phone && phoneNav().more.some(n => n.path === path)) return "/more"
  const up = path.replace(/\/[^/]+$/, "")
  return up && up !== path ? up : "/"
}
