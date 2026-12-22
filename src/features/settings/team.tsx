// Settings › Team (auth slice 2): the workspace's people and roles. Owners and Admins add people (they are put in
// at once; we give a link to send), change roles and remove. Everyone else sees who is here. Server: /api/team.
// With password sign-in (`passwords`), adding someone or "New password" copies an invite with a one-time password, and
// everyone changes their own password here.
import { useState } from "react"
import { Copy, ShieldAlert } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { api, refresh, useApi } from "@/lib/api"
import { cn } from "@/lib/utils"
import { CHIEF } from "@/lib/product"

type Role = "Owner" | "Admin" | "Member"
type Member = { id: string; name: string; email: string; role: Role; joined: boolean; you: boolean }
type Team = { members: Member[]; you: { id: string; role: Role } | null; canManage: boolean; signIn: boolean; link: string; local?: boolean; passwords?: boolean }

const ROLE_WORDS: Record<Exclude<Role, "Owner">, string> = {
  Member: `Chats with ${CHIEF} and builds agents. Can't change Settings, remove connections or the team.`,
  Admin: "Everything a Member does, plus Settings, connections and the team.",
}

async function copy(text: string, what: string) {
  try { await navigator.clipboard.writeText(text); toast.success(`${what} copied`) } catch { toast.error(`Copy this: ${text}`) }
}
// Confirming signs the person in again and brings them back here; the email they typed waits in this tab's storage.
const KEPT = "team-invite-email"
const keptEmail = () => { try { return sessionStorage.getItem(KEPT) ?? "" } catch { return "" } }
const keep = (v: string) => { try { v ? sessionStorage.setItem(KEPT, v) : sessionStorage.removeItem(KEPT) } catch { /* storage off: they type it again */ } }
const confirmItsYou = (email: string) => { keep(email); window.location.href = "/auth/logout?next=/settings/team" }
const inviteText = (link: string, email: string, password?: string) => password
  ? `You're invited to our 50agents workspace. Sign in at ${link} with ${email} and this one-time password: ${password} (you'll pick your own next).`
  : `You're invited to our 50agents workspace. Sign in at ${link} with ${email} (Google or a code to that email).`

export function TeamSection() {
  const q = useApi<Team>("team")
  const t = q.data
  const [email, setEmail] = useState(keptEmail)
  const [asking, setAsking] = useState(false)
  const [role, setRole] = useState<"Member" | "Admin">("Member")
  const [busy, setBusy] = useState<string | null>(null)

  async function act(key: string, path: string, body: unknown, done: string): Promise<{ password?: string } | false> {
    if (t?.signIn) { setAsking(true); return false }
    setBusy(key)
    try { const r = await api<{ password?: string }>(path, { body }); toast.success(done); await refresh("team"); return r ?? {} }
    catch (e) { toast.error((e as Error).message); await refresh("team"); return false }
    finally { setBusy(null) }
  }

  if (q.isLoading || !t) return <div className="flex flex-col gap-4"><Skeleton className="h-36 rounded-xl" /><Skeleton className="h-56 rounded-xl" /></div>
  const confirmButton = (className?: string) => <Button size="sm" className={className} onClick={() => confirmItsYou(email.trim())}>Confirm it's you</Button>

  return (
    <div className="flex flex-col gap-6">
      {t.canManage && t.signIn && (
        <section role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning/40 bg-warning/10 p-4">
          <p className="flex items-center gap-2 text-sm font-medium"><ShieldAlert className="size-5 shrink-0 text-warning" />For your security, confirm it's you before changing the team.</p>
          {confirmButton("bg-warning text-white hover:bg-warning/90")}
        </section>
      )}

      {t.canManage && (
        <section className="flex flex-col gap-3 rounded-xl border p-5">
          <h2 className="font-semibold">Add someone</h2>
          <form className="flex flex-col gap-3 sm:flex-row" onSubmit={async e => {
            e.preventDefault()
            if (t.signIn) { setAsking(true); return }
            const to = email.trim().toLowerCase()
            const r = await act("invite", "team/invite", { email: to, role }, `${to} is in. Send them the invite.`)
            if (r) { await copy(inviteText(t.link, to, r.password), "Invite"); setEmail(""); keep("") }
          }}>
            <Input type="email" required placeholder="name@business.com" value={email} onChange={e => { setEmail(e.target.value); keep(e.target.value.trim()) }} aria-label="Their email" className="sm:flex-1" />
            <Select value={role} onValueChange={v => setRole(v as "Member" | "Admin")}>
              <SelectTrigger className="sm:w-32" aria-label="Their role"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="Member">Member</SelectItem><SelectItem value="Admin">Admin</SelectItem></SelectContent>
            </Select>
            <Button type="submit" disabled={busy === "invite"}>{busy === "invite" ? "Adding…" : "Add and copy invite"}</Button>
          </form>
          <p className="text-xs text-muted-foreground">{ROLE_WORDS[role]} They're added at once; send them the invite and they sign in with that email.</p>
        </section>
      )}

      <section className="rounded-xl border">
        <div className="flex items-center justify-between border-b px-5 py-3"><h2 className="font-semibold">People</h2><span className="text-sm text-muted-foreground">{t.members.length}</span></div>
        <ul className="divide-y">
          {t.members.map(m => {
            const fixed = !t.canManage || m.role === "Owner" || m.you
            return (
              <li key={m.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-sm font-semibold">{(m.name.trim()[0] ?? "?").toUpperCase()}</span>
                <div className="min-w-0 flex-1 leading-tight">
                  <div className="truncate text-sm font-medium">{m.name}{m.you && <span className="font-normal text-muted-foreground"> (you)</span>}</div>
                  <div className="truncate text-xs text-muted-foreground">{m.email}{!m.joined && " · not signed in yet"}</div>
                </div>
                {fixed ? <span className={cn("rounded-md border px-2 py-0.5 text-xs", m.role === "Owner" && "font-medium")}>{m.role}</span> : (
                  <Select value={m.role} disabled={busy === m.id} onValueChange={v => void act(m.id, `team/${m.id}/role`, { role: v }, `${m.name} is now ${v === "Admin" ? "an Admin" : "a Member"}.`)}>
                    <SelectTrigger size="sm" className="w-28" aria-label={`${m.name}'s role`}><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="Member">Member</SelectItem><SelectItem value="Admin">Admin</SelectItem></SelectContent>
                  </Select>
                )}
                {t.canManage && !m.joined && !t.passwords && <Button variant="ghost" size="sm" onClick={() => void copy(inviteText(t.link, m.email), "Invite")}><Copy />Copy invite</Button>}
                {t.canManage && t.passwords && !m.you && (m.role !== "Owner" || t.you?.role === "Owner") && <Button variant="ghost" size="sm" disabled={busy === m.id} onClick={async () => {
                  if (!window.confirm(`Give ${m.name} a new one-time password? Their old one stops working and they are signed out.`)) return
                  const r = await act(m.id, `team/${m.id}/password`, {}, `${m.name} has a new one-time password.`)
                  if (r && r.password) await copy(inviteText(t.link, m.email, r.password), "Sign-in")
                }}><Copy />New password</Button>}
                {!fixed && <Button variant="ghost" size="sm" disabled={busy === m.id} onClick={() => { if (t.signIn) { setAsking(true); return } if (window.confirm(`Remove ${m.name}? They lose access to this workspace at once.`)) void act(m.id, `team/${m.id}/remove`, {}, `${m.name} was removed.`) }}>Remove</Button>}
              </li>
            )
          })}
        </ul>
      </section>
      {t.passwords && t.you && <OwnPassword />}
      {t.local && <p className="text-sm text-muted-foreground">This local run has no sign-in, so there is no team to manage. Start it with AUTH_LOCAL=1 and sign in.</p>}
      {!t.canManage && !t.local && <p className="text-sm text-muted-foreground">Only an Owner or Admin can add people or change roles.</p>}
      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Confirm it's you</DialogTitle>
            <DialogDescription>Changing the team needs a quick sign-in, for your security. You'll come straight back here.</DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setAsking(false)}>Cancel</Button>
            <Button onClick={() => confirmItsYou(email.trim())}>Confirm it's you</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

/** Password sign-in: change your own password (the current one first). */
function OwnPassword() {
  const [current, setCurrent] = useState("")
  const [next, setNext] = useState("")
  const [busy, setBusy] = useState(false)
  return (
    <section className="flex flex-col gap-3 rounded-xl border p-5">
      <h2 className="font-semibold">Your password</h2>
      <form className="flex flex-col gap-3 sm:flex-row" onSubmit={async e => {
        e.preventDefault()
        setBusy(true)
        try { await api("password", { body: { current, next } }); toast.success("Your password is changed."); setCurrent(""); setNext("") }
        catch (err) { toast.error((err as Error).message) }
        finally { setBusy(false) }
      }}>
        <Input type="password" required autoComplete="current-password" placeholder="Current password" value={current} onChange={e => setCurrent(e.target.value)} aria-label="Current password" className="sm:flex-1" />
        <Input type="password" required minLength={10} autoComplete="new-password" placeholder="New password, 10 or more characters" value={next} onChange={e => setNext(e.target.value)} aria-label="New password" className="sm:flex-1" />
        <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Change"}</Button>
      </form>
    </section>
  )
}
