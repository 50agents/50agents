// The one viaSocket client. Server only: the secret and every script_id stay here.
import { ViaSocket, type UserScope } from "viasocket-apps"
import { READY, VS } from "./env"
import { legacy, ws } from "./workspace"

/** The viaSocket user of the workspace this code runs for: every connection, thread and memory of that business sits under it. */
export const workspaceId = () => ws().vsUser
/** The legacy workspace's viaSocket user. Prefer workspaceId(): this one ignores who is asking. */
export const WORKSPACE_ID = legacy().vsUser

let client: ViaSocket | undefined
export function viasocket(): ViaSocket {
  if (!READY) throw new Error("viaSocket keys missing: run `npx -y viasocket-apps setup` in app/")
  return (client ??= new ViaSocket(VS))
}
/** Calls made for the current workspace: AI, connections, memory, flows. */
export const workspace = (): UserScope => viasocket().user(workspaceId())
