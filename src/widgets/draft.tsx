// Unsent answers typed into a widget (a form's fields), kept per chat and per widget until sent (P29). A widget's own
// useState died with it whenever the chat unmounted (another panel, another page), so the words were lost.
// Scope (pattern 6): this browser, one chat (`DraftScope id`), one widget (its type and props). Kept 7 days at most.
import { createContext, useContext, useEffect, useState, type ReactNode } from "react"

const Scope = createContext<string | null>(null)
/** The host (a chat) names where drafts belong; widgets outside any scope keep plain in-memory state. */
export const DraftScope = ({ id, children }: { id: string; children: ReactNode }) => <Scope.Provider value={id}>{children}</Scope.Provider>

const PREFIX = "50agents:draft:"
const KEEP_MS = 7 * 24 * 3600_000

/** A short stable hash of a widget's identity, so the same question in the same chat finds its draft after a reload. */
export function draftKey(scope: string, type: string, props: unknown): string {
  const s = JSON.stringify(props) ?? ""
  let h = 5381
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0
  return `${PREFIX}${scope}:${type}:${(h >>> 0).toString(36)}`
}

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">
const store = (): Store | null => { try { return typeof localStorage === "undefined" ? null : localStorage } catch { return null } }

export function readDraft<T>(key: string, s: Store | null = store(), now = Date.now()): T | undefined {
  try {
    const raw = s?.getItem(key)
    if (!raw) return undefined
    const { at, value } = JSON.parse(raw) as { at: number; value: T }
    if (now - at > KEEP_MS) { s?.removeItem(key); return undefined }
    return value
  } catch { return undefined }
}
export function writeDraft(key: string, value: unknown, s: Store | null = store(), now = Date.now()) {
  try { s?.setItem(key, JSON.stringify({ at: now, value })) } catch { /* full or blocked storage: the draft lives only in memory */ }
}
export function clearDraft(key: string, s: Store | null = store()) { try { s?.removeItem(key) } catch { /* nothing to clear */ } }

/**
 * Like useState, but inside a DraftScope the value is kept in this browser until `clear()` (call it once sent).
 * `initial` is used when nothing is kept. Outside a scope it is plain state.
 */
export function useDraft<T>(type: string, props: unknown, initial: () => T): [T, (next: T | ((prev: T) => T)) => void, () => void] {
  const scope = useContext(Scope)
  const key = scope ? draftKey(scope, type, props) : null
  const [value, setValue] = useState<T>(() => (key ? readDraft<T>(key) : undefined) ?? initial())
  const [dirty, setDirty] = useState(false)
  useEffect(() => { if (key && dirty) writeDraft(key, value) }, [key, value, dirty])
  const set = (next: T | ((prev: T) => T)) => { setDirty(true); setValue(next) }
  const clear = () => { setDirty(false); if (key) clearDraft(key) }
  return [value, set, clear]
}
