// Captain's records guard (C3 part B, D342). In memory only: a restart forgets it, and the worst case is that Captain
// must find a record again before changing it. Pure and clock-injected, so `records.test.ts` tests it without waiting.

/** A change may only touch a record a find in the same chat returned within this long. */
export const FOUND_MS = 30 * 60_000
/** At most this many adds or changes per chat per hour. */
export const WRITE_CAP = 20
export const WRITE_MS = 60 * 60_000

export const FIND_FIRST = "Find it first, so the person sees which record changes."
export const OVER_CAP = `That is ${WRITE_CAP} changes to records in this chat in the last hour. Tell the person, and ask them to say when to carry on.`

const found = new Map<string, Map<string, number>>() // chat -> "app:record" -> time of the find that returned it
const writes = new Map<string, number[]>() // chat -> times of its adds and changes

const key = (app: string, id: number) => `${app}:${id}`

function prune(now: number) {
  for (const [chat, m] of found) {
    for (const [k, at] of m) if (now - at > FOUND_MS) m.delete(k)
    if (!m.size) found.delete(chat)
  }
  for (const [chat, t] of writes) { const keep = t.filter(at => now - at <= WRITE_MS); if (keep.length) writes.set(chat, keep); else writes.delete(chat) }
}

/** A find in `chat` returned these records of `app`. */
export function noteFound(chat: string, app: string, ids: number[], now = Date.now()) {
  prune(now)
  const m = found.get(chat) ?? new Map<string, number>()
  for (const id of ids) m.set(key(app, id), now)
  found.set(chat, m)
}
export const wasFound = (chat: string, app: string, id: number, now = Date.now()) => now - (found.get(chat)?.get(key(app, id)) ?? -Infinity) <= FOUND_MS
export const writesLeft = (chat: string, now = Date.now()) => { prune(now); return Math.max(0, WRITE_CAP - (writes.get(chat)?.length ?? 0)) }
export const countWrite = (chat: string, now = Date.now()) => { prune(now); writes.set(chat, [...(writes.get(chat) ?? []), now]) }
/** For tests. */
export const resetGuard = () => { found.clear(); writes.clear() }
