// Apps' own screen: one plan, full page (the phone's "See it" from Chief's card, and a link to any plan). It opens with
// the ask it came from, so it is clear how you got here. The apps themselves live on Agents' pages (/agents/:id), drawn
// by agent-kind.tsx; apps are made only through Chief (build_app, build mode).
import { BackButton } from "@/components/back"
import type { ClientFeature } from "@/features/types"
import { Face, LEAD } from "@/face"
import { CHIEF } from "@/lib/product"
import AppPlan, { Canvas, useDraft } from "@/widgets/kit/app_plan/view"
import { useWide } from "@/hooks/use-wide"

function Plan({ params }: { params: Record<string, string> }) {
  const wide = useWide(), d = useDraft(params.id).data
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 py-4 md:px-6 md:py-6">
      <BackButton fallback="/chief" />
      {d && <div className="flex max-w-xl flex-col gap-3">
        <p className="ml-auto max-w-[85%] rounded-2xl bg-muted px-3.5 py-2 text-sm">{d.ask}</p>
        <p className="flex items-start gap-2.5 text-sm"><Face m={LEAD} size={22} /><span>{d.app ? `${d.name} is built.` : `Here is the app I'd make for that. Nothing is made until you tap Build it.`} <span className="text-muted-foreground">({CHIEF})</span></span></p>
      </div>}
      {wide ? <div className="grid grid-cols-[360px_minmax(0,1fr)] items-start gap-8"><AppPlan props={{ id: params.id }} act={() => history.back()} /><Canvas props={{ id: params.id }} /></div>
        : <AppPlan props={{ id: params.id }} act={() => history.back()} />}
    </div>
  )
}

import { Tour } from "./tour"

export default { screens: [{ path: "/apps/plans/:id", Component: Plan }, { path: "/apps/tour", Component: Tour, full: true }] } satisfies ClientFeature
