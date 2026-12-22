// App plan: an app planned in build mode (Apps' build_app), to build with a tap. Drawn from our server; the Build tap calls the Apps API itself.
import type { WidgetSchema } from "../../types"
export default {
  type: "app_plan",
  description: "Only exactly as a tool returns it (build mode shows it inside app_build). Never write one yourself. It shows the plan for an app (its lists, screens and numbers) and its Build it button; the person's tap builds it (it calls our server itself, not you).",
  props: { type: "object", required: ["id"], properties: { id: { type: "string" } } },
} satisfies WidgetSchema
