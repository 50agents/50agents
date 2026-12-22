// Chart (X5, D364): a line, bars or a pie from numbers Captain already has, in the chat.
import type { WidgetSchema } from "../../types"
export default {
  type: "chart",
  description: "A line, bars or a pie from 2 to 12 numbers you already have: a tool's answer, a web page you cite, or the person's own words. Never made-up numbers. Line for a value over time, bars to compare, pie for shares of a whole.",
  props: {
    type: "object", required: ["title", "kind", "points"],
    properties: {
      title: { type: "string" },
      kind: { type: "string", enum: ["line", "bars", "pie"] },
      points: { type: "array", minItems: 2, maxItems: 12, items: { type: "object", required: ["label", "value"], properties: { label: { type: "string" }, value: { type: "number" } } } },
      unit: { type: "string", enum: ["count", "money", "percent"] },
      currency: { type: "string" },
      note: { type: "string" },
    },
  },
} satisfies WidgetSchema
