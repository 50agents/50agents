// Result: the receipt after something was done: what, where, and a link to see it.
import type { WidgetSchema } from "../../types"
export default {
  type: "result",
  description: "After you did something: what was done, where (the app or place), and a link to see it if there is one.",
  props: { type: "object", required: ["title"], properties: { title: { type: "string" }, where: { type: "string" }, detail: { type: "string" }, url: { type: "string" }, ok: { type: "boolean", description: "false when it failed" } } },
} satisfies WidgetSchema
