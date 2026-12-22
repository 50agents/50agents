// Builds an AI tool that viaSocket calls on our server, at /hooks/<feature>/<name>. Its header says which workspace it serves.
import type { AiTool } from "viasocket-apps"
import { createHash, timingSafeEqual } from "node:crypto"
import { HOOK_SECRET, PUBLIC_URL, hookSign } from "./env"
import { getWorkspace, legacy, LEGACY, ws, type Workspace } from "./workspace"

/** The header value for the current workspace's tools (checked by /hooks in index.ts). */
export const hookHeader = (id = ws().id) => (id === LEGACY ? HOOK_SECRET : `${id}.${hookSign(id)}`)

const same = (a = "", b = "") => !!a && !!b && timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest())
/** The workspace a tool call is for, from its header; null refuses it. The id alone is never trusted: its signature must match. */
export function workspaceOfHook(h: string): Workspace | null {
  if (same(h, HOOK_SECRET)) return legacy()
  const dot = h.lastIndexOf(".")
  if (dot <= 0) return null
  const id = h.slice(0, dot)
  return id !== LEGACY && same(h.slice(dot + 1), hookSign(id)) ? getWorkspace(id) : null
}

/** A header that opens only one AI agent's own wake and call routes (security review, 21 Nov): baked into the viaSocket flows
 *  that call an agent, in place of the workspace's hook header, so a flow's code can never reach any other tool.
 *  "<workspace>.<agent>.<signature>"; checked by /hooks in index.ts with `workspaceOfAgentHook`. */
export const agentHookHeader = (agent: string, id = ws().id) => `${id}.${agent}.${hookSign(`agent:${id}:${agent}`)}`
/** The workspace an agent-scoped header opens: only on that agent's own /hooks/agents/wake/<agent> or /call/<agent>; else null. */
export function workspaceOfAgentHook(h: string, path: string): Workspace | null {
  const m = /^\/hooks\/agents\/(?:wake|call)\/([A-Za-z0-9_-]{1,64})$/.exec(path)
  const parts = h.split(".")
  if (!m || parts.length !== 3) return null
  const [id, agent, sig] = parts
  if (agent !== m[1] || !same(sig, hookSign(`agent:${id}:${agent}`))) return null
  return id === LEGACY ? legacy() : getWorkspace(id)
}

/** A header that opens only one draft's catch route (D334, 26 Nov): baked into the viaSocket flow that passes a form's test
 *  entry on, in place of the workspace's hook header. "<workspace>.<draft>.<signature>"; checked by /hooks in index.ts with
 *  `workspaceOfCatchHook`. It only finds the workspace; the route also needs the draft's own random secret. */
export const catchHookHeader = (draft: string, id = ws().id) => `${id}.${draft}.${hookSign(`catch:${id}:${draft}`)}`
export const CATCH_PATH = /^\/hooks\/automations\/catch\/([A-Za-z0-9_-]{1,64})$/
/** The workspace a catch header opens: only on that draft's own /hooks/automations/catch/<draft>; else null. */
export function workspaceOfCatchHook(h: string, path: string): Workspace | null {
  const m = CATCH_PATH.exec(path)
  const parts = h.split(".")
  if (!m || parts.length !== 3) return null
  const [id, draft, sig] = parts
  if (draft !== m[1] || !same(sig, hookSign(`catch:${id}:${draft}`))) return null
  return id === LEGACY ? legacy() : getWorkspace(id)
}

/** A header that opens only one automation's tool route (D375, 29 Nov): baked into the viaSocket flow whose step calls one of
 *  the person's own APIs through us, in place of the workspace's hook header. "<workspace>.<automation>.<signature>"; checked
 *  by /hooks in index.ts with `workspaceOfToolHook`. It only finds the workspace; the route also needs the automation's own
 *  random key, which changes each time its flows are built. */
export const toolHookHeader = (automation: string, id = ws().id) => `${id}.${automation}.${hookSign(`tool:${id}:${automation}`)}`
export const TOOL_PATH = /^\/hooks\/automations\/tool\/([A-Za-z0-9_-]{1,64})$/
/** The workspace a tool header opens: only on that automation's own /hooks/automations/tool/<automation>; else null. */
export function workspaceOfToolHook(h: string, path: string): Workspace | null {
  const m = TOOL_PATH.exec(path)
  const parts = h.split(".")
  if (!m || parts.length !== 3) return null
  const [id, automation, sig] = parts
  if (automation !== m[1] || !same(sig, hookSign(`tool:${id}:${automation}`))) return null
  return id === LEGACY ? legacy() : getWorkspace(id)
}

export function tool(feature: string, name: string, description: string, fields: AiTool["fields"] = {}, requiredParams: string[] = []): AiTool {
  return { name, description, url: `${PUBLIC_URL}/hooks/${feature}/${name}`, method: "POST", headers: { "x-50agents-hook": hookHeader() }, fields, requiredParams }
}
