// Table: rows and columns, for comparing things side by side.
import type { WidgetSchema } from "../../types"
export default {
  type: "table",
  description: "A comparison or any data with columns. Keep cells short; at most 6 columns.",
  props: { type: "object", required: ["columns", "rows"], properties: { title: { type: "string" }, columns: { type: "array", items: { type: "string" } }, rows: { type: "array", items: { type: "array", items: { type: "string" } } } } },
} satisfies WidgetSchema
