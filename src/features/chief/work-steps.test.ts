import test from "node:test"
import assert from "node:assert/strict"
import { NEXT, addStep, shownSteps } from "./work-steps"

test("two of the same tool with the thinking line between show the words once", () => {
  assert.deepEqual(addStep(["Working on it", NEXT], "Working on it"), ["Working on it"])
})
test("a different next step replaces the thinking line", () => {
  assert.deepEqual(addStep(["Checking your apps", NEXT], "Planning it"), ["Checking your apps", "Planning it"])
})
test("the same step twice in a row is added once, a first step is added", () => {
  assert.deepEqual(addStep(["Planning it"], "Planning it"), ["Planning it"])
  assert.deepEqual(addStep([], "Planning it"), ["Planning it"])
})
test("shownSteps collapses repeats only when next to each other", () => {
  assert.deepEqual(shownSteps(["Working on it", "Working on it", "Planning it", "Working on it"]), ["Working on it", "Planning it", "Working on it"])
})
