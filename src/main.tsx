import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { QueryClientProvider } from "@tanstack/react-query"
import { queryClient } from "@/lib/api"
import App from "./App"
import Analytics from "@/features/analytics/Analytics"
import "./index.css"

createRoot(document.getElementById("root")!).render(
  <StrictMode><QueryClientProvider client={queryClient}><App /><Analytics /></QueryClientProvider></StrictMode>,
)
