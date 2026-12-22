import { it } from "node:test"
import assert from "node:assert/strict"
import { enforce, holdPlan, type HoldDeps } from "./hold"

/** viaSocket and the table, as stand-ins: which flows are on, and the held rows. */
function world(blocked: { now: boolean }, refuse = new Set<string>()) {
  const on = new Map<string, boolean>(), rows = new Map<string, { held: boolean; error: string | null }>()
  const d: HoldDeps = {
    isBlocked: () => blocked.now,
    setAll: async (id, v) => { if (refuse.has(id)) throw new Error("viaSocket said no"); on.set(id, v) },
    store: {
      heldIds: () => new Set([...rows].filter(([, r]) => r.held).map(([id]) => id)),
      hold: (id: string) => void rows.set(id, { held: true, error: null }),
      release: (id: string) => void rows.delete(id),
      holdFailed: (id: string, held: boolean, error: string) => void rows.set(id, { held, error }),
    } as unknown as HoldDeps["store"],
  }
  return { d, on, rows }
}

it("decides: pause the live ones at 0, resume only what it paused once credits are back", () => {
  const autos = [{ id: "a", status: "live" }, { id: "b", status: "paused" }, { id: "c", status: "live" }]
  assert.deepEqual(holdPlan(true, autos, new Set(["c"])), { pause: ["a"], resume: [] })
  assert.deepEqual(holdPlan(false, autos, new Set(["a", "gone"])), { pause: [], resume: ["a"] })
})

it("at 0 pauses every live automation, leaves the person's paused one alone, and resumes only its own after a top-up", async () => {
  const blocked = { now: true }, w = world(blocked)
  const autos = [{ id: "mine", status: "paused" }, { id: "a", status: "live" }, { id: "b", status: "live" }]
  w.on.set("mine", false); w.on.set("a", true); w.on.set("b", true)
  assert.deepEqual((await enforce(autos, w.d)).paused, ["a", "b"])
  assert.equal(w.on.get("a"), false); assert.equal(w.on.get("b"), false)
  assert.deepEqual((await enforce(autos, w.d)).paused, [], "a second pass pauses nothing twice")
  blocked.now = false // credits are back
  assert.deepEqual((await enforce(autos, w.d)).resumed, ["a", "b"])
  assert.equal(w.on.get("a"), true); assert.equal(w.on.get("b"), true)
  assert.equal(w.on.get("mine"), false, "the person's own pause stays paused")
  assert.equal(w.rows.size, 0)
})

it("a pause viaSocket refuses is kept with its reason and tried again; a deleted automation is forgotten", async () => {
  const blocked = { now: true }, refuse = new Set(["a"]), w = world(blocked, refuse)
  let r = await enforce([{ id: "a", status: "live" }], w.d)
  assert.deepEqual(r.failed, ["a"]); assert.match(w.rows.get("a")!.error!, /viaSocket said no/)
  refuse.clear()
  r = await enforce([{ id: "a", status: "live" }], w.d)
  assert.deepEqual(r.paused, ["a"])
  await enforce([], w.d)
  assert.equal(w.rows.size, 0, "deleted while held: forgotten")
})
