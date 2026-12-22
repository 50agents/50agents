// Home: Captain's box on top, then the features' blocks. Desktop: two columns (main, side). Phone: one column.
import type { ComponentType } from "react"
import { Home as HomeIcon } from "lucide-react"
import { Face, type Member } from "@/face"
import { useApi } from "@/lib/api"
import type { ClientFeature } from "@/features/types"
import { features } from "@/features/all"
import { HomeComposer } from "@/features/chief/home"
import { useWide } from "@/hooks/use-wide"
import { Wordmark } from "@/logo"
import { placeHome } from "./layout"

// worked out on first use: `features` imports this file, so it is not ready while this module loads
let placedOnce: ReturnType<typeof placeHome<ComponentType>> | undefined
const getPlaced = () => (placedOnce ??= placeHome(features.flatMap(f => (f.Home ? [f.Home] : []))))

// The crew asleep on an empty workspace: four that look good together, standing close. Varied shapes and colours,
// one browser agent, plain blobs (kind "ai": no automation badge), eyes shut.
const SLEEPERS: Member[] = [["writer", "ai"], ["sprout", "ai"], ["scout", "browser"], ["rosa", "ai"]].map(([id, kind]) => ({ id, name: id, kind }) as Member)

/** Empty: one big dormant line, a small dormant crew above it. */
function Dormant() {
  return (
    <div className="mt-6 mb-5 md:mt-6 md:mb-11">
      <div className="flex items-end gap-2 md:gap-3">
        {SLEEPERS.map(m => <span key={m.id} className="inline-flex"><Face m={m} size={40} mood="sleep" className="md:hidden" /><Face m={m} size={60} mood="sleep" className="hidden md:inline-flex" /></span>)}
      </div>
      <p className="mt-5 max-w-xl text-[22px] leading-tight font-semibold tracking-tight text-muted-foreground/70 md:text-[40px] md:leading-[1.15]">Your crew is asleep until you ask for something.</p>
    </div>
  )
}

function Home() {
  const wide = useWide(), placed = getPlaced()
  // empty until the first agent, app or automation is made (or being built)
  const agents = useApi<{ agents: unknown[] }>("agents", { every: 10_000 }).data
  const empty = !!agents && !agents.agents.length
  // D240: the welcome is off, so a first-timer gets one plain line; it goes once they have sent Captain a message
  const first = useApi<{ firstTimer?: boolean }>("onboarding", { every: 15_000 }).data?.firstTimer
  return (
    <div className="mx-auto w-full max-w-6xl px-4 pt-2 pb-8 md:px-14 md:pt-11 md:pb-14">
      <h1 className="sr-only">Home</h1>
      {/* the phone has no sidebar: the wordmark on top; the box is the header, not pinned (the tab bar is the only pinned bar) */}
      <div className="py-1.5 md:hidden"><Wordmark size={24} /></div>
      {empty && <Dormant />}
      {first && <p className="mt-3.5 max-w-xl text-sm text-muted-foreground md:mt-0">Tell Captain what you want done, in your own words. It sets it up and connects your apps.</p>}
      <div className={empty ? "" : "mt-3.5 md:mt-0"}><HomeComposer ideas={!empty} /></div>
      {placed.top.length > 0 && <div className="mt-3 flex flex-col gap-7 empty:hidden">{placed.top.map(({ Component }, i) => <Component key={i} />)}</div>}
      {wide ? (
        <div className="mt-11 grid grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] gap-12">
          <div className="flex min-w-0 flex-col gap-9">{placed.main.map(({ Component }, i) => <Component key={i} />)}</div>
          <div className="flex min-w-0 flex-col gap-9">{placed.side.map(({ Component }, i) => <Component key={i} />)}</div>
        </div>
      ) : (
        <div className="mt-7 flex flex-col gap-7">{placed.phone.map(({ Component }, i) => <Component key={i} />)}</div>
      )}
    </div>
  )
}

export default {
  screens: [{ path: "/", Component: Home }],
  nav: [{ label: "Home", path: "/", icon: <HomeIcon />, group: "main", order: 0 }],
} satisfies ClientFeature
