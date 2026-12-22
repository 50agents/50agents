// Choices: a few short answers the person taps instead of typing.
import type { WidgetSchema } from "../../types"
export default {
  type: "choices",
  description: "A question with 2 to 5 short answers to tap. Use when you need one decision before going on. The tap comes back to you as the person's message.",
  props: { type: "object", required: ["options"], properties: { question: { type: "string" }, options: { type: "array", items: { type: "string" }, maxItems: 5 } } },
} satisfies WidgetSchema
