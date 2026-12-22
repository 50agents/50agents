// Agent: a card to open the agent, with a version line and Undo when a change was just made (Undo calls our server).
import { AgentChip } from "@/features/agents/parts"
import type { WidgetView } from "../../types"

const View: WidgetView<{ id: string; version?: number }> = ({ props }) => <AgentChip id={props.id} version={props.version} />
export default View
