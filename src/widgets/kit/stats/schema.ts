// Stats: a few numbers that matter, each with a label.
import type { WidgetSchema } from "../../types"
export default {
  type: "stats",
  description: "2 to 4 key numbers, each with a short label and an optional note (period or change).",
  props: { type: "object", required: ["items"], properties: { items: { type: "array", items: { type: "object", required: ["label", "value"], properties: { label: { type: "string" }, value: { type: "string" }, note: { type: "string" } } } } } },
} satisfies WidgetSchema
