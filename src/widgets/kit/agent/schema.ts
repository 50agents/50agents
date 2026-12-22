// Agent: one agent as a card (face, name, what it is doing), with a change just made and its Undo.
import type { WidgetSchema } from "../../types"
export default {
  type: "agent",
  description: "One agent as a card the person taps to open. Show it exactly as the change_agent tool returns it (with its version, which has Undo), or with just the id to point at an agent.",
  props: { type: "object", required: ["id"], properties: { id: { type: "string" }, version: { type: "number" } } },
} satisfies WidgetSchema
