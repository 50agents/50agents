// Open: a button that takes the person to a screen in 50agents, where they change what Chief cannot change for them.
import type { WidgetSchema } from "../../types"
export default {
  type: "open",
  description: "A button to a 50agents screen (from the list of screens you were given), when the person should see or change something there. Say what they will do there.",
  props: { type: "object", required: ["label", "path"], properties: { label: { type: "string", description: "Button text, e.g. Open Connections" }, path: { type: "string", description: "A screen path from your list, e.g. /connections" }, why: { type: "string" } } },
} satisfies WidgetSchema
