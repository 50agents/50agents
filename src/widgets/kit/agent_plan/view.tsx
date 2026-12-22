// Agent plan: the plan card in the chat, which becomes the build and then "live" (Agents' PlanCard). On desktop its
// Canvas shows the agent taking shape right of Chief's chat. Build is the person's tap to our server, never a message.
import { PlanCanvas, PlanCard, useDraft } from "@/features/agents/parts"
import { isBuild } from "@/features/agents/build"
import { useShownBeside } from "../../beside"
import type { WidgetCanvas, WidgetView } from "../../types"

const View: WidgetView<{ id: string }> = ({ props, act }) => <PlanCard id={props.id} onChange={() => act("change", props.id)} short={useShownBeside("agent_plan", props.id)} />
export default View
export const Canvas: WidgetCanvas<{ id: string }> = ({ props }) => <PlanCanvas id={props.id} />
/** A build (Chief's build mode, D201; the shape of `WidgetBuild` in ../../types): true while the plan waits for its Build
 *  tap and while the agent is being built (also when a build step waits on the person, an app to connect); false once
 *  it is live, when the plan was replaced by a newer one, and until the plan has loaded (an old chat never flashes). */
export const useBuild = ({ id }: { id: string }): boolean => isBuild(useDraft(id).data)
