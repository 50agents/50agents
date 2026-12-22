// Transfer (X7, D362): an ask that belongs in another chat, carried there on the person's tap. Only ever made by a tool (transfer_ask), which checks the
// target on our server; a model never writes one.
import type { WidgetSchema } from "../../types"
export default {
  type: "transfer",
  description: "An ask that belongs in another chat (Captain's, or one AI agent, automation or app's own), with a button that opens it with the ask already sent. Only as transfer_ask returns it.",
  props: { type: "object", required: ["ask", "to", "from", "why"], properties: {
    ask: { type: "string", description: "The person's own words, at most 4,000 characters" },
    to: { type: "object", description: "Captain ({ kind: captain }) or one thing ({ kind: thing, thing: agent | automation | app, id })" },
    toName: { type: "string", description: "The target's own name, filled in by the server" },
    from: { type: "object", description: "Where the ask came from: { kind, id?, name? }, set by the server" },
    why: { type: "string", description: "One line on why it is not answered here" },
  } },
} satisfies WidgetSchema
