// A custom tool's page (H5): what it sends and where, its state, and the one place its key is typed. The key goes from this
// form straight to our server (POST /api/agents/tools/:id/key) and is never shown again, here or to the AI.
import { useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Page } from "@/components/page"
import { DetailRow, DetailSection } from "@/components/detail"
import { api, refresh, useApi } from "@/lib/api"
import { sentence } from "./tool-title"

type Tool = { id: string; name: string; description: string; method: string; url: string; fields: string[]; key: string; state: string; version: number; tested: string; agents: string[] }

export function ToolPage({ params }: { params: Record<string, string> }) {
  const q = useApi<Tool>(`agents/tools/${params.tool}`), t = q.data
  const [key, setKey] = useState(""), [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true)
    try { await api(`agents/tools/${params.tool}/key`, { body: { key } }); setKey(""); refresh(`agents/tools/${params.tool}`); toast.success("Key kept. Approve the tool in Needs you to use it.") }
    catch (err) { toast.error((err as Error).message) } finally { setBusy(false) }
  }
  if (!t) return <Page title="Your tool" width="read" back="/agents"><p className="text-sm text-muted-foreground">{q.error ? "This tool is not here." : "Loading"}</p></Page>
  const needsKey = t.key.startsWith("needs") || t.key.startsWith("in ")
  return (
    <Page title={sentence(t.name)} description={t.description} width="read" back="/agents">
      <div className="flex flex-col gap-6">
      <DetailSection title="What it does">
        <DetailRow label="Sends to">{t.method} {t.url}</DetailRow>
        <DetailRow label="Fields">{t.fields.join(", ") || "none"}</DetailRow>
        <DetailRow label="State">{t.state}</DetailRow>
        <DetailRow label="Used by">{t.agents.join(", ") || "no agent yet"}</DetailRow>
        <DetailRow label="Last test">{t.tested}</DetailRow>
      </DetailSection>
      {needsKey && (
        <DetailSection title="Its key">
          {/* one padded block: the line and the input row share the card's inner padding, with no divider between them */}
          <div className="flex flex-col gap-3 p-4">
            <p className="text-sm text-muted-foreground">{t.key.startsWith("in ") ? "A key is kept. Type a new one to replace it." : "Type the key here, never in a chat. It is kept on our server and never shown again."}</p>
            <form className="flex flex-col gap-3 sm:flex-row" onSubmit={e => { e.preventDefault(); if (key.trim()) void save() }}>
              <Input id="tool-key" type="password" autoComplete="off" value={key} onChange={e => setKey(e.target.value)} placeholder="Paste the key" className="sm:max-w-sm" />
              <Button type="submit" disabled={!key.trim() || busy}>Keep the key</Button>
            </form>
          </div>
        </DetailSection>
      )}
      </div>
    </Page>
  )
}
