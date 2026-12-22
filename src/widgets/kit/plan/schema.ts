// Plan: the steps of something that keeps running, for the person to approve before it is built.
import type { WidgetSchema } from "../../types"
export default {
  type: "plan",
  description: "A list of steps to agree on, for something that is neither a one-off task nor an agent (agents, browser agents and automations come from draft_agent as agent_plan). Never for a one-off task.",
  props: { type: "object", required: ["title", "steps"], properties: { title: { type: "string" }, summary: { type: "string" }, steps: { type: "array", items: { type: "string" } }, apps: { type: "array", items: { type: "string" } }, asksFirst: { type: "array", items: { type: "string" }, description: "What it asks before doing" } } },
} satisfies WidgetSchema
