// Where people came from: one table in the operator's admin on Usage, next to Credits by hand. Reads
// GET /api/admin/sources (src/server/sources.ts); everyone else gets 403 and sees nothing.
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useApi } from "@/lib/api"

type Row = { source: string; kind: "go" | "utm" | "direct"; clicks: number | null; signups: number; firstMessage: number; firstBuild: number; firstRun: number; active7to14: number }

export function AdminSources() {
  const rows = useApi<{ sources: Row[] }>("admin/sources").data?.sources
  if (!rows) return null
  const num = "text-right tabular-nums"
  return (
    <section className="flex flex-col gap-2.5">
      <h2 className="text-sm font-medium">Where people came from<span className="ml-2 font-normal text-muted-foreground">Only you see this: one row per link or source</span></h2>
      <div className="rounded-xl border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Source</TableHead>
              <TableHead className={num}>Clicks</TableHead>
              <TableHead className={num}>Sign-ups</TableHead>
              <TableHead className={num}>First message</TableHead>
              <TableHead className={num}>First build</TableHead>
              <TableHead className={num}>First run</TableHead>
              <TableHead className={num}>Active days 7 to 14</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map(r => (
              <TableRow key={r.source}>
                <TableCell className="font-medium">{r.source}{r.kind === "go" && <span className="ml-2 text-xs font-normal text-muted-foreground">/go/{r.source}</span>}</TableCell>
                <TableCell className={num}>{r.clicks ?? "-"}</TableCell>
                <TableCell className={num}>{r.signups}</TableCell>
                <TableCell className={num}>{r.firstMessage}</TableCell>
                <TableCell className={num}>{r.firstBuild}</TableCell>
                <TableCell className={num}>{r.firstRun}</TableCell>
                <TableCell className={num}>{r.active7to14}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </section>
  )
}
