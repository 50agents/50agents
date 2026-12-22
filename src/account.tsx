// Who is signed in, and Sign out (auth slice 2: "There's no option to log out"). Shared by the shell:
// the desktop sidebar's footer and the phone's More page. Reads GET /api/me.
import { Check, ChevronsUpDown, LogOut, Plus } from "lucide-react"
import { toast } from "sonner"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar"
import { Button } from "@/components/ui/button"
import { api, useApi } from "@/lib/api"

export type Me = { person: { id: string; name: string; email: string } | null; role: string | null; workspace: { id: string; name: string; first?: boolean }; workspaces: { id: string; name: string; role: string }[]; signIn: boolean }

export const useMe = () => useApi<Me>("me")
/** A full page load: the server ends the session with 36Blocks, clears the cookie and opens sign-in. */
export const signOut = () => { window.location.href = "/auth/logout" }
/** Moves to another of your workspaces: a full page load, so every screen reads the new one. */
export async function switchTo(id: string) {
  try { await api("account/switch", { body: { workspace: id } }); window.location.href = "/" }
  catch (e) { toast.error((e as Error).message) }
}
export const newWorkspace = () => { window.location.href = "/auth/workspace?new=1" }

function Initial({ name }: { name: string }) {
  return <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-sidebar-accent text-sm font-semibold text-sidebar-accent-foreground">{(name.trim()[0] ?? "?").toUpperCase()}</span>
}

/** Desktop: the last row of the sidebar. Name and workspace; the menu holds the email, role and Sign out. */
export function SidebarAccount() {
  const { data: me } = useMe()
  if (!me?.person) return null
  const p = me.person
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton size="lg" className="data-[state=open]:bg-sidebar-accent">
              <Initial name={p.name} />
              <span className="grid flex-1 text-left leading-tight"><span className="truncate text-sm font-medium">{p.name}</span><span className="truncate text-xs text-muted-foreground">{me.workspace.name}</span></span>
              <ChevronsUpDown className="ml-auto size-4" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="start" className="w-(--radix-dropdown-menu-trigger-width) min-w-56">
            <DropdownMenuLabel className="font-normal"><div className="truncate text-sm font-medium">{p.name}</div><div className="truncate text-xs text-muted-foreground">{p.email}</div></DropdownMenuLabel>
            <DropdownMenuSeparator />
            {me.signIn ? <>
              <DropdownMenuLabel className="font-normal text-xs text-muted-foreground">Workspaces</DropdownMenuLabel>
              {me.workspaces.map(w => (
                <DropdownMenuItem key={w.id} onSelect={() => { if (w.id !== me.workspace.id) void switchTo(w.id) }}>
                  {w.id === me.workspace.id ? <Check /> : <span className="size-4" />}
                  <span className="min-w-0 flex-1 truncate">{w.name}</span><span className="text-xs text-muted-foreground">{w.role}</span>
                </DropdownMenuItem>
              ))}
              <DropdownMenuItem onSelect={newWorkspace}><Plus />New workspace</DropdownMenuItem>
              <DropdownMenuSeparator /><DropdownMenuItem onSelect={signOut}><LogOut />Sign out</DropdownMenuItem>
            </> : <DropdownMenuLabel className="font-normal text-xs text-muted-foreground">{me.workspace.name}{me.role ? ` · ${me.role}` : ""}</DropdownMenuLabel>}
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  )
}

/** Phone: the top of the More page. */
export function MoreAccount() {
  const { data: me } = useMe()
  if (!me?.person) return null
  const p = me.person
  const others = me.workspaces.filter(w => w.id !== me.workspace.id)
  return (
    <div className="mb-4 flex flex-col gap-2">
    <div className="flex items-center gap-3 rounded-xl border p-3">
      <Initial name={p.name} />
      <div className="min-w-0 flex-1 leading-tight"><div className="truncate text-sm font-medium">{p.name}</div><div className="truncate text-xs text-muted-foreground">{me.workspace.name}{me.role ? ` · ${me.role}` : ""}</div></div>
      {me.signIn && <Button variant="outline" size="sm" onClick={signOut}>Sign out</Button>}
    </div>
    {me.signIn && <div className="flex flex-wrap gap-2">
      {others.map(w => <Button key={w.id} variant="outline" size="sm" onClick={() => void switchTo(w.id)}>Switch to {w.name}</Button>)}
      <Button variant="ghost" size="sm" onClick={newWorkspace}><Plus />New workspace</Button>
    </div>}
    </div>
  )
}
