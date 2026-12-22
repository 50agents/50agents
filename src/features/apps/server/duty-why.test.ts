// A duty run's why keeps the duty's title whole (1f gap 11): Agents cut a why at 80, Care's run list prints it and the fix rerun
// finds the duty from "<title>:". Pure: no model, no network.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "apps-why-test-"))

test("a long start is cut, never the title; Agents' 80 cut then leaves the duty named", async () => {
  const { dutyWhy } = await import("../server")
  const title = "Chases every client whose invoice has run past its due date"
  const how = "a lead has been quiet for three days after the last email in the thread went out"
  const why = dutyWhy(title, how)
  assert.ok(why.startsWith(`${title}: `)); assert.ok(why.length <= 80)
  assert.ok(how.startsWith(why.slice(title.length + 2)), "what is left of the start is whole words from its beginning")
  assert.equal(why.slice(0, 80), why, "Agents' cut at 80 (runWith) changes nothing, so Care's line `(${r.why})` names the duty")
  assert.equal(dutyWhy("Sorts each new request", "a request is added"), "Sorts each new request: a request is added", "a short start is whole")
})

test("a title that fills the 80 itself is sent with its colon and no start words", async () => {
  const { dutyWhy } = await import("../server")
  const title = "T".repeat(79)
  assert.equal(dutyWhy(title, "anything"), `${title}:`)
})
