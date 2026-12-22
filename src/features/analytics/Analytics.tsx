// Mounted once in src/main.tsx. Starts analytics after the app has painted; renders nothing.
import { useEffect } from "react"
import { startAnalytics } from "./posthog"

export default function Analytics() {
  useEffect(() => { const t = setTimeout(() => void startAnalytics(), 1500); return () => clearTimeout(t) }, [])
  return null
}
