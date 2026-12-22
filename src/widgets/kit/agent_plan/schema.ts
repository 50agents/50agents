// Agent plan: an agent Chief drafted, to build with a tap. Drawn from our server; the Build tap calls the Agents API itself.
import type { WidgetSchema } from "../../types"
export default {
  type: "agent_plan",
  description: "Only exactly as the draft_agent tool returns it. Never write one yourself. It shows the plan for an agent and its Build it button; the person's tap builds it (it calls our server itself, not you), then the card shows it being built and going live.",
  props: { type: "object", required: ["id"], properties: { id: { type: "string" } } },
} satisfies WidgetSchema
