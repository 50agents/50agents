// The one Back button: top left of every screen that is not reached from the navigation, always to the previous screen.
import { ChevronLeft } from "lucide-react"
import { Button } from "@/components/ui/button"
import { back, usePath } from "@/lib/router"
import { useIsMobile } from "@/hooks/use-mobile"
import { isRoot, parentOf } from "@/features/all"

export function BackButton({ fallback }: { fallback?: string }) {
  const path = usePath(), phone = useIsMobile()
  return (
    <Button variant="ghost" size="icon" className="-ml-2 shrink-0" onClick={() => back(fallback ?? parentOf(path, phone))} aria-label="Back">
      <ChevronLeft className="size-5" />
    </Button>
  )
}

/** Whether this screen shows Back: every screen not reached from the navigation. */
export function useNeedsBack() {
  const path = usePath(), phone = useIsMobile()
  return !isRoot(path, phone)
}
