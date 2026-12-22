// Calls to our own server. Every feature's screens use these, so errors and refreshes behave the same everywhere.
import { QueryClient, useMutation, useQuery } from "@tanstack/react-query"

export const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 5_000, retry: 1 } } })

export async function api<T = unknown>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const r = await fetch(`/api/${path.replace(/^\//, "")}`, {
    method: init?.method ?? (init?.body === undefined ? "GET" : "POST"),
    headers: init?.body === undefined ? undefined : { "content-type": "application/json" },
    body: init?.body === undefined ? undefined : JSON.stringify(init.body),
  })
  const data = r.headers.get("content-type")?.includes("json") ? await r.json() : await r.text()
  // Signed out (auth): back to sign-in; a person with no workspace yet names their business first.
  if (r.status === 401 && typeof window !== "undefined") {
    const e = (data as { error?: string })?.error
    if (e === "signed out") window.location.href = "/login"
    if (e === "no workspace yet") window.location.href = "/auth/workspace"
  }
  if (!r.ok) throw new Error((data as { error?: string })?.error || `Request failed (${r.status})`)
  return data as T
}

/** Read from our server; the key is the path, so any screen can refresh it with refresh("<path>"). */
export const useApi = <T,>(path: string, opts?: { every?: number; enabled?: boolean }) =>
  useQuery<T>({ queryKey: [path], queryFn: () => api<T>(path), refetchInterval: opts?.every, enabled: opts?.enabled })

/** Write to our server, then refresh every read whose path starts with one of `refreshes`. */
export const useSend = <T = unknown, B = unknown>(path: string, refreshes: string[] = [], method = "POST") =>
  useMutation<T, Error, B>({
    mutationFn: body => api<T>(path, { method, body: body ?? {} }),
    onSuccess: () => refresh(...refreshes),
  })

export const refresh = (...prefixes: string[]) =>
  queryClient.invalidateQueries({ predicate: q => prefixes.some(p => String(q.queryKey[0]).startsWith(p)) })
