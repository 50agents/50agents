// P101 (24 Nov, live): the app's own name was read as a source to connect.
import { test } from "node:test"
import assert from "node:assert/strict"
import { sameName } from "./ai"

test("a source that is the app's own name is dropped; a source inside the name stays", () => {
  assert.ok(sameName("Test captain enquiries", "Test captain enquiries"))
  assert.ok(sameName("test-captain enquiries app", "Test Captain Enquiries"))
  assert.ok(!sameName("Instagram", "Instagram leads"))
  assert.ok(!sameName("Gmail", "Enquiries"))
  assert.ok(!sameName("Gmail", ""))
})
