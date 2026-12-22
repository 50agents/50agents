// The Connect button never hangs: it ends when the sign-in finishes, when the person stops, or at the time limit.
import { test } from "node:test"
import assert from "node:assert/strict"
import { untilDone } from "./connect"

const never = new Promise<{ authId: string }>(() => {})
const soon = (ms: number) => new Promise<{ authId: string }>(r => setTimeout(() => r({ authId: "a1" }), ms))

test("the sign-in finishing first wins", async () => {
  assert.deepEqual(await untilDone(soon(5), { timeoutMs: 1000 }), { authId: "a1" })
})
test("stopping ends the wait at once", async () => {
  const c = new AbortController()
  setTimeout(() => c.abort(), 5)
  assert.equal(await untilDone(never, { signal: c.signal, timeoutMs: 1000 }), "stopped")
})
test("an already stopped signal ends it", async () => {
  const c = new AbortController(); c.abort()
  assert.equal(await untilDone(never, { signal: c.signal, timeoutMs: 1000 }), "stopped")
})
test("the time limit ends it", async () => {
  assert.equal(await untilDone(never, { timeoutMs: 10 }), "timeout")
})

// P28: the person saw "request failed with 500"; failures read as one plain sentence.
import { plain, SAVE_FAILED } from "./connect"
test("plain: raw failures become a plain sentence, ours pass through", () => {
  assert.equal(plain("Request failed (500)"), "Connecting did not finish. Try again.")
  assert.equal(plain("UNIQUE constraint failed: connections_link.auth_id (500)"), "Connecting did not finish. Try again.")
  assert.equal(plain(undefined), "Connecting did not finish. Try again.")
  assert.equal(plain("The sign-in did not finish. Try Connect again."), "The sign-in did not finish. Try Connect again.")
  assert.match(SAVE_FAILED, /Try again/)
})

// P44 (job 1, 17 Nov): viaSocket's sign-in window stayed on "Connecting" after Google's sign-in worked, though the
// connection was made. The wait also ends when the list (synced from viaSocket) shows the connection.
import { appeared, type Row } from "./connect"
const gm = (id: number, status = "ok", updatedAt = "t1"): Row => ({ id, serviceId: "svc-gmail", slug: "gmail", name: "Gmail", status, updatedAt })
test("appeared: a new working connection of that app ends the wait", () => {
  assert.equal(appeared([], [gm(1)], { serviceId: "svc-gmail" })?.id, 1)
  assert.equal(appeared([gm(1)], [gm(1), gm(2)], { serviceId: "svc-gmail" })?.id, 2)
})
test("appeared: signing in again to an account already connected ends the wait (21 Nov: it ran 3 minutes)", () => {
  assert.equal(appeared([gm(1, "ok", "t1")], [gm(1, "ok", "t2")], { serviceId: "svc-gmail" })?.id, 1)
  assert.equal(appeared([gm(1, "expired")], [gm(1, "ok")], { serviceId: "svc-gmail" })?.id, 1)
})
test("appeared: nothing new, another app, or not working yet keeps waiting", () => {
  assert.equal(appeared([gm(1)], [gm(1)], { serviceId: "svc-gmail" }), null)
  assert.equal(appeared([], [{ ...gm(3), serviceId: "svc-slack" }], { serviceId: "svc-gmail" }), null)
  assert.equal(appeared([], [gm(4, "expired")], { serviceId: "svc-gmail" }), null)
})
test("appeared: signing in again ends when that connection works again or is refreshed", () => {
  assert.equal(appeared([gm(1, "expired")], [gm(1, "ok")], { serviceId: "svc-gmail", conn: 1 })?.id, 1)
  assert.equal(appeared([gm(1, "ok", "t1")], [gm(1, "ok", "t2")], { serviceId: "svc-gmail", conn: 1 })?.id, 1)
  assert.equal(appeared([gm(1, "ok", "t1")], [gm(1, "ok", "t1")], { serviceId: "svc-gmail", conn: 1 }), null)
})
