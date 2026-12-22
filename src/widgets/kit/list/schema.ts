// List: rows of things, each with a title, a line under it and an optional link.
import type { WidgetSchema } from "../../types"
export default {
  type: "list",
  description: "Several items (emails, leads, pages, sources), each with a title, an optional line under it and an optional https link.",
  props: { type: "object", required: ["items"], properties: { title: { type: "string" }, items: { type: "array", items: { type: "object", required: ["title"], properties: { title: { type: "string" }, sub: { type: "string" }, url: { type: "string" } } } } } },
} satisfies WidgetSchema
