// Table: rows and columns in a bordered box. Where the table has under 512 px (a phone, a narrow chat beside a panel) each row is a card of its own (Captain step 8, D329): the first
// cell as its title, the rest as label and value lines, so nothing is cut or scrolled sideways.
// Short columns (#, prices, yes/no) stay as narrow as their content; long ones share the rest.
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { cn } from "@/lib/utils"
import { inline } from "../../inline"
import type { WidgetView } from "../../types"

const View: WidgetView<{ title?: string; columns: string[]; rows: string[][] }> = ({ props }) => {
  const short = props.columns.map((c, j) => Math.max(c.length, ...props.rows.map(r => String(r[j] ?? "").length)) <= 12)
  const cell = (j: number) => cn("px-3 py-2.5 align-top first:pl-4 last:pr-4", short[j] ? "w-px whitespace-nowrap" : "min-w-40 whitespace-normal")
  return (
    <div className="@container flex flex-col gap-2">
      {props.title && <p className="text-sm font-medium">{props.title}</p>}
      <ul className="flex flex-col gap-2 @lg:hidden">
        {props.rows.map((r, i) => (
          <li key={i} className="rounded-xl border bg-card px-4 py-3">
            <p className="text-sm font-medium">{inline(String(r[0] ?? ""))}</p>
            {props.columns.length > 1 && <dl className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
              {props.columns.slice(1).map((c, j) => String(r[j + 1] ?? "").trim() ? <div key={j} className="contents"><dt className="text-muted-foreground">{c}</dt><dd className="min-w-0 break-words">{inline(String(r[j + 1]))}</dd></div> : null)}
            </dl>}
          </li>
        ))}
      </ul>
      <div className="hidden overflow-hidden rounded-xl border @lg:block">
        <Table>
          <TableHeader><TableRow className="bg-muted/50 hover:bg-muted/50">{props.columns.map((c, j) => <TableHead key={j} className={cn(cell(j), "h-auto align-middle")}>{c}</TableHead>)}</TableRow></TableHeader>
          <TableBody>{props.rows.map((r, i) => <TableRow key={i}>{props.columns.map((_, j) => <TableCell key={j} className={cn(cell(j), j === 0 && "font-medium")}>{inline(String(r[j] ?? ""))}</TableCell>)}</TableRow>)}</TableBody>
        </Table>
      </div>
    </div>
  )
}
export default View
