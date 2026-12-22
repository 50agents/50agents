// Form: a few fields to fill in at once, instead of asking one question per message.
import type { WidgetSchema } from "../../types"
export default {
  type: "form",
  description: "When you need several details at once. Fields: select (one of options; up to 6 short ones show as taps), multiselect (several of options, as a checklist: columns to include, people to tell), date, time, datetime (a pick, never typed), or text, number, email, long text only where no options fit. The filled values come back to you as a message (a multiselect as a list separated by \", \", or by \"; \" when a picked option has a comma in it, a date as YYYY-MM-DD, a time as HH:MM).",
  props: { type: "object", required: ["fields"], properties: { title: { type: "string" }, submit: { type: "string" }, fields: { type: "array", items: { type: "object", required: ["name", "label"], properties: { name: { type: "string" }, label: { type: "string" }, kind: { type: "string", enum: ["text", "number", "email", "longtext", "select", "multiselect", "date", "time", "datetime"] }, options: { type: "array", items: { type: "string" } }, value: { type: "string" } } } } } },
} satisfies WidgetSchema
