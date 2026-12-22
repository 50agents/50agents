// Stand-ins for viaSocket's own calls, for tests that reach code which asks viaSocket something on the side (Connections'
// status check, the app catalog, the sign-out). `offline()` makes each of them fail the way an unreachable viaSocket does,
// which is the answer these tests always got when the network was blocked: no connection list ("showing the last known"),
// an empty catalog, a sign-out that did not go through. Nothing leaves the machine. Call it after the test's env is set.
import { UserScope, ViaSocketError } from "viasocket-apps"

const down = (what: string) => async (): Promise<never> => { throw new ViaSocketError(`Request to ${what} failed: viaSocket is stubbed off in tests`, { status: null }) }

export async function offline() {
  ;(UserScope.prototype as unknown as { listConnections: unknown }).listConnections = down("viaSocket's connection list")
  // Memory: every call fails as an unreachable viaSocket does; a test that wants notes sets its own with memForTest after this.
  ;(await import("@/features/memory/server/store")).memForTest(down("viaSocket's memory"))
  let vs: import("viasocket-apps").ViaSocket
  try { vs = (await import("@/server/viasocket")).viasocket() } catch { return } // no keys: nothing can be called anyway
  const catalog = vs.catalog as unknown as Record<string, unknown>
  for (const name of ["search", "list", "versions", "listBuiltIn"]) catalog[name] = down(`viaSocket's catalog (${name})`)
  ;(vs.login as unknown as { logout: unknown }).logout = async () => {}
}
