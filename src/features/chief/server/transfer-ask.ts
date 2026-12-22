// transfer_ask (X7, D362): Captain's own tool for an ask that belongs in one AI agent, automation or app's own chat. It makes a `transfer` card the
// person taps; nothing is sent by it. The target is checked on our server (`src/server/transfer.ts`, P70): a model's id is never used as it is, `from`
// is Captain's, set here, and the ask is cut to what a thing's chat takes.
import { tool } from "@/server/tools"
import { makeTransfer, type Lookup } from "@/server/transfer"

export const TRANSFER_ASK = "transfer_ask"
export const TRANSFER_ASK_DESCRIPTION = "Makes a card that opens one AI agent, automation or app's own chat with the person's ask already sent, when the person asks for it ('ask Invoice chaser to…') or its own chat is the better place. Nothing is sent until they tap it. Show the card exactly as it came."
export const transferAskTool = () => tool("chief", TRANSFER_ASK, TRANSFER_ASK_DESCRIPTION, {
  ask: { type: "string", description: "The person's own words for that chat, at most 4,000 characters" },
  thing: { type: "string", enum: ["agent", "automation", "app"], description: "Its kind: agent (an AI agent or browser agent), automation or app. Never its name" },
  id: { type: "string", description: "Its id from your lists (the agent-… or app id), never its name and never made up" },
  why: { type: "string", description: "One line on why its own chat is the place" },
}, ["ask", "thing", "id"])

/** The tool's answer: the card to show as it came, or a plain reason, never an id that was not checked. */
export function transferAsk(body: { ask?: unknown; thing?: unknown; id?: unknown; why?: unknown }, lookup: Lookup) {
  const t = makeTransfer({ ask: body.ask, why: body.why, to: { kind: "thing", thing: body.thing, id: body.id } }, { kind: "captain", name: "Captain" }, lookup)
  if (typeof t === "string") return { ok: false, error: t, next: "Fix the call and try once more. If it still fails, tell the person in one line; never make the change yourself instead, they asked for its own chat." }
  return { ok: true, widget: { type: "transfer", props: t }, next: "Show this widget exactly as it came, with one line around it. Nothing is sent until the person taps it." }
}
