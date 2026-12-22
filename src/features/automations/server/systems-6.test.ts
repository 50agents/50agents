// Systems step 6: pause and delete act on every part, and a change never makes the parts disagree on a shared thing.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { it } from "node:test"
import assert from "node:assert/strict"
import type { Plan } from "./plan"
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "systems-6-"))
process.env.WORKSPACE_ID ??= "ws-test-systems-6"
const { migrate } = await import("@/server/db")
const S = await import("./store")
migrate("automations", S.MIGRATIONS)
const Y = await import("./system")
const B = await import("./builder")

const three = () => [{ n: 1, agent: "agent-a", say: "log the request" }, { n: 2, agent: "agent-b", say: "tell the requester" }, { n: 3, agent: "agent-c", say: "third" }]
const CHANGED = { changed: true, refused: [] as string[] }

// ---------- (a) pause together ----------
it("pause: every other part first, then itself; never refused for an unbuilt part", async () => {
  const order: string[] = []
  const r = await Y.togetherTo("paused", [{ n: 1, agent: "agent-a", say: "a" }, { n: 2, agent: null, say: "b" }], 1, { self: async () => { order.push("self"); return [] }, on: async a => { order.push(a); return CHANGED }, off: async () => null })
  assert.deepEqual(r, [])
  assert.deepEqual(order, ["self"])
  const order2: string[] = []
  await Y.togetherTo("paused", three(), 2, { self: async () => { order2.push("self"); return [] }, on: async a => { order2.push(a); return CHANGED }, off: async () => null })
  assert.deepEqual(order2, ["agent-a", "agent-c", "self"])
})
it("pause all or nothing: a refusal puts back only the parts this call paused; an already-paused sibling is untouched", async () => {
  const paused = new Set(["agent-b"]), offs: string[] = []
  const r = await Y.togetherTo("paused", three(), 1, {
    self: async () => { paused.add("agent-a"); return [] },
    on: async a => { if (a === "agent-c") return { changed: false, refused: ["viaSocket refused"] }; if (paused.has(a)) return { changed: false, refused: [] }; paused.add(a); return CHANGED },
    off: async a => { offs.push(a); paused.delete(a); return null },
  })
  assert.deepEqual(r, ['"third": viaSocket refused'])
  assert.deepEqual(offs, []) // agent-b was already paused: never resumed by a failed pause
  assert.deepEqual([...paused], ["agent-b"])
})
it("pause: its own refusal puts the siblings back, and a refused put-back is said", async () => {
  const r = await Y.togetherTo("paused", three(), 1, { self: async () => ["flow busy"], on: async () => CHANGED, off: async a => (a === "agent-b" ? "viaSocket said no" : null) })
  assert.deepEqual(r, ["flow busy", '"tell the requester" could not be switched back and is still paused (viaSocket said no)'])
})
it("pause: a throw puts back and rethrows with the stuck parts", async () => {
  await assert.rejects(Y.togetherTo("paused", three(), 1, { self: async () => { throw new Error("boom") }, on: async () => CHANGED, off: async a => { if (a === "agent-c") throw new Error("down"); return null } }),
    { message: 'boom; "third" could not be switched back and is still paused (down)' })
})
it("pause: a sibling's nested call only pauses its own flows (the switching guard)", async () => {
  const calls: string[] = []
  const ps = three()
  const r = await Y.togetherTo("paused", ps, 1, {
    self: async () => { calls.push("self a"); return [] },
    on: async a => {
      assert.equal(Y.inSystemSwitch(a), true)
      const n = ps.find(p => p.agent === a)!.n
      // what Agents' setStatusInRequest does: the sibling's own onStatus, which must not cascade again
      await Y.togetherTo("paused", ps, n, { self: async () => { calls.push(`self ${a}`); return [] }, on: async x => { calls.push(`cascade ${x}`); return CHANGED }, off: async () => null })
      return CHANGED
    },
    off: async () => null,
  })
  assert.deepEqual(r, [])
  assert.deepEqual(calls, ["self agent-b", "self agent-c", "self a"])
  assert.equal(Y.inSystemSwitch("agent-a"), false)
})
it("no cascade without a person, nor from a sibling's nested call, nor with the switch off", () => {
  assert.equal(Y.switchesTogether({ part: true, person: true, nested: false }), true)
  assert.equal(Y.switchesTogether({ part: true, person: false, nested: false }), false) // Care's pause, a timer
  assert.equal(Y.switchesTogether({ part: true, person: true, nested: true }), false)
  assert.equal(Y.switchesTogether({ part: false, person: true, nested: false }), false)
  assert.equal(Y.switchesTogether({ part: true, person: true, nested: false }, false), false)
})
it("live together keeps refusing an unbuilt part (step 5 unchanged)", async () => {
  await assert.rejects(Y.liveTogether([{ n: 1, agent: "agent-a", say: "a" }, { n: 2, agent: null, say: "b" }], 1, { self: async () => [], on: async () => CHANGED, off: async () => null }), /"b": build that one first/)
})

// ---------- (b) delete together ----------
const seed = (agents: (string | null)[]) => {
  const id = Y.makeSystem("Leave")
  agents.forEach((agent, i) => Y.addPart(id, { kind: "automation", draft: `draft-${id}-${i}`, ...(agent ? { agent } : {}), after: i ? i : null, say: `part ${i + 1} words` }))
  return id
}
it("delete by a person: every other part through Agents' delete, nested deletes guarded, then the record goes", async () => {
  const id = seed(["agent-d1", "agent-d2", "agent-d3", null])
  const deleted: string[] = []
  const del = async (agent: string) => {
    deleted.push(agent)
    // Agents' removeAgent runs the sibling's own onDelete, which must not cascade
    const nested = await Y.deleteTogether(Y.systemOf(id)!, agent, { person: true, building: false, del: async x => { deleted.push(`again ${x}`); return true } })
    assert.deepEqual(nested, [])
    return true
  }
  const errors = await Y.deleteTogether(Y.systemOf(id)!, "agent-d1", { person: true, building: false, del })
  assert.deepEqual(errors, [])
  assert.deepEqual(deleted, ["agent-d2", "agent-d3"])
  assert.equal(Y.systemOf(id), null) // the open plan's part went too, so the system is gone
  assert.equal(Y.inSystemDelete("agent-d2"), false)
})
it("delete: one that throws never stops the rest; it is said and stays on the record", async () => {
  const id = seed(["agent-e1", "agent-e2", "agent-e3"])
  const deleted: string[] = []
  const errors = await Y.deleteTogether(Y.systemOf(id)!, "agent-e1", { person: true, building: false, del: async a => { if (a === "agent-e2") throw new Error("viaSocket down"); deleted.push(a); return true } })
  assert.deepEqual(errors, ['"part 2 words" could not be deleted (viaSocket down)'])
  assert.deepEqual(deleted, ["agent-e3"])
  assert.deepEqual(Y.systemOf(id)!.parts.map(p => p.agent), ["agent-e2"])
})
it("delete: a sibling already gone (false) leaves the record like a deleted one", async () => {
  const id = seed(["agent-f1", "agent-f2"])
  assert.deepEqual(await Y.deleteTogether(Y.systemOf(id)!, "agent-f2", { person: true, building: false, del: async () => false }), [])
  assert.equal(Y.systemOf(id), null)
})
it("delete with no person drops only this part; the others stay and a later part reads it as gone", async () => {
  const id = seed(["agent-g1", "agent-g2"])
  let called = false
  assert.deepEqual(await Y.deleteTogether(Y.systemOf(id)!, "agent-g1", { person: false, building: false, del: async () => { called = true; return true } }), [])
  assert.equal(called, false)
  const s = Y.systemOf(id)!
  assert.deepEqual(s.parts.map(p => [p.agent, p.after]), [["agent-g2", null]])
  assert.equal(Y.waitsOn(id, 2), null)
})
it("Stop during Build it (building): the part goes back to unbuilt, nothing else is deleted", async () => {
  const id = seed(["agent-h1", "agent-h2"])
  let called = false
  assert.deepEqual(await Y.deleteTogether(Y.systemOf(id)!, "agent-h2", { person: true, building: true, del: async () => { called = true; return true } }), [])
  assert.equal(called, false)
  assert.deepEqual(Y.systemOf(id)!.parts.map(p => p.agent), ["agent-h1", null])
})
it("what the person reads before Pause or Delete", () => {
  assert.equal(Y.worksWithWords([]), null)
  assert.equal(Y.worksWithWords(["Leave decided"]), 'Works with "Leave decided": pausing or deleting this does the same to it.')
  assert.equal(Y.worksWithWords(["A", "B"]), 'Works with "A" and "B": pausing or deleting this does the same to them.')
})

// ---------- (c) shared things never drift ----------
const first = { starts: [{ type: "call", say: "a request" }], title: { text: "t" }, steps: [
  { name: "log", type: "action", app: "google-sheets", action: "Add_New_Row_to_Sheet", say: "Log it", labels: { spreadSheet_Id: "Leave sheet" }, fields: { spreadSheet_Id: { fixed: "SS1" }, column_selected: { fixed: "[\"Name\"]" } } },
  { name: "tell", type: "action", app: "slack", action: "Send_Message", say: "Tell", labels: { channel_id: "#leave" }, fields: { channel_id: { fixed: "C1" }, text: { text: "x" } } },
] } as unknown as Plan
const second = { starts: [{ type: "event", app: "google-sheets", event: "Row_Added_Or_Updated", inputs: { spreadSheet_id: "SS1" }, say: "" }], title: { text: "t" }, steps: [
  { name: "mark", type: "action", app: "google-sheets", action: "Update_Spreadsheet_Row", say: "Mark", fields: { spreadSheet_Id: { fixed: "SS1" }, "column_name.Notified": { fixed: "yes" } } },
] } as unknown as Plan
const withValue = (p: Plan, step: number, key: string, v: string) => { const c = structuredClone(p) as unknown as { steps: { fields: Record<string, unknown> }[] }; c.steps[step].fields[key] = { fixed: v }; return c as unknown as Plan }

it("a change build of a part gets Words.system (only with systems on)", () => {
  const id = seed(["agent-c1", "agent-c2"])
  assert.deepEqual(Y.partOfAgent("agent-c2", true), { system: { id, n: 2 } })
  assert.deepEqual(Y.partOfAgent("agent-c2", false), {})
  assert.deepEqual(Y.partOfAgent("agent-nowhere", true), {})
})
it("a change of the first part's shared sheet is refused, naming the part that uses it; its own Slack channel is not shared", () => {
  const id = seed(["agent-s1", "agent-s2"])
  Y.setShared(id, Y.sharedFrom(first, 1))
  const sys = Y.systemOf(id)!
  const plans = (p: { n: number }) => (p.n === 1 ? first : second)
  assert.deepEqual(B.sharedBad(first, sys, 1, true, plans), []) // nothing changed
  assert.deepEqual(B.sharedBad(withValue(first, 0, "spreadSheet_Id", "SS9"), sys, 1, true, plans), [
    'google-sheets spreadSheet_Id is shared with "part 2 words": changing it here would break that one; keep "Leave sheet" (SS1)',
  ])
  assert.deepEqual(B.sharedBad(withValue(first, 1, "channel_id", "C9"), sys, 1, true, plans), []) // the second part never posts there
  // a change of a column is never refused
  assert.deepEqual(B.sharedBad(withValue(first, 0, "column_selected", "[\"Other\"]"), sys, 1, true, plans), [])
})
it("a change of the second part's sheet is refused in change words; a new build keeps step 3's words", () => {
  const id = seed(["agent-t1", "agent-t2"])
  Y.setShared(id, Y.sharedFrom(first, 1))
  const sys = Y.systemOf(id)!
  const plans = (p: { n: number }) => (p.n === 1 ? first : second)
  const moved = withValue(second, 0, "spreadSheet_Id", "SS9")
  assert.deepEqual(B.sharedBad(moved, sys, 2, true, plans), ['google-sheets spreadSheet_Id is shared with "part 1 words": changing it here would break that one; keep "Leave sheet" (SS1)'])
  assert.deepEqual(B.sharedBad(moved, sys, 2, false, plans), ['google-sheets spreadSheet_Id is shared with "part 1 words": use SS1 ("Leave sheet")'])
  assert.deepEqual(B.sharedBad(second, sys, 2, true, plans), [])
})

it("6b: an Undo or hand edit that moves a shared sheet is refused; one that keeps it, or a change with the switch off, passes", () => {
  const sheetStep = (ss: string) => ({ name: "log", type: "action", app: "google-sheets", action: "Add_New_Row_to_Sheet", say: "", fields: { spreadSheet_Id: { fixed: ss } } })
  const planA = (ss: string) => ({ starts: [], title: { text: "a" }, steps: [sheetStep(ss)] })
  const planB = { starts: [{ type: "event", app: "google-sheets", event: "Row_Added_Or_Updated", inputs: { spreadSheet_id: "SS1" } }], title: { text: "b" }, steps: [] }
  const sys = Y.makeSystem("Leave"); Y.addPart(sys, { kind: "automation", draft: "draft-6b-a", agent: "agent-6b-a", say: "log" }); Y.addPart(sys, { kind: "automation", draft: "draft-6b-b", agent: "agent-6b-b", after: 1, say: "decide" })
  Y.setShared(sys, [{ app: "google-sheets", key: "Add_New_Row_to_Sheet", field: "spreadSheet_Id", value: "SS1", label: "Leave log", from: 1 }])
  const plans = (p: { n: number }) => (p.n === 2 ? planB : planA("SS1")) as never
  const before = { id: "agent-6b-a", config: { plan: planA("SS1") } }
  assert.match(B.sharedMoveRefusal(before, { config: { plan: planA("SS2") } }, true, plans) ?? "", /shared with "decide"/)
  assert.equal(B.sharedMoveRefusal(before, { config: { plan: planA("SS1") } }, true, plans), null)
  assert.equal(B.sharedMoveRefusal(before, { config: { plan: planA("SS2") } }, false, plans), null)
  assert.equal(B.sharedMoveRefusal({ id: "agent-not-a-part", config: {} }, { config: { plan: planA("SS2") } }, true, plans), null)
})

it("review: the pause parts filter, live takes every part", () => {
  const ps = three(), status: Record<string, string> = { "agent-a": "live", "agent-b": "paused", "agent-c": "live" }
  assert.deepEqual(Y.partsToSwitch("paused", ps, 1, a => status[a]).map(p => p.n), [1, 3])
  assert.deepEqual(Y.partsToSwitch("paused", ps, 2, a => status[a]).map(p => p.n), [1, 2, 3])
  assert.deepEqual(Y.partsToSwitch("live", ps, 1, () => "paused").map(p => p.n), [1, 2, 3])
})
it("review: a resume held for credits never acts on the system; the credits hold never reaches onStatus", async () => {
  assert.equal(Y.actsOnSystem("paused", "live", true), false)
  assert.equal(Y.actsOnSystem("paused", "paused", true), true)
  assert.equal(Y.actsOnSystem("live", "live", false), false)
  const hold = fs.readFileSync(path.join(import.meta.dirname, "hold.ts"), "utf8")
  assert.ok(!/onStatus|setStatusInRequest|togetherTo/.test(hold), "hold.ts pauses flows itself, never through a status change")
})
it("review: after a part is deleted, a sibling that fails is said on its own card and in Activity, and nothing throws", async () => {
  const sys = Y.makeSystem("Review"); Y.addPart(sys, { kind: "automation", draft: "draft-rv-a", agent: "agent-rv-a", say: "log" }); Y.addPart(sys, { kind: "automation", draft: "draft-rv-b", agent: "agent-rv-b", after: 1, say: "decide" })
  const notes: [string, string | null][] = [], receipts: string[] = []
  const errors = await Y.afterPartDeleted({ id: "agent-rv-a", name: "Leave log", status: "live" }, { on: true, person: true, del: async () => { throw new Error("viaSocket said no") }, receipt: r => receipts.push(r.what), notLive: (a, w) => notes.push([a, w]) })
  assert.equal(errors.length, 1)
  assert.deepEqual(notes, [["agent-rv-b", 'Not deleted with "Leave log": it is still running. Delete it from its page.']])
  assert.match(receipts[0], /not all gone.*decide.*could not be deleted/)
  // a receipt or note that throws never makes the delete throw
  const sys2 = Y.makeSystem("Review2"); Y.addPart(sys2, { kind: "automation", agent: "agent-rv-c", say: "x" }); Y.addPart(sys2, { kind: "automation", agent: "agent-rv-d", after: 1, say: "y" })
  await Y.afterPartDeleted({ id: "agent-rv-c", name: "X", status: "live" }, { on: true, person: true, del: async () => { throw new Error("no") }, receipt: () => { throw new Error("r") }, notLive: () => { throw new Error("n") } })
  assert.deepEqual(await Y.afterPartDeleted({ id: "agent-not-in-one", name: "Z", status: "live" }, { on: true, person: true, del: async () => true, receipt: () => {}, notLive: () => {} }), [])
})
