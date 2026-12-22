// Who may use a connection, in the words the screen shows (apps-1k). Pure, so it is tested without a browser.
import { CHIEF } from "@/lib/product"

/** The line under "Who may use it": null is the whole workspace; an empty list is limited to no agent, never open to all. */
export const whoNote = (access: string[] | null) => access === null ? `${CHIEF} and every agent can use it.`
  : access.length ? `Only the agents ticked use it. ${CHIEF} and other agents do not.` : "No agent may use it now. Tick one, or choose Whole workspace."
