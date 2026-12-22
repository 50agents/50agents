// Desktop from 1024px: where detail opens in a panel beside the list instead of a sheet.
import { useEffect, useState } from "react"

export function useWide() {
  const q = "(min-width: 1024px)"
  const [wide, setWide] = useState(() => window.matchMedia(q).matches)
  useEffect(() => { const m = window.matchMedia(q); const on = () => setWide(m.matches); m.addEventListener("change", on); return () => m.removeEventListener("change", on) }, [])
  return wide
}
