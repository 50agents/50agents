// An app on Agents' pages: it draws its own page (its views on the rail, full-width boards, page.tsx) and its own face,
// its crew, wherever an app is drawn (AppFace in crew-view.tsx).
import type { KindScreens } from "@/features/agents/parts"
import { AppFace } from "./crew-view"
import { AppPage } from "./page"

export default { kind: "app", Page: AppPage, Face: AppFace } satisfies KindScreens
