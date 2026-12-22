// What the build card says before its build has loaded (captain-buildmode-sy1, 2 Dec). It used to say "Opening build mode…" for
// anything that was not an error, so a fetch that never answered (phone offline or asleep, a slow server) or a build that was
// deleted and rebuilt looked stuck for good. Pure, so it is tested.
export type OpenState = "opening" | "slow" | "gone" | "failed"

/** `gone` is the server's own 404 ("That build is gone."): the app was deleted or started again. `slow` is a fetch still
 *  pending after `SLOW_MS`, or paused by the browser (offline). */
export const SLOW_MS = 8_000
export function openState(q: { isError: boolean; error?: unknown; isPaused?: boolean }, waitedMs: number): OpenState {
  if (q.isError) return /gone/i.test(String((q.error as { message?: string } | null)?.message ?? "")) ? "gone" : "failed"
  return q.isPaused || waitedMs >= SLOW_MS ? "slow" : "opening"
}
export const OPEN_WORDS: Record<OpenState, string> = {
  opening: "Opening build mode…",
  slow: "This is taking a while.",
  gone: "This build is gone. Ask Captain to start it again.",
  failed: "This build could not be loaded.",
}
