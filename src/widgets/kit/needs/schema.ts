// Needs you: one thing waiting for the person's yes, settled right here through the server (never through a message to the AI).
import type { WidgetSchema } from "../../types"
export default {
  type: "needs",
  description: "Only when a tool answers with it: one thing waiting for the person's yes (an action in an app, a price, a policy). Copy the id it gave; never make one up. The card settles through the Needs you API itself, not through a message to you, so only the person's tap can answer it.",
  props: { type: "object", required: ["id"], properties: { id: { type: "string", description: "The id the tool gave, like need-…" } } },
} satisfies WidgetSchema
