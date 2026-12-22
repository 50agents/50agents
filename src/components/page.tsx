// Every screen's frame: its title, a line under it, actions on the right, and the width its content needs.
// Desktop uses the width; a phone gets one column with a 16px gutter.
import type { ReactNode } from "react"
import { cn } from "@/lib/utils"
import { BackButton, useNeedsBack } from "@/components/back"

const WIDTH = { wide: "max-w-6xl", read: "max-w-3xl", full: "max-w-none" }

export function Page({ title, description, actions, width = "wide", back, className, children }: {
  title: ReactNode
  description?: ReactNode
  /** Buttons or a search box, top right on desktop, under the title on a phone. */
  actions?: ReactNode
  /** wide: lists, grids and a list with a detail panel (most screens). read: one long text or form. full: boards and wide tables. */
  width?: keyof typeof WIDTH
  /** Back's fallback when the person came straight here. Back itself shows by the rule in D193; false hides it. */
  back?: string | false
  className?: string
  children: ReactNode
}) {
  const needsBack = useNeedsBack() && back !== false
  return (
    <div className={cn("mx-auto w-full px-4 py-4 md:px-8 md:py-8", WIDTH[width], className)}>
      <header className="mb-5 flex flex-wrap items-end justify-between gap-3 md:mb-8">
        <div className="flex min-w-0 items-start gap-1">
          {needsBack && <BackButton fallback={back || undefined} />}
          <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight md:text-2xl">{title}</h1>
          {description && <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{description}</p>}
          </div>
        </div>
        {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
      </header>
      {children}
    </div>
  )
}
