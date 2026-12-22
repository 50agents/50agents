// The shell, owned by the manager session. Phone (<768px): one screen at a time with a bottom tab bar.
// Desktop: the shadcn Sidebar beside the screen. Every screen and nav item comes from src/features/*/client.tsx.
import { MoreHorizontal } from "lucide-react"
import { Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarHeader, SidebarInset, SidebarMenu, SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem, SidebarProvider, SidebarTrigger, useSidebar } from "@/components/ui/sidebar"
import { Toaster } from "@/components/ui/sonner"
import { TooltipProvider } from "@/components/ui/tooltip"
import { useIsMobile } from "@/hooks/use-mobile"
import { cn } from "@/lib/utils"
import { useEffect, useState, type CSSProperties } from "react"
import { go, match, replace, usePath } from "@/lib/router"
import { useApi } from "@/lib/api"
import { useNewVersion } from "@/lib/version"
import { Wordmark } from "@/logo"
import { setOutOfCredits } from "@/face"
import { MoreAccount, SidebarAccount } from "@/account"
import type { NavItem, Screen } from "@/features/types"
import { features, mainNav, moreNav, phoneNav } from "@/features/all"

const screens = features.flatMap(f => f.screens ?? [])
const main = mainNav().filter(n => n.desk !== false), more = moreNav()
const { tabs: phoneTabs, more: phoneMore } = phoneNav()
const sidebars = features.flatMap(f => (f.Sidebar ? [f.Sidebar] : []))
const footers = features.flatMap(f => (f.SidebarFooter ? [f.SidebarFooter] : []))
const starts = features.flatMap(f => (f.start ? [f.start] : []))

function find(path: string): { s: Screen; params: Record<string, string> } | null {
  for (const s of screens) { const params = match(s.path, path); if (params) return { s, params } }
  if (path === "/more") return { s: { path, Component: MorePage }, params: {} }
  return null
}
const isAt = (item: string, path: string, exact?: boolean) => (item === "/" || exact ? path === item : path === item || path.startsWith(item + "/"))

export default function App() {
  useNewVersion() // an open tab is told when a newer build is served, and reloads only when the person taps Reload
  const path = usePath(), phone = useIsMobile()
  // out of credits: every face turns sad; Settings' meter says so (absent: never out)
  const out = useApi<{ out?: boolean }>("settings/meter", { every: 15_000 }).data?.out === true
  useEffect(() => setOutOfCredits(out), [out])
  // A fresh load waits (4 s at most) for features that pick the first screen, so nothing else flashes first.
  const [ready, setReady] = useState(!starts.length)
  useEffect(() => {
    if (ready) return
    const wait = new Promise<(string | null)[]>(r => setTimeout(() => r([]), 4000))
    Promise.race([Promise.all(starts.map(s => s().catch(() => null))), wait]).then(r => {
      const to = r.find(Boolean)
      if (to && location.pathname !== to) replace(to)
      setReady(true)
    })
  }, [])
  // The sidebar folds to an icon rail by itself while something is being built in Captain's chat (it says so with the
  // "50agents:building" event) and while an app's own page is open, and opens again after. A tap on the
  // toggle wins until the next screen.
  const [building, setBuilding] = useState(false)
  useEffect(() => {
    const on = (e: Event) => setBuilding(!!(e as CustomEvent<boolean>).detail)
    addEventListener("50agents:building", on)
    return () => removeEventListener("50agents:building", on)
  }, [])
  const agentId = /^\/agents\/([^/]+)/.exec(path)?.[1]
  const agents = useApi<{ agents: { id: string; kind: string }[] }>("agents", { enabled: !phone && !!agentId })
  const appOpen = !!agentId && agents.data?.agents.some(a => a.id === agentId && a.kind === "app")
  const [manual, setManual] = useState<{ open: boolean; path: string } | null>(null)
  useEffect(() => setManual(null), [path]) // the person's toggle lasts until they go to another screen, even the same one again
  const sidebarOpen = manual?.path === path ? manual.open : !(building || appOpen)
  const hit = find(path)
  const screen = hit ? <hit.s.Component params={hit.params} /> : <NotFound />
  if (!ready) return null
  if (hit?.s.bare) return <TooltipProvider><div className="h-dvh bg-background">{screen}</div><Toaster position={phone ? "top-center" : "bottom-right"} /></TooltipProvider>
  return (
    <TooltipProvider>
      {phone ? (
        <div className="phone-frame flex h-dvh flex-col">
          <main className="min-h-0 flex-1 overflow-y-auto">{screen}</main>
          {!hit?.s.full && <TabBar path={path} />}
        </div>
      ) : (
        <SidebarProvider open={sidebarOpen} onOpenChange={o => setManual({ open: o, path })} style={{ "--sidebar-width": "14rem" } as CSSProperties /* narrower than shadcn 16rem */}>
          <DeskSidebar path={path} />
          <SidebarInset className="h-dvh overflow-hidden"><div className="h-full overflow-y-auto">{screen}</div></SidebarInset>
        </SidebarProvider>
      )}
      <Toaster position={phone ? "top-center" : "bottom-right"} />
    </TooltipProvider>
  )
}

function Badge({ item }: { item: NavItem }) { const n = item.useBadge?.(); return n ? <>{n}</> : null }

function TabBar({ path }: { path: string }) {
  const tabs = [...phoneTabs, ...(phoneMore.length ? [{ label: "More", path: "/more", icon: <MoreHorizontal />, group: "main", order: 99 } as NavItem] : [])]
  const inMore = path === "/more" || phoneMore.some(m => isAt(m.path, path))
  return (
    <nav className="tabbar grid border-t border-sidebar-border bg-sidebar pb-[env(safe-area-inset-bottom)]" style={{ gridTemplateColumns: `repeat(${tabs.length}, 1fr)` }}>
      {tabs.map(t => {
        const on = t.path === "/more" ? inMore : isAt(t.path, path)
        return (
          <button key={t.path} onClick={() => go(t.path)} className={cn("relative flex flex-col items-center gap-0.5 py-2 text-[11px] [&_svg]:size-5", on ? "font-bold text-foreground" : "text-muted-foreground")}>
            {t.icon}{t.label}
            {t.useBadge && <span className="absolute top-1 left-1/2 ml-2 empty:hidden grid min-w-4 place-items-center rounded-full bg-primary px-1 text-[10px] text-primary-foreground"><Badge item={t} /></span>}
          </button>
        )
      })}
    </nav>
  )
}

function DeskSidebar({ path }: { path: string }) {
  const Item = ({ n }: { n: NavItem }) => (
    <SidebarMenuItem>
      <SidebarMenuButton isActive={isAt(n.path, path, n.exact)} onClick={() => go(n.path)} tooltip={n.label}>{n.icon}<span className="truncate">{n.label}</span></SidebarMenuButton>
      {n.useBadge && <SidebarMenuBadge className="empty:hidden"><Badge item={n} /></SidebarMenuBadge>}
    </SidebarMenuItem>
  )
  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        {useSidebar().state === "collapsed"
          ? <SidebarTrigger className="mx-auto" aria-label="Open the side panel" />
          : <div className="flex items-center justify-between gap-2 px-2 pt-2 pb-1"><button onClick={() => go("/")} className="text-left" aria-label="Home"><Wordmark size={22} /></button><SidebarTrigger aria-label="Fold the side panel" /></div>}
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup><SidebarMenu>{main.map(n => <Item key={n.path} n={n} />)}</SidebarMenu></SidebarGroup>
        {sidebars.map((S, i) => <S key={i} />)}
      </SidebarContent>
      <SidebarFooter>{footers.map((F, i) => <F key={i} />)}<SidebarMenu>{more.map(n => <Item key={n.path} n={n} />)}</SidebarMenu><SidebarAccount /></SidebarFooter>
    </Sidebar>
  )
}

function MorePage() {
  return (
    <div className="mx-auto max-w-xl p-4">
      <h1 className="mb-3 text-xl font-semibold">More</h1>
      <MoreAccount />
      {footers.map((F, i) => <F key={i} phone />)}
      <div className="divide-y rounded-xl border">
        {phoneMore.map(n => <button key={n.path} onClick={() => go(n.path)} className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm [&_svg]:size-4 [&_svg]:text-muted-foreground">{n.icon}{n.label}</button>)}
      </div>
    </div>
  )
}

function NotFound() {
  return <div className="grid h-full place-items-center p-8 text-center text-sm text-muted-foreground"><div>Nothing here yet.<br /><button className="mt-2 underline" onClick={() => go("/")}>Go home</button></div></div>
}
