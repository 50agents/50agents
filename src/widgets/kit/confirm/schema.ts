// Confirm: one action waiting for a yes, before anything is sent, spent or changed.
import type { WidgetSchema } from "../../types"
export default {
  type: "confirm",
  description: "Ask approval before one action that sends, spends, deletes or changes access. Say exactly what will happen. Approve or Decline comes back to you as a message.",
  props: { type: "object", required: ["title"], properties: { title: { type: "string", description: "What will happen, e.g. Send this email to 3 leads" }, detail: { type: "string" }, approve: { type: "string", description: "Button label, default Approve" } } },
} satisfies WidgetSchema
