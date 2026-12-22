// The one detail panel (D193: "use proper buttons ... like we used in other side panels"), modelled on Connections':
// on desktop a sticky panel beside the list, on a phone a sheet; a header with the thing, its state and its main actions;
// calm sections of bordered rows; the destructive action alone at the bottom. Every feature's detail uses these.
import type { ReactNode } from "react"
import { X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet"
import { useWide } from "@/hooks/use-wide"
import { cn } from "@/lib/utils"

/** Put it beside the list in a `lg:grid-cols-[minmax(0,1fr)_400px]` grid; it renders nothing on desktop when closed. */
/** `className` adjusts the desktop panel, e.g. `max-h-full` inside a fixed-height board. */
export function DetailPanel({ open, onClose, label, className, children }: { open: boolean; onClose: () => void; label: string; className?: string; children: ReactNode }) {
  const wide = useWide()
  if (wide) return open ? (
    <aside className={cn("sticky top-4 max-h-[calc(100vh-2rem)] overflow-y-auto rounded-xl border bg-background", className)} aria-label={label}>
      <Button variant="ghost" size="icon-sm" className="absolute top-3 right-3" onClick={onClose} aria-label="Close"><X /></Button>
      {children}
    </aside>
  ) : null
  return (
    <Sheet open={open} onOpenChange={o => !o && onClose()}>
      <SheetContent className="gap-0 overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        <SheetTitle className="sr-only">{label}</SheetTitle>
        <SheetDescription className="sr-only">{label}</SheetDescription>
        {children}
      </SheetContent>
    </Sheet>
  )
}

/** The top of a detail: what it is (with its icon or face), a line under it, its state, and the main actions (one primary first). */
export function DetailHeader({ icon, title, subtitle, state, actions }: { icon?: ReactNode; title: ReactNode; subtitle?: ReactNode; state?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="flex flex-col gap-5 p-6 pb-8">
      <div className="flex items-center gap-4 pr-8">
        {icon}
        <div className="min-w-0">
          <h2 className="text-lg font-semibold break-words">{title}</h2>
          {subtitle && <p className="text-sm break-words text-muted-foreground">{subtitle}</p>}
        </div>
      </div>
      {state && <div className="flex items-center gap-2 text-sm">{state}</div>}
      {actions && <div className="grid gap-2 sm:grid-cols-2 [&>*:only-child]:sm:col-span-2">{actions}</div>}
    </header>
  )
}

/** The sections under the header, evenly spaced. */
export const DetailBody = ({ children }: { children: ReactNode }) => <div className="flex flex-col gap-8 px-6 pb-8">{children}</div>

/** A titled block: a small heading, then its content in one bordered group of rows (or `bare` for free content). */
export function DetailSection({ title, note, bare, children }: { title: string; note?: ReactNode; bare?: boolean; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2.5">
      <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{title}</h3>
      {bare ? children : <div className="divide-y rounded-xl border">{children}</div>}
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
    </section>
  )
}

/** One row in a section: the label on the left, the value on the right. */
export const DetailRow = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex items-baseline justify-between gap-4 px-4 py-3 text-sm">
    <span className="shrink-0 text-muted-foreground">{label}</span>
    <span className="min-w-0 text-right break-words">{children}</span>
  </div>
)

/** The destructive action (Remove, Forget, Delete), alone at the bottom, full width. Confirm first unless it can be undone. */
export const DangerButton = ({ children, onClick, disabled }: { children: ReactNode; onClick: () => void; disabled?: boolean }) => (
  <Button variant="destructive" className="w-full" onClick={onClick} disabled={disabled}>{children}</Button>
)
