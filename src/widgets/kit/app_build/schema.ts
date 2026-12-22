// App build: build mode for an app (Apps' build_app). Drawn from our server; its taps answer the build itself.
import type { WidgetSchema } from "../../types"
export default {
  type: "app_build",
  description: "Only exactly as the build_app tool returns it. Never write one yourself. It is build mode for an app: what is known, the open questions as taps, the app taking shape, and its Build it button. Its taps answer the build itself (it calls our server) and also come back to you as the person's message.",
  props: { type: "object", required: ["id"], properties: { id: { type: "string" } } },
} satisfies WidgetSchema
