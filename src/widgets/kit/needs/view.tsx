// Needs you in a chat: one item from any feature, read and answered through the Needs you API itself, so only the
// person's tap answers it (the kit's one exception, see src/widgets/CLAUDE.md). The card lives with its feature.
import { useApi } from "@/lib/api"
import { NeedView, type Need } from "@/features/needs/card"
import type { WidgetView } from "../../types"

const View: WidgetView<{ id: string }> = ({ props, act }) => {
  const q = useApi<Need>(`needs/${String(props.id)}`, { every: 3_000 })
  if (q.isLoading) return <p className="text-sm text-muted-foreground">Loading…</p>
  if (!q.data) return <p className="text-sm text-muted-foreground italic">This request is no longer here.</p>
  // A decline note reaches Chief as the person's own message in this chat ("choose" sends text as typed).
  return <NeedView key={q.data.id} need={q.data} compact say={text => void act("choose", text)} />
}
export default View
