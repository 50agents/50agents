import { test } from "node:test"
import assert from "node:assert/strict"
import { showsChecklist } from "./checklist-rule"

test("checklist: shows for 2+ asks with one to do, never for one ask or all done (step 8, D329)", () => {
  assert.equal(showsChecklist([{ id: "a", title: "App", status: "done" }, { id: "b", title: "Agent", status: "open" }]), true)
  assert.equal(showsChecklist([{ id: "a", title: "App", status: "working" }]), false)
  assert.equal(showsChecklist([{ id: "a", title: "App", status: "done" }, { id: "b", title: "Agent", status: "done" }]), false)
  assert.equal(showsChecklist([{ id: "a", title: "App", status: "open" }, { id: "b", title: "Agent", status: "dropped" }]), false)
})
