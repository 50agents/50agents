// agents A1 (D417, 10 Dec): an AI agent run never starts blind or broken. Two checks our own code makes before any AI call,
// so a broken set-up costs nothing: its Memory is read (twice at most), and every app it has still has a connection it may use.
// Pure but for the functions given. Nothing here calls viaSocket: whether a chosen sheet or channel still exists is a paid
// or slow call, so it is not checked (the run finds out and says so as a blocker).

type Access = "works" | "limited" | "missing"

/** The one plain reason a run did not start when its Memory could not be read. */
export const UNREAD_RECAP = "Its instructions could not be read just now, so it did not run. Nothing was done."
/** What its chat says when it cannot read its instructions (it never answers from an empty context). */
export const UNREAD_CHAT = "I cannot read my instructions right now, so I would be answering blind. Please ask me again in a minute."

/** Memory's read failed twice. */
export class MemoryUnread extends Error {
  constructor(public readonly why: string) { super(`its memory could not be read: ${why}`) }
}

const short = (e: unknown) => String((e as Error)?.message ?? e).slice(0, 160)

/** Runs a Memory read, once more when it fails; a second failure throws `MemoryUnread` (never an empty answer). `log` says
 *  each failure once (P115: never silent). */
export async function readTwice<T>(read: () => Promise<T>, log: (what: string) => void): Promise<T> {
  try { return await read() } catch (first) {
    log(`${short(first)}; reading once more`)
    try { return await read() } catch (second) {
      log(short(second))
      throw new MemoryUnread(short(second))
    }
  }
}

export type Preflight = { ok: true } | { ok: false; text: string; slugs: string[] }

/** Whether each of the agent's apps still has a working connection it may use (the same `accessFor` the build's "Checking its
 *  apps" step uses). A throw in `access` allows the run (our check is never a reason to stop work). On a failure, `text` is the
 *  blocker in plain words, the same words every time for the same apps (so a repeat keeps its one card), and `slugs` are the
 *  apps at fault. */
export function checkApps(apps: string[], access: (slug: string) => Access, nameOf: (slug: string) => string): Preflight {
  const missing: string[] = [], limited: string[] = []
  for (const slug of apps) {
    let got: Access
    try { got = access(slug) } catch { got = "works" }
    if (got === "missing") missing.push(slug)
    else if (got === "limited") limited.push(slug)
  }
  if (!missing.length && !limited.length) return { ok: true }
  const list = (xs: string[]) => { const n = xs.map(nameOf); return n.length > 1 ? `${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}` : n[0] }
  const parts = [
    missing.length ? `${list(missing)} ${missing.length > 1 ? "are" : "is"} not connected any more, so I cannot use ${missing.length > 1 ? "them" : "it"}.` : "",
    limited.length ? `${list(limited)} ${limited.length > 1 ? "are" : "is"} connected for other agents only, so I may not use ${limited.length > 1 ? "them" : "it"}.` : "",
  ].filter(Boolean)
  return { ok: false, text: parts.join(" "), slugs: [...missing, ...limited] }
}
