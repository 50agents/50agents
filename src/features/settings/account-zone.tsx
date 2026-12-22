// Settings › Workspace, below the name and time zone (auth): Export (Owner), Delete (Owner, not the first
// workspace, typing its name), Leave (Admin or Member). Server: /api/account.
import { useState } from "react"
import { Download } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { useMe } from "@/account"
import { api } from "@/lib/api"

export function AccountZone() {
  const me = useMe().data
  const [ask, setAsk] = useState<"delete" | "leave" | null>(null)
  const [typed, setTyped] = useState("")
  const [busy, setBusy] = useState(false)
  if (!me?.person || !me.signIn) return null
  const owner = me.role === "Owner", name = me.workspace.name

  async function go(path: "account/delete" | "account/leave") {
    setBusy(true)
    try { const r = await api<{ next: string }>(path, { body: path === "account/delete" ? { name: typed } : {} }); window.location.href = r.next || "/" }
    catch (e) { toast.error((e as Error).message); setBusy(false) }
  }

  return (
    <div className="flex max-w-2xl flex-col gap-4">
      {owner && <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4">
        <div className="min-w-0 flex-1"><div className="text-sm font-medium">Export your data</div>
          <p className="text-xs text-muted-foreground">A zip of everything this workspace keeps: agents, apps, records, tasks, Needs you, activity, credits and files. Keys to your connected apps are left out.</p></div>
        <Button variant="outline" asChild><a href="/api/account/export" download><Download />Download</a></Button>
      </section>}

      {owner && <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/40 p-4">
        <div className="min-w-0 flex-1"><div className="text-sm font-medium">Delete this workspace</div>
          <p className="text-xs text-muted-foreground">{me.workspace.first
            ? "Deletes every agent, app, connection, memory and record now, for good. Everyone is signed out of it; you start again with a new workspace."
            : "Stops every agent and automation now, disconnects its apps and signs everyone out of it. Its data is kept 30 days, then removed for good."}</p></div>
        <Button variant="destructive" onClick={() => { setTyped(""); setAsk("delete") }}>Delete…</Button>
      </section>}

      {!owner && <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4">
        <div className="min-w-0 flex-1"><div className="text-sm font-medium">Leave this workspace</div>
          <p className="text-xs text-muted-foreground">You lose access at once. What waits on you in Needs you goes to the Owner and Admins.</p></div>
        <Button variant="outline" onClick={() => setAsk("leave")}>Leave…</Button>
      </section>}

      <Dialog open={ask !== null} onOpenChange={o => { if (!o && !busy) setAsk(null) }}>
        <DialogContent>
          {ask === "delete" ? <>
            <DialogHeader><DialogTitle>Delete {name}?</DialogTitle>
              <DialogDescription>{me.workspace.first
                ? "Every agent, app, connection, memory and record in it is deleted now and can't be brought back. Everyone is signed out of it. Next, you name a new workspace."
                : "Every agent and automation stops now and its apps are disconnected. Everyone in it is signed out. Within 30 days we can bring it back if you ask; its apps would need connecting again."}</DialogDescription></DialogHeader>
            <Input autoFocus value={typed} onChange={e => setTyped(e.target.value)} placeholder={`Type ${name}`} aria-label="Type the workspace's name to delete it" />
            <DialogFooter><Button variant="outline" disabled={busy} onClick={() => setAsk(null)}>Keep it</Button>
              <Button variant="destructive" disabled={busy || typed.trim().toLowerCase() !== name.trim().toLowerCase()} onClick={() => void go("account/delete")}>{busy ? "Deleting…" : "Delete workspace"}</Button></DialogFooter>
          </> : <>
            <DialogHeader><DialogTitle>Leave {name}?</DialogTitle>
              <DialogDescription>You lose access at once. What waits on you in Needs you goes to the Owner and Admins. To come back, someone adds you again.</DialogDescription></DialogHeader>
            <DialogFooter><Button variant="outline" disabled={busy} onClick={() => setAsk(null)}>Stay</Button>
              <Button variant="destructive" disabled={busy} onClick={() => void go("account/leave")}>{busy ? "Leaving…" : "Leave"}</Button></DialogFooter>
          </>}
        </DialogContent>
      </Dialog>
    </div>
  )
}
