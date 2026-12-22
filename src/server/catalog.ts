// viaSocket's public catalog (catalog.versions) is served from an edge copy kept up to three days (cache-control
// max-age=259200), so an action viaSocket has just shipped shows in a person's own listing (user.listActions) days before
// it shows here. P155, 1 Dec 2026: Sheets "Add Chart" and Docs "Insert Image" were in the listing, but the catalog still
// said 23 and 7 actions, so the builder and Captain found the action and then read it as having no fields at all.
// `versionsWith` asks for the copy as usual; when the action asked for is not in it, it reads the catalog once more past
// the edge copy. A real miss (a wrong key) costs one extra read, kept by the caller's own cache. Server only.
import { viasocket } from "./viasocket"

const PLUGINS = "https://plug-service.viasocket.com/api/v1/plugins"

type Row = { key: string; input_schema?: unknown; [k: string]: unknown }
export type Versions = { service: { name?: string; [k: string]: unknown }; actions: Row[]; triggers: Row[] } | null

type Deps = {
  versions: (serviceId: string) => Promise<Versions>
  /** The catalog read past any shared copy; null when it cannot be read. */
  fresh: (serviceId: string) => Promise<Versions>
}

const real: Deps = {
  versions: serviceId => viasocket().catalog.versions(serviceId) as unknown as Promise<Versions>,
  fresh: async serviceId => {
    try {
      const r = await fetch(`${PLUGINS}/${encodeURIComponent(serviceId)}/actions?fresh=${Date.now()}`, { signal: AbortSignal.timeout(8_000) })
      if (!r.ok) return null
      const data = await r.json() as { service?: unknown; data?: { service?: unknown } } & Record<string, unknown>
      const body = (data && "service" in data ? data : data?.data) as { service?: { name?: string }; actions?: Row[]; triggers?: Row[] } | undefined
      if (!body?.service?.name) return null
      return { service: body.service, actions: Array.isArray(body.actions) ? body.actions : [], triggers: Array.isArray(body.triggers) ? body.triggers : [] }
    } catch { return null }
  },
}

/** The app's catalog entry, read again past the shared copy when it lacks `key` (an action or an event). */
export async function versionsWith(serviceId: string, key: string, kind: "action" | "trigger" = "action", deps: Deps = real): Promise<Versions> {
  const first = await deps.versions(serviceId)
  const has = (v: Versions) => !!v?.[kind === "trigger" ? "triggers" : "actions"].some(x => x.key === key)
  if (!key || has(first)) return first
  const fresh = await deps.fresh(serviceId)
  return has(fresh) ? fresh : first
}
