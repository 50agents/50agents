// Connect: asks the person to connect an app that the task needs and is not connected yet, or another account of one.
import type { WidgetSchema } from "../../types"
export default {
  type: "connect",
  description: "When a task needs an app that is not connected: name the app (its usual name, like Gmail or HubSpot) and why it is needed. When the person wants a different account of an app already connected, or to switch or update which account is used, show a new card with \"another\": true (never point back to an earlier card): it lists the accounts already there and connects a new one.",
  props: { type: "object", required: ["app"], properties: { app: { type: "string" }, why: { type: "string" }, another: { type: "boolean" } } },
} satisfies WidgetSchema
